/**
 * http_request (a public URL, checked by assertPublicUrl, redirects not
 * followed) and send_email (a Mailgun connection through Nango's proxy, so
 * the Mailgun key never leaves Nango).
 */
import { applyDigest, emailHasContent } from "../digest";
import { EmailNeedsApproval, isHTTPError } from "../errors";
import { AttributeError, ValueError, isDict, pyFloat, pySlice, pyStr, pyStrip, pyTruthy, pyTypeName } from "../py";
import { assertPublicUrl, normaliseRecipients, replyToAddress, singleLine } from "../safety";
import { LOOP_OVER_PLACEHOLDER_NOTE, NOT_READ_IN_TEST_NOTE, PLACEHOLDER_ADDRESS, TEST_PLACEHOLDER, containsPlaceholder, standIn } from "../templates";
import { get, raiseForStatus, responseBody, upper, type DriverContext } from "./common";
import { runNangoProxy } from "./nango-proxy";

export async function runHttpRequest(config: unknown, ctx: DriverContext): Promise<unknown> {
  const method = upper(get(config, "method", "GET"));
  if (ctx.dryRun && method !== "GET" && method !== "HEAD") {
    // No real side effects in a test: report what WOULD have been sent, in
    // the same shape as a simulated nango_proxy write.
    return {
      status: 200,
      body: null,
      simulated: true,
      method,
      url: get(config, "url"),
      dry_run: true,
      would_send: { method, url: get(config, "url"), body: get(config, "body") },
    };
  }
  if (ctx.dryRun && containsPlaceholder([get(config, "url"), get(config, "headers"), get(config, "body")])) {
    // A test, and this read needs a value from a step the test held back: not
    // made, and its output is a stand-in so what reads it reads the placeholder.
    return { status: 200, body: null, simulated: true, method, url: get(config, "url"), dry_run: true, note: NOT_READ_IN_TEST_NOTE };
  }
  const url = await assertPublicUrl(get(config, "url"), ctx.host.platformHosts(), ctx.host.resolveHost?.bind(ctx.host));
  const timeout = get(config, "timeout_s", 30);
  const timeoutS = Math.min(pyFloat(pyTruthy(timeout) ? timeout : 30), 120);
  const res = await ctx.host.httpFetch({ method, url, headers: get(config, "headers"), body: get(config, "body"), timeoutS }, ctx.site);
  raiseForStatus(res);
  return { status: res.status, body: responseBody(res) };
}

/** A designed email compiles to ~15,500 characters before a single digest row. */
export const DRY_RUN_EMAIL_PREVIEW_CHARS = 100_000;

function stripText(value: unknown): string {
  if (typeof value !== "string") throw new AttributeError(`'${pyTypeName(value)}' object has no attribute 'strip'`);
  return pyStrip(value);
}

/**
 * send_email -- config: {integration_id, connection_id, domain, to, subject,
 * html, from?, reply_to?, send_when_empty?, digest?}. `reply_to`, when it is
 * one well-formed address, goes out as Reply-To. `send_when_empty: false`
 * skips the send when the summary table had no rows.
 */
