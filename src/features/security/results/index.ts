import type { RequirementResult } from "../types";
import { v01 } from "./v01";
import { v02 } from "./v02";
import { v03 } from "./v03";
import { v04 } from "./v04";
import { v05 } from "./v05";
import { v06 } from "./v06";
import { v07 } from "./v07";
import { v08 } from "./v08";
import { v09 } from "./v09";
import { v10 } from "./v10";
import { v11 } from "./v11";
import { v12 } from "./v12";
import { v13 } from "./v13";
import { v14 } from "./v14";
import { v15 } from "./v15";
import { v16 } from "./v16";
import { v17 } from "./v17";

// Every recorded ASVS result, one file per chapter (8.1a). A chapter joins REVIEWED_CHAPTERS when
// its review is finished; from then on every Level 1 and 2 requirement in it must have a result.

export const ASVS_RESULTS: readonly RequirementResult[] = [
  ...v01,
  ...v02,
  ...v03,
  ...v04,
  ...v05,
  ...v06,
  ...v07,
  ...v08,
  ...v09,
  ...v10,
  ...v11,
  ...v12,
  ...v13,
  ...v14,
  ...v15,
  ...v16,
  ...v17,
];

/** ASVS chapters (V1 … V17), plus "LLM", whose review is finished */
export const REVIEWED_CHAPTERS: readonly string[] = [
  "V1",
  "V2",
  "V3",
  "V4",
  "V5",
  "V6",
  "V7",
  "V8",
  "V9",
  "V10",
  "V11",
  "V12",
  "V13",
  "V14",
  "V15",
  "V16",
  "V17",
  "LLM",
];

/** True until 8.1b closes: then no result may be `fail` */
export const ALLOW_FAIL = true;

export const LEFT_OUT_REASON =
  "Level 3 requirement outside the chosen scope: aimed at systems such as banking or medical, " +
  "beyond a site that takes payments and holds personal data.";
