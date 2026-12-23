import type { RequirementResult } from "../types";

// ASVS 5.0.0 chapter V17 WebRTC (reviewed 23 Dec 2026). See results/index.ts.
const NO_WEBRTC = "Kerb uses no WebRTC: no calls, video, TURN, media or signalling servers.";

export const v17: RequirementResult[] = [
  { id: "V17.1.1", result: "not-applicable", note: NO_WEBRTC, evidence: [] },
  { id: "V17.2.1", result: "not-applicable", note: NO_WEBRTC, evidence: [] },
  { id: "V17.2.2", result: "not-applicable", note: NO_WEBRTC, evidence: [] },
  { id: "V17.2.3", result: "not-applicable", note: NO_WEBRTC, evidence: [] },
  { id: "V17.2.4", result: "not-applicable", note: NO_WEBRTC, evidence: [] },
  { id: "V17.3.1", result: "not-applicable", note: NO_WEBRTC, evidence: [] },
  { id: "V17.3.2", result: "not-applicable", note: NO_WEBRTC, evidence: [] },
];