export async function runSendEmail(rawConfig: unknown, ctx: DriverContext): Promise<unknown> {
  if (!isDict(rawConfig)) throw new AttributeError(`'${pyTypeName(rawConfig)}' object has no attribute 'get'`);
  if (rawConfig.sender !== undefined && rawConfig.sender !== null) return runSendEmailViaMail(rawConfig, ctx);
  let config: Record<string, unknown> = rawConfig;
  const domain = stripText(pyTruthy(get(config, "domain")) ? config.domain : "");
  // In a test, an address that is a held-back write's placeholder is checked
  // as a well-formed stand-in and shown as the placeholder.
  const to =
    ctx.dryRun && containsPlaceholder(get(config, "to"))
      ? normaliseRecipients(standIn(get(config, "to"), PLACEHOLDER_ADDRESS)).split(PLACEHOLDER_ADDRESS).join(TEST_PLACEHOLDER)
      : normaliseRecipients(get(config, "to"));
  const stepName = pyStr(pyTruthy(get(config, "_step_name")) ? config._step_name : "this email step");
  const subject = singleLine(get(config, "subject", "Notification"));
  // A summary table over a held-back write's list, in a test: no rows, and a note.
  let digestNote: string | null = null;
  const rawDigest = get(config, "digest");
  if (ctx.dryRun && isDict(rawDigest)) {
    const held = ["input", "items"].filter((key) => rawDigest[key] === TEST_PLACEHOLDER);
    if (held.length) {
      config = { ...config, digest: { ...rawDigest, ...Object.fromEntries(held.map((key) => [key, []])) } };
      digestNote = LOOP_OVER_PLACEHOLDER_NOTE;
    }
  }
  const html = applyDigest(get(config, "html", ""), config, ctx.clock.zone);
  const fromEmail = pyStrip(singleLine(pyTruthy(get(config, "from")) ? config.from : "")) || (domain ? `no-reply@${domain}` : "");
  let [replyTo, replyToProblem] = [null as string | null, null as string | null];
  if (ctx.dryRun && containsPlaceholder(get(config, "reply_to"))) {
    [replyTo, replyToProblem] = replyToAddress(standIn(get(config, "reply_to"), PLACEHOLDER_ADDRESS));
    if (typeof replyTo === "string") replyTo = replyTo.split(PLACEHOLDER_ADDRESS).join(TEST_PLACEHOLDER);
  } else {
    [replyTo, replyToProblem] = replyToAddress(get(config, "reply_to"));
  }

  // Said here, in these words, rather than left to the provider: Mailgun
  // answers a missing domain with "401 Forbidden" and a missing from-address
  // with "400: from parameter is missing", and both are the same fact.
  if (!domain || !fromEmail) {
    const missing = [!domain ? "a sending domain" : "", !fromEmail ? "a from-address" : ""].filter((s) => s).join(" and ");
    throw new ValueError(
      `This email has no sending identity -- ${missing} is missing. Set up a sender under Templates (the provider, the connection, the verified domain and the from-address); every email step without its own uses it, and nothing has to name a domain again.`,
    );
  }
  // The app removes an email step's connection when it isn't this company's
  // so the company's own sender fills it in; with no sender, say that.
  if (!pyStrip(pyStr(pyTruthy(get(config, "integration_id")) ? config.integration_id : "")) || !pyStrip(pyStr(pyTruthy(get(config, "connection_id")) ? config.connection_id : ""))) {
    throw new ValueError(
      "This company hasn't connected an email sender yet, so this email has nothing to send through. Set up a sender under Templates (the provider and its connection), then run this again.",
    );
  }

  const digest = get(config, "digest");
  let summary: { considered: unknown; included: unknown } | null = null;
  if (isDict(digest) && "_considered" in digest) summary = { considered: get(digest, "_considered", 0), included: get(digest, "_matched", 0) };

  // An opted-in quiet day: checked before the empty-email refusal, because
  // a skipped email is not an empty one.
  if (get(config, "send_when_empty") === false && summary !== null && summary.included === 0) {
    return {
      sent: false,
      skipped: true,
      reason: "The summary had nothing in it, and this email is set not to send when there's nothing to report.",
      ...(ctx.dryRun ? { dry_run: true } : {}),
      summary,
      ...(digestNote ? { note: digestNote } : {}),
    };
  }

  // A blank email is never what anyone meant. Refused here, in a test too,
  // so it shows up before a customer sees it.
  const hasContent = emailHasContent(html);
  if (!subject || !hasContent) {
    const what = [!subject ? "no subject" : "", !hasContent ? "no words in its body" : ""].filter((s) => s).join(" and ");
    throw new ValueError(
      `This email has nothing in it -- "${stepName}" has ${what}, so it would have gone out blank. Check the subject and the text, and any reference in them that might have come back empty.`,
    );
  }

  if (ctx.dryRun) {
    // The rendered body comes back too: a test run is the only chance to
    // see the email BEFORE a customer does.
    return {
      sent: false,
      dry_run: true,
      would_send: { to, subject, html: pySlice(html, 0, DRY_RUN_EMAIL_PREVIEW_CHARS), ...(replyTo ? { reply_to: replyTo } : {}) },
      ...(summary && pyTruthy(summary) ? { summary } : {}),
      ...(replyToProblem ? { reply_to_skipped: replyToProblem } : {}),
      ...(digestNote ? { note: digestNote } : {}),
    };
  }

  const form: Record<string, unknown> = { from: fromEmail, to, subject, html };
  if (replyTo) form["h:Reply-To"] = replyTo;
  const result = (await runNangoProxy(
    { integration_id: config.integration_id, connection_id: config.connection_id, method: "POST", path: `/v3/${domain}/messages`, form },
    { ...ctx, dryRun: false },
  )) as Record<string, unknown>;
  const body = pyTruthy(result.body) ? result.body : {};
  return { sent: true, mailgun_id: isDict(body) ? (get(body, "id") as unknown) : null, ...(replyToProblem ? { reply_to_skipped: replyToProblem } : {}) };
}

