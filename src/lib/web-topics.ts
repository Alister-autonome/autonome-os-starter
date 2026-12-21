/**
 * The web index's topics (CLAUDE.md rule 12): a closed list, in its own
 * module with no imports so the step validator (workflow-schema.ts), the
 * sources (web-sources.ts) and the drawer can all read it without a cycle.
 * The Python engine carries the same list (WEB_FIND_TOPICS), and
 * check:web-index holds the two equal.
 */
export const WEB_TOPICS = ["developer", "programming", "open_source", "web", "ai", "research", "infrastructure", "startups", "tech_news", "knowledge"] as const;
export type WebTopic = (typeof WEB_TOPICS)[number];

/** How each topic reads to a person. */
export const WEB_TOPIC_LABELS: Record<WebTopic, string> = {
  developer: "Developers",
  programming: "Programming languages",
  open_source: "Open source",
  web: "The web platform",
  ai: "AI",
  research: "Research papers",
  infrastructure: "Infrastructure",
  startups: "Startups",
  tech_news: "Tech news",
  knowledge: "General knowledge",
};

/** A web_find step's limits, shared by the validator, the app and the drawer (the engines carry the same numbers). */
export const WEB_FIND_MAX_TEXT_CHARS = 200;
export const WEB_FIND_MAX_TOPICS = 4;
export const WEB_FIND_MAX_DAYS = 30;
export const WEB_FIND_MAX_LIMIT = 25;

/** What a web_find step says when the index can't be asked: the step's whole error. One copy, for the app and the TypeScript golden harness; check:web-index holds the Python harness's copy equal to it. */
export const WEB_FIND_UNAVAILABLE = "Autonome's web index couldn't be reached just now, so nothing was found. The next run tries again.";

/** How many finds one company's plans may make a minute, per isolate (engineWebFind). */
export const WEB_FIND_PER_MINUTE = 30;
/** What a web_find step says over that: the step's whole error. */
export const WEB_FIND_TOO_MANY = `This company's Flows have asked Autonome's web index for more than ${WEB_FIND_PER_MINUTE} finds in the last minute, so this one waited. The next run tries again; if it keeps happening, spread the plans out.`;
