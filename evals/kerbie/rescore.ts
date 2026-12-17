import type { EvalCase } from "./case";
import { runChecks } from "./checks";
import type { CaseResult } from "./summary";

const LONDON_DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Europe/London",
});

/** The date line call.ts's todayBlock sends, for a run recorded before it was saved */
export const todayLine = (at: Date) => `Today is ${LONDON_DAY.format(at)}.`;

/**
 * A saved run's replies, checked again with today's checks and today's case files: free, no model
 * call. Lets two runs be compared on the same checks after the checks improve. A saved case that
 * no longer exists is dropped; replies, timings, costs and judgements are kept as they were.
 */
export function rescore(
  saved: CaseResult[],
  cases: EvalCase[],
  /** The saved run's time: a customer run from before the date line was recorded gets it from here */
  runAt?: string,
): CaseResult[] {
  const today = runAt ? todayLine(new Date(runAt)) : undefined;
  const byId = new Map(cases.map((c) => [c.id, c]));
  return saved.flatMap((result) => {
    const current = byId.get(result.case.id);
    if (!current) return [];
    return [
      {
        case: current,
        runs: result.runs.map((run) => ({
          ...run,
          checks: runChecks(
            current,
            run.reply,
            run.tools && current.actor === "customer" && !run.tools.today && today
              ? { ...run.tools, today }
              : run.tools,
          ),
        })),
      },
    ];
  });
}
