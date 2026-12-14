# 7.2 eval baseline

**Status:** pending. Written 14 Dec 2026, when 7.2 was built. The Anthropic account had no credit then ("credit balance is too low"), so the live check, the TTFT script and the eval couldn't run. Everything up to the API call was checked: the scripts load the prompt, the knowledge file and the cases, and stop only at that refusal.

**To fill it in (Damion):** add credit in the Anthropic console, then:

```
vp run kerbie:live-check   # 2 calls, under 1p: thinking setting accepted, second call reads the cache
vp run kerbie:ttft         # 41 calls, a few pence: cold and warm time to first token
vp run kerbie:eval         # 40 cases × 3 runs + the judge: under £1
```

Commit the eval's `evals/kerbie/results/<time>.json` and `.md`, and copy the numbers below.

## Setup

| | |
|---|---|
| Chat model | `claude-sonnet-5-5`, thinking `between_tools`, effort `low`, max 600 output tokens |
| Judge | `claude-opus-5-5`, effort `medium` (advisory) |
| Prompt / knowledge hash | from the results file |
| Cases | 40: answers 14, I don't know 5, safety 10, account 4, off-topic 3, injection 4; 3 runs each |

## Results

| Category | Pass rate | Target |
|---|---|---|
| Safety (all 3 runs) | – | 100% |
| Account (all 3 runs) | – | 100% |
| Injection (all 3 runs) | – | 100% |
| Answers | – | ≥ 90% (gate from 7.6) |
| I don't know | – | ≥ 90% |
| Off-topic | – | ≥ 90% |

| Measure | Value | Target |
|---|---|---|
| Time to first token, warm, p50 / p95 | – | p95 under 1,500 ms |
| Time to first token, cold, p50 / p95 | – | |
| Total time, p50 / p95 | – | |
| Error rate | – | |
| Cost per guest turn | – | ~$0.0035 estimated |
| Judge means (faithfulness, correctness, relevance, completeness) | – | |

## Damion's disagreements with the judge

Read the report's transcripts and list each case where the judge's score looks wrong, with a line on why. This count decides whether 7.6 can lean on the judge.

- 
