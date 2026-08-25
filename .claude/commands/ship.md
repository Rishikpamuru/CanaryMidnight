---
description: Run a feature request through planner → builder → breaker → reviewer, stopping if the reviewer rejects.
argument-hint: <feature request>
---

Run the following four-stage pipeline for this feature request, in strict sequence. Do not skip stages or run them out of order.

Feature request: $ARGUMENTS

## Pipeline

1. **planner** — Dispatch to the `planner` subagent with the feature request above. It returns a spec (Goal, Files to touch, Behavior, Edge cases, Out of scope, Open questions). If the planner reports the request is too vague to plan, stop here and report that back instead of continuing.

2. **builder** — Dispatch to the `builder` subagent, giving it the planner's full spec verbatim. It implements the spec and reports back what it changed, file by file.

3. **breaker** — Dispatch to the `breaker` subagent, giving it the planner's spec and the builder's report of what changed. It writes and runs adversarial tests and reports which pass/fail with concrete failure details.

4. **reviewer** — Dispatch to the `reviewer` subagent, giving it: the planner's spec, the builder's report, and the breaker's test results. It checks the implementation against the spec and returns a verdict: APPROVED, or REJECTED with numbered reasons.

## Stopping condition

- If the reviewer returns **REJECTED**: stop the pipeline. Do not loop back to the builder automatically. Report the rejection reasons to the user verbatim (numbered list, spec items and files cited) and ask how they'd like to proceed (e.g. re-run the builder against the specific fixes, revise the spec, or handle manually).
- If the reviewer returns **APPROVED**: report a short summary to the user — what was built (files touched), what the breaker tested, and the reviewer's approval note.

## Notes

- Pass full context between stages — each subagent should receive the actual prior output (spec text, diffs/file lists, test results), not a paraphrase.
- If any stage's subagent surfaces a blocking problem outside the normal flow (e.g. builder hits a codebase state that contradicts the spec, breaker can't run the test suite), stop and surface that to the user rather than pushing forward to the next stage.
