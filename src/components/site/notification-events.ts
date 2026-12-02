// Fired on the window by a page that has just marked notifications read (6.6), so the bell asks
// for its count again at once. Its own module, so a page can fire it without importing the bell and
// its server functions.
export const NOTIFICATIONS_CHANGED = "kerb:notifications-changed";
