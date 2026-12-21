/** The two address checks the plan validator uses. (The hosted product's sender store isn't part of this starter.) */

/**
 * Domains that are plainly a blank somebody forgot to fill in: "example.com", "yourdomain.com", "mg.your-company.com".
 */
const PLACEHOLDER_DOMAIN_RE =
  /(^|\.)(example|test|invalid|localhost|yourdomain|mydomain|domain|sample|acme|foo|bar)\.(com|org|net|invalid|local|test)$|^(example|yourdomain|mydomain|domain)$|(^|[-.])(your|my|the|a|some|insert|replace|change|changeme|placeholder|todo|tbd|verified|mailgun|sendgrid)([-.]|$)|[<>{}[\]]|\s/i;

export function looksLikePlaceholderDomain(domain: string): boolean {
  return PLACEHOLDER_DOMAIN_RE.test(domain.trim());
}

/** A structural check only -- nothing here can know whether an address exists. */
export function isEmailAddress(value: string): boolean {
  const at = value.lastIndexOf("@");
  return at > 0 && at < value.length - 1 && !/\s/.test(value);
}
