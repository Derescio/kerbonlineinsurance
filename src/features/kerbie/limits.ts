// Limits the panel and the chat route share (7.2, decisions 6 and 8), so they can't drift apart.

export const MAX_MESSAGES = 10;
export const MAX_USER_CHARS = 1_000;
export const MAX_ASSISTANT_CHARS = 4_000;
/** The server refuses a reply signed longer ago than this */
export const REPLY_MAX_AGE_MS = 2 * 60 * 60 * 1000;
/** The panel stops sending a reply 5 minutes before the server would refuse it */
export const PANEL_REPLY_CUTOFF_MS = REPLY_MAX_AGE_MS - 5 * 60 * 1000;
/**
 * The burst rule against bots (7.2, decision 10): the route counts it, the panel's copy names it.
 * 20, not 10, since a driver given one detail at a time takes about 9 messages (fix after 7.5)
 */
export const BURST_MESSAGES = 20;
export const BURST_MINUTES = 10;
