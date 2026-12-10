// Every read exported here needs a row in the permission suite's `cases`, and every by-id read
// needs its `owner` set there. The suite also scans this folder for reads missing from this file.
// Every protected read. The permission suite iterates these exports, so a read left out of here is
// a read left out of the suite.
export * from "./claims";
// The staff claims console (6.10): the queue, counts, a claim and the handlers list, staff only
export * from "./claims-staff";
// The claim page's messages (6.6): send and mark seen, both writes
export * from "./claim-messages";
// The bell (6.6): the user's own notifications, signed in
export * from "./notifications";
// Uploads (4.10): the four reads; the writes (createUpload and the rest) are `kind: "write"`
export * from "./files";
export * from "./import-reads";
export * from "./imports";
// Adding the other product (6.1b): the saving's offer and the Overview's cards, signed in
export * from "./multi-policy";
export * from "./policies";
// Saved quotes, the pay page and the purchase (5.6): owner-only
export * from "./quotes";
export * from "./referrals";
export * from "./change-referrals";
// Reviews (6.7): the review page and the Overview prompt, signed in; submit and edit are writes
export * from "./reviews";
// Review moderation (6.8): the queue, counts, photo links and the console, staff only; approve and reject are writes
export * from "./review-moderation";
export * from "./staff-admin";
// The audit log (6.8c): admins only; Verify chain is a write and isn't exported here
export * from "./audit-viewer";
// Account settings (6.3): personal details and recent activity, signed in; the mobile save is a write
export * from "./settings";
// Not protected reads: the account state and what's on file (4.7), for callers that already know
// who is asking. The suite's completeness scan skips this module. Named, so the raw writes behind
// closure and delete (deleteUserRow, insertClosure, lockUser and the rest) stay in
// "#/server/data/account", imported only by src/server/account.
export {
  getAccountState,
  hasRecordsOnFile,
  openClaimReference,
  recordsOnFile,
  type AccountState,
  type RecordsOnFile,
} from "./account";
