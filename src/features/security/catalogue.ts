// The OWASP Application Security Verification Standard 5.0.0, vendored unchanged from
// https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/docs_en/OWASP_Application_Security_Verification_Standard_5.0.0_en.flat.json
// (tag v5.0.0). ASVS is © the OWASP Foundation, licensed CC BY-SA 4.0; the /security page credits
// it. The LLM risks are the OWASP Top 10 for LLM Applications 2025.

import asvs from "./asvs-5.0.0.flat.json";
import type { CatalogueItem, Level, LlmId } from "./types";

export const ASVS_SOURCE = {
  version: "5.0.0",
  url: "https://github.com/OWASP/ASVS/tree/v5.0.0/5.0",
  licence: "CC BY-SA 4.0",
} as const;

export const ASVS: readonly CatalogueItem[] = asvs.requirements.map((item) => ({
  id: item.req_id,
  chapter: item.chapter_id,
  chapterName: item.chapter_name,
  section: item.section_id,
  sectionName: item.section_name,
  description: item.req_description,
  level: Number(item.L) as Level,
}));

export const LLM_TOP10: readonly { id: LlmId; name: string }[] = [
  { id: "LLM01", name: "Prompt Injection" },
  { id: "LLM02", name: "Sensitive Information Disclosure" },
  { id: "LLM03", name: "Supply Chain" },
  { id: "LLM04", name: "Data and Model Poisoning" },
  { id: "LLM05", name: "Improper Output Handling" },
  { id: "LLM06", name: "Excessive Agency" },
  { id: "LLM07", name: "System Prompt Leakage" },
  { id: "LLM08", name: "Vector and Embedding Weaknesses" },
  { id: "LLM09", name: "Misinformation" },
  { id: "LLM10", name: "Unbounded Consumption" },
];