/** How a sender is said in a test's "would send" (never an address). */
const MAIL_SENDER_WORDS: Record<string, string> = { company: "the company's email address", owner: "the plan owner's own mailbox" };

/** One line of an approval prompt: data, cut short, and never able to form a link on a card. */
function promptValue(value: string, max = 200): string {
  const one = value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().split("](").join("] (");
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** The 422 a host answers with a sentence: that sentence, as the step's own error. */
function refusalFrom(err: unknown): string | null {
  if (!isHTTPError(err) || err.status !== 422) return null;
  try {
    const parsed = JSON.parse(err.bodyText || "null");
    const reason = isDict(parsed) ? parsed.error : null;
    return typeof reason === "string" && pyStrip(reason) ? pyStrip(reason) : null;
  } catch {
    return null;
  }
}

/**
 * send_email through the Mail block -- config: {sender: "company" | "owner", to, subject, html, reply_to?,
 * send_when_empty?, digest?}. No domain, no connection: the host decides the mailbox (the company's address, or the plan
 * owner's own, never a colleague's) and who is outside the company. Everybody inside: sent and recorded. Anybody outside:
 * the run waits for this step's approval (EmailNeedsApproval), then sends. A test sends nothing and says what would go,
 * and whether it would wait for an approval.
 */
async function runSendEmailViaMail(rawConfig: Record<string, unknown>, ctx: DriverContext): Promise<unknown> {
  let config: Record<string, unknown> = rawConfig;
  const sender = config.sender;
  if (sender !== "company" && sender !== "owner") {
    throw new ValueError(`This email's "sender" is ${JSON.stringify(sender)}; it has to be "company" (the company's email address) or "owner" (the plan owner's own mailbox).`);
  }
  const heldTo = ctx.dryRun && containsPlaceholder(get(config, "to"));
  const to = heldTo
    ? normaliseRecipients(standIn(get(config, "to"), PLACEHOLDER_ADDRESS)).split(PLACEHOLDER_ADDRESS).join(TEST_PLACEHOLDER)
    : normaliseRecipients(get(config, "to"));
  const stepName = pyStr(pyTruthy(get(config, "_step_name")) ? config._step_name : "this email step");
  const subject = singleLine(get(config, "subject", "Notification"));
  let digestNote: string | null = null;
  const rawDigest = get(config, "digest");
  if (ctx.dryRun && isDict(rawDigest)) {
    const held = ["input", "items"].filter((key) => rawDigest[key] === TEST_PLACEHOLDER);
    if (held.length) {
      config = { ...config, digest: { ...rawDigest, ...Object.fromEntries(held.map((key) => [key, []])) } };
      digestNote = LOOP_OVER_PLACEHOLDER_NOTE;
    }
  }
  const html = applyDigest(get(config, "html", ""), config, ctx.clock.zone);
  let [replyTo, replyToProblem] = [null as string | null, null as string | null];
  if (ctx.dryRun && containsPlaceholder(get(config, "reply_to"))) {
    [replyTo, replyToProblem] = replyToAddress(standIn(get(config, "reply_to"), PLACEHOLDER_ADDRESS));
    if (typeof replyTo === "string") replyTo = replyTo.split(PLACEHOLDER_ADDRESS).join(TEST_PLACEHOLDER);
  } else {
    [replyTo, replyToProblem] = replyToAddress(get(config, "reply_to"));
  }

  const digest = get(config, "digest");
  let summary: { considered: unknown; included: unknown } | null = null;
  if (isDict(digest) && "_considered" in digest) summary = { considered: get(digest, "_considered", 0), included: get(digest, "_matched", 0) };
  if (get(config, "send_when_empty") === false && summary !== null && summary.included === 0) {
    return {
      sent: false,
      skipped: true,
      reason: "The summary had nothing in it, and this email is set not to send when there's nothing to report.",
      ...(ctx.dryRun ? { dry_run: true } : {}),
      summary,
      ...(digestNote ? { note: digestNote } : {}),
    };
  }
  const hasContent = emailHasContent(html);
  if (!subject || !hasContent) {
    const what = [!subject ? "no subject" : "", !hasContent ? "no words in its body" : ""].filter((s) => s).join(" and ");
    throw new ValueError(
      `This email has nothing in it -- "${stepName}" has ${what}, so it would have gone out blank. Check the subject and the text, and any reference in them that might have come back empty.`,
    );
  }
  // The bare addresses ("Name <a@b.example>" is a@b.example): who is inside the company is judged on these.
  const recipients = to.split(",").map((a) => pyStrip(a)).filter(Boolean).map((a) => (a.includes("<") ? pyStrip(a.slice(a.lastIndexOf("<") + 1).replace(">", "")) : a));
  if (!ctx.host.sendEmail) {
    if (ctx.dryRun) {
      return { sent: false, dry_run: true, would_send: { to, subject, html: pySlice(html, 0, DRY_RUN_EMAIL_PREVIEW_CHARS), from: MAIL_SENDER_WORDS[sender], ...(replyTo ? { reply_to: replyTo } : {}) } };
    }
    throw new ValueError("Sending email from a plan isn't available here yet, so this email wasn't sent.");
  }

  if (ctx.dryRun) {
    // Who would be outside the company (read for real; nothing is sent). A recipient a test held back isn't known yet.
    let wait: { would_wait_for_approval?: boolean; outside_recipients?: number } = {};
    if (!heldTo) {
      try {
        const answer = await ctx.host.sendEmail({ workflowId: ctx.workflowId, sender, to: recipients, subject, html, replyTo, approved: false, dryRun: true }, ctx.site);
        const outside = Number(isDict(answer) ? answer.outside : 0) || 0;
        wait = { would_wait_for_approval: isDict(answer) && answer.would_wait_for_approval === true, outside_recipients: outside };
      } catch (err) {
        const reason = refusalFrom(err);
        if (reason) throw new ValueError(reason);
        throw err;
      }
    }
    return {
      sent: false,
      dry_run: true,
      would_send: { to, subject, html: pySlice(html, 0, DRY_RUN_EMAIL_PREVIEW_CHARS), from: MAIL_SENDER_WORDS[sender], ...(replyTo ? { reply_to: replyTo } : {}) },
      ...wait,
      ...(summary && pyTruthy(summary) ? { summary } : {}),
      ...(replyToProblem ? { reply_to_skipped: replyToProblem } : {}),
      ...(digestNote ? { note: digestNote } : {}),
    };
  }

  let answer: unknown;
  try {
    answer = await ctx.host.sendEmail({ workflowId: ctx.workflowId, sender, to: recipients, subject, html, replyTo, approved: ctx.approvedSend === true, dryRun: false }, ctx.site);
  } catch (err) {
    const reason = refusalFrom(err);
    if (reason) throw new ValueError(reason);
    throw err;
  }
  if (isDict(answer) && answer.needs_approval === true) {
    const outside = Number(answer.outside) || 0;
    const shown = Array.isArray(answer.outside_addresses) ? (answer.outside_addresses as unknown[]).filter((a): a is string => typeof a === "string").slice(0, 5) : [];
    const people = `${outside} ${outside === 1 ? "person" : "people"} outside the company`;
    const prompt = `Send the email "${promptValue(stepName, 80)}" to ${people}${shown.length ? ` (${promptValue(shown.join(", "), 160)}${outside > shown.length ? " and others" : ""})` : ""}? Subject: ${promptValue(subject)}. It is sent from ${MAIL_SENDER_WORDS[sender]} and can't be recalled.`;
    throw new EmailNeedsApproval(outside, prompt);
  }
  return {
    sent: true,
    from: sender,
    recipients: recipients.length,
    outside_recipients: Number(isDict(answer) ? answer.outside : 0) || 0,
    ...(ctx.approvedSend === true ? { approved: true } : {}),
    ...(replyToProblem ? { reply_to_skipped: replyToProblem } : {}),
  };
}
