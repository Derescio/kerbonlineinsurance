import { createAnthropic } from "@ai-sdk/anthropic";
import { isStepCount } from "ai";
import type {
  LanguageModel,
  PrepareStepFunction,
  StopCondition,
  SystemModelMessage,
  ToolSet,
} from "ai";

import type { Actor } from "#/server/auth/actor";

import { KERBIE_STEP_CAP, roleModels, type RoleModels } from "./config";
import { createFallbackModel } from "./fallback-model";
import { KNOWLEDGE } from "./knowledge";
import { createMockKerbieModel } from "./mock-model";
import { CUSTOMER_PROMPT, GUEST_PROMPT } from "./prompt";
import { todayLine } from "./today-line";
import { kerbieRole, toolsFor, type KerbieRole } from "./tools";
import type { KerbieSources } from "./tools/sources";

// Everything model-specific about one Kerbie turn (7.2, decision 3): the route asks this function,
// so tools per role live here (7.4). Tools render before the system prompt, so each role's tool
// list stays fixed and sorted, and each role has its own cached prompt, or the cache resets.

export interface KerbieCall {
  role: KerbieRole;
  /**
   * The role's main model, wrapped with its fallback when it has one (7.6, decision 5). The route
   * reserves and costs from `models`.
   */
  model: LanguageModel;
  models: RoleModels;
  /** The role's cached prefix: the same on every request of the role */
  instructions: SystemModelMessage;
  /**
   * What the model is sent as system blocks: the cached prefix, then (for a customer) today's date
   * in a block of its own after the cache marker, so the prefix stays the same (cost rule 1)
   */
  system: SystemModelMessage[];
  tools: ToolSet;
  /** At most KERBIE_STEP_CAP model calls (7.4, decision 7) */
  stopWhen: StopCondition<ToolSet>;
  /** The last step writes an answer: a tool call nobody reads would be a wasted call */
  prepareStep: PrepareStepFunction<ToolSet>;
  providerOptions: {
    anthropic: { thinking: { type: string; display?: "omitted" }; effort: string };
  };
}

const instructionsFor = (prompt: string): SystemModelMessage => ({
  role: "system",
  content: `${prompt}\n\n<knowledge>\n${KNOWLEDGE}\n</knowledge>`,
  providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
});

/** One constant per role, so every request of a role shares its cached prefix */
const INSTRUCTIONS: Record<KerbieRole, SystemModelMessage> = {
  guest: instructionsFor(GUEST_PROMPT),
  customer: instructionsFor(CUSTOMER_PROMPT),
};

const stopWhen = isStepCount(KERBIE_STEP_CAP);
const prepareStep: PrepareStepFunction<ToolSet> = ({ stepNumber }) =>
  stepNumber >= KERBIE_STEP_CAP - 1 ? { toolChoice: "none" } : undefined;

/**
 * Today's London date and the birth-date limits, for checking a driver's dates as soon as they're
 * given (fix after 7.5): never cached and never part of the prefix
 */
export function todayBlock(now: Date): SystemModelMessage {
  return { role: "system", content: todayLine(now) };
}

let anthropic: ReturnType<typeof createAnthropic> | undefined;

function useMock(): boolean {
  return process.env.KERBIE_MOCK_MODEL === "1" && process.env.VERCEL_TARGET_ENV !== "production";
}

/** The provider's model for the role, inside the fallback wrapper when the role has a fallback */
function modelFor(models: RoleModels, provider: ReturnType<typeof createAnthropic>): LanguageModel {
  const main = provider(models.main.model);
  if (!models.fallback) return main;
  return createFallbackModel({
    main,
    mainId: models.main.model,
    fallback: provider(models.fallback.model),
    fallbackId: models.fallback.model,
    fallbackThinking: models.fallback.thinking,
    firstChunkMs: models.firstChunkMs,
  });
}

export function buildKerbieCall(
  actor: Actor | null,
  /**
   * The eval only: try another chat model (the route always uses the role's own), and read fixture
   * sources instead of the database. Tests also pass sources.
   */
  options: { model?: string; sources?: KerbieSources; headers?: Headers; now?: Date } = {},
): KerbieCall {
  const role = kerbieRole(actor);
  const models = roleModels(role, options.model);
  const chat = models.main;
  anthropic ??= createAnthropic();
  const provider = anthropic;
  return {
    role,
    model: useMock() ? createMockKerbieModel() : modelFor(models, provider),
    models,
    instructions: INSTRUCTIONS[role],
    system:
      role === "customer"
        ? [INSTRUCTIONS[role], todayBlock(options.now ?? new Date())]
        : [INSTRUCTIONS[role]],
    tools: toolsFor(actor, options.sources, { headers: options.headers ?? new Headers() }),
    stopWhen,
    prepareStep,
    providerOptions: {
      anthropic: {
        // Adaptive thinking stays on the server: the panel only ever shows text, and "omitted"
        // keeps the thinking itself out of the response
        thinking:
          chat.thinking === "adaptive"
            ? { type: "adaptive", display: "omitted" }
            : { type: chat.thinking },
        effort: chat.effort,
      },
    },
  };
}
