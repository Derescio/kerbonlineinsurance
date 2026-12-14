import type { RateRule } from "#/server/db/rate-limit";

// Rate rules for writes that don't own a module of their own (4.5c names this file). Each is per
// signed-in user, keyed by the write's action.

/** Saving a car quote at the gate (5.6, decision 5) */
export const QUOTE_SAVE_RULE: RateRule = { max: 20, windowSeconds: 60 * 60 };

/** Paying for a saved quote (5.6, decision 7) */
export const QUOTE_PAY_RULE: RateRule = { max: 10, windowSeconds: 60 * 60 };

/** Pricing a policy change (6.3b): each dialog prices as its form fills in, every edit */
export const POLICY_CHANGE_PRICE_RULE: RateRule = { max: 120, windowSeconds: 60 * 60 };

/** Sending or editing a review (6.7, decision 5): submits and edits share it */
export const REVIEW_WRITE_RULE: RateRule = { max: 10, windowSeconds: 60 * 60 };

/** Finding a customer by email on the audit log (6.8c, decision 11): it tells whether an account exists */
export const AUDIT_LOOKUP_RULE: RateRule = { max: 30, windowSeconds: 60 * 60 };

/** The 6.13 import endpoint (decision 3): one key for the one pipeline, every page of every run */
export const IMPORT_PULL_RULE: RateRule = { max: 600, windowSeconds: 60 * 60 };

/**
 * Kerbie's messages (7.2, decision 10), per user or per hashed guest IP, every message: a floor
 * against abuse. The day rule is high because guests behind one office or carrier share an IP.
 * 7.3 replaces the day rule with the real quota and spend cap.
 */
export const KERBIE_BURST_RULE: RateRule = { max: 10, windowSeconds: 10 * 60 };
export const KERBIE_DAY_RULE: RateRule = { max: 100, windowSeconds: 24 * 60 * 60 };
