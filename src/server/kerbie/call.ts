import { createAnthropic } from "@ai-sdk/anthropic";
import type { LanguageModel, SystemModelMessage, ToolSet } from "ai";

import type { Actor } from "#/server/auth/actor";

import { KERBIE_CHAT, chatSettingsFor } from "./config";
import { KNOWLEDGE } from "./knowledge";
import { createMockKerbieModel } from "./mock-model";
import { SYSTEM_PROMPT } from "./prompt";

// Everything model-specific about one Kerbie turn (7.2, decision 3): the route asks this function,
// so 7.4 adds tools per role here without touching the route. Tools render before the system
// prompt, so each role's tool list must stay fixed and sorted or the cache resets every call.

export interface KerbieCall {
  model: LanguageModel;
  instructions: SystemModelMessage;
  tools: ToolSet;
  providerOptions: { anthropic: { thinking: { type: string }; effort: string } };
}

const INSTRUCTIONS: SystemModelMessage = {
  role: "system",
  content: `${SYSTEM_PROMPT}\n\n<knowledge>\n${KNOWLEDGE}\n</knowledge>`,
  providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
};

let anthropic: ReturnType<typeof createAnthropic> | undefined;

function useMock(): boolean {
  return process.env.KERBIE_MOCK_MODEL === "1" && process.env.VERCEL_TARGET_ENV !== "production";
}

export function buildKerbieCall(
  _actor: Actor | null,
  /** The eval only: try another chat model; the route always uses KERBIE_CHAT */
  options: { model?: string } = {},
): KerbieCall {
  const chat = options.model ? chatSettingsFor(options.model) : KERBIE_CHAT;
  anthropic ??= createAnthropic();
  return {
    model: useMock() ? createMockKerbieModel() : anthropic(chat.model),
    instructions: INSTRUCTIONS,
    // 7.4 adds read tools for customers here; guests keep knowledge only
    tools: {},
    providerOptions: {
      anthropic: { thinking: { type: chat.thinking }, effort: chat.effort },
    },
  };
}
