# Reconciliation

The engine, the answer key and the specification tests were written separately from `docs/SPEC.md`. This lists every place they disagreed, the cause, and which side was changed.

## Runs

| Run | Seeds | Months | Engine: too high / too low / dollar error / wrong labels | Months with other differences | File in `bench/results/` |
|---|---|---|---|---|---|
| Very first | 1 to 1000, plus year 1 | 1,012 | 0 / 0 / 0.00 / 0 | 277 (**fail**) | `first-run.json` |
| First run of this reconciliation | 1 to 1000 | 1,000 | 0 / 0 / 0.00 / 0 | 0 | `reconciliation-first-run.json` |
| Fresh seeds, after all changes | 100001 to 105000 | 5,000 | 0 / 0 / 0.00 / 0 | 0 | `fresh-seeds.json` |

`first-run.json` is an unchanged copy of the first benchmark output ever produced (14:58:41 UTC). It failed. The key and runner were corrected (items 1 and 2) before reconciliation began, so the first run here already passed. It is not presented as the first run.

On the fresh seeds the control claimed too much in 4,414 months and too little in 71, with a total error of 9,877,237.03 and 15,938 wrong labels. The generated months are packed with hard cases on purpose, so these are not real-world error rates.

## Disagreements

| # | What differed | Who was wrong, and why | Changed |
|---|---|---|---|
| 1 | Invoice missing: the key kept `grossCents` and `dueCents`, the engine gave 0. | Key. The Output section says gross, due and outstanding are 0 for `UNVERIFIED`. | Key, by its author, after seeing the engine's output |
| 2 | `totals.capCents` with no credit due: the key said 0, the engine gave the latest version's cap (181 months). | Neither. The specification was silent. It is a display value and changes no claim. | The runner stopped comparing it. Now defined in SPEC.md, clarification 2, and covered by an engine test. The key still leaves it out and was not made to agree. |
| 3 | The change for item 2 also dropped the cap comparison when the invoice is missing. | Key. The Money section defines the cap by the decisive versions, and those exist without an invoice. | Key: comparison restored. The engine agreed. |
| 4 | `creditLineIds` changed when invoice rows were reordered (test seeds 20260141 and 34). Money and results did not. | Engine. The specification gave no order for credit lines, and the evidence shown should not depend on the order of rows in a file. | Engine: lines are applied in order of id. SPEC.md, clarification 4. Engine test added, which fails on the old code. |

The runner now also compares each finding's clause. No specification test was changed, loosened or removed.

Items 1 and 2 were changed with the engine's output in view, so they were not blind. The money and label measures were zero before and after them.

## Open: missing evidence can raise a claim

Not a disagreement: the engine, key and tests all follow the specification, and the specification has the gap. **The benchmark does not detect it, because the key uses the same rule.**

An unknown ticket is dated at `createdAt` and counted under its known priority. Losing the history of a ticket that was really met elsewhere takes it out of N. Reproduced on the engine, with a 95% target:

- 19 met and 1 failed in February is `MET`, nothing claimed. One of the met tickets was opened on 31 January at 23:50 and answered on 1 February at 00:10. Mark its history incomplete and February becomes 18 met, 1 failed: `CREDIT_DUE`, 500.00 claimed.
- The same happens when an incomplete ticket was opened at P3 and raised to P1 minutes later.

In benchmark seeds 1 to 1000, marking one complete ticket at a time as incomplete raised the claim in 59 of 17,884 trials, across 38 months.

This was left as it is because the specification states the date rule outright, and changing it changes the key as well. Suggested rule: when an incomplete or null-priority ticket could have counted in this month under a rule, and counting it as met would remove the credit, return `UNVERIFIED`. Until then, claims should not be described as impossible to overstate when evidence is missing.

## Other limits

- `UNVERIFIED` can appear with no unknown ticket after a mid-month change to a stricter target (SPEC.md, clarification 11). Nothing is claimed, but the reason code still reads `EVIDENCE_MISSING`, which is misleading there.
- An invoice with no lines for the review month counts as "nothing credited", so uploading the wrong month's invoice can overstate a claim. The engine and tests agree on this reading. The app should warn.
- The benchmark does not compare the decisive ticket, performance, minutes used, reasons, steps, CSV or contract parsing, or claim drafting. Some of these have unit tests only.

## Second review

Reviewers attacked the engine by hand after the runs above. Several of their findings were places where the engine, the key and the specification agreed and were all wrong, so a clean benchmark had not shown them. Each fix has a regression test in `test/engine/hardening.test.js`. The new rules are SPEC.md clarifications 12 to 20.

### Rules changed, in the engine and in the key

The key was changed knowing what the engine would do, so these changes were not blind. The random timelines are unchanged: a seed still builds the same tickets.

| # | Problem | Now |
|---|---|---|
| 5 | One missing root cause report could be claimed in two months after a reopening. | A failure on record stays in its month (clarification 12). Engine only: the generator never records a report before a reopening, so the key needed no change and **the benchmark does not test this**. Unit tests do. |
| 6 | Resolved then Closed: the report clock ran from Resolved. | It runs from the last resolved status, unless a failure was already on record (clarification 12). Engine only, as for item 5. |
| 7 | A report failure was claimed although part of the ticket's history was missing. | `UNKNOWN` (clarification 13). Engine, key and self-check. |
| 8 | Reopening a met ticket after the month ended could create a claim for that month. | `UNVERIFIED`, reason `REOPENED_LATER` (clarification 14). Engine and key. |
| 9 | Failures at the same instant: the key kept ticket order, the specification says text order of the key. This was missing from the list of disagreements above. | Key corrected. The runner now compares the decisive ticket. |

On seeds 1 to 1000 the old engine differs from the corrected key in 17 months. In 3 of them it claimed too much, by 6,682.05 in total. The new engine matches all 1,000.

### Fixed in the engine only

- A rule or suspension with no visible clause, a ticket with no `events` list or no true or false `historyComplete`, control characters in keys and clauses, and an invoice with no currency are refused.
- Malformed input gives an `EngineError`, never a raw `TypeError`.
- The claim letter quotes performance from the failures it names, and states suspended failures and missing records beside it.
- A claim cannot be approved unless its total is the sum of lines that each have a clause, version and ticket. It cannot change after approval.
- `verifySnapshot` is false for evidence that is absent or unusable. Lists with holes cannot be frozen.
- Business hours that cross a clock change, and days that close at 24:00 (clarifications 15 and 16).
- A missed target that earns nothing carries a reason: `NO_AMOUNT`.
- Contract mistakes are reported on their own row. Crossed-out text in the contract table is refused.

### Not changed

- **A limit used up exactly at closing time.** Finishing the same evening is still late. The specification defines the due instant, and the engine and key read it the same way. The ticket's reason now says that no counted time had passed, so a person can decide. A supplier may dispute such a failure.
- **A credit reversed on the invoice** counts as two credits, by the absolute-value rule. It can only claim too little. Listed under Known limits.
- **`CREDIT_DUE` with 0 to pay** stays the label for a missed target that earns nothing, as for a used-up cap. `MET` would be untrue.
- **Missing evidence can raise a claim** was still open here. It is closed under Third change below.

### Final run

| | Engine | Control | Stronger control |
|---|---|---|---|
| **5,000 months, seeds 700001 to 705000** (`final.json`) | | | |
| Claimed too much, months | 0 | 4,404 | 2,404 |
| Claimed too little, months | 0 | 79 | 123 |
| Total dollar error | 0.00 | 9,807,808.69 | 4,490,513.62 |
| Wrong result labels | 0 | 16,098 | 12,713 |
| Other differences, months | 0 | not compared | not compared |
| **One supplier, 12 months, year seed 1** (`final-year.json`) | | | |
| Claimed too much, months | 0 | 12 | 5 |
| Claimed too little, months | 0 | 0 | 0 |
| Total dollar error | 0.00 | 15,067.40 | 4,081.36 |
| Wrong result labels | 0 | 35 | 23 |

Seeds 700001 to 705000 had not been run before, and this was the first run on them. The year is the same one as in the very first run. Correct claims came to 3,065,012.55 over 95,528 tickets, and 3,139.52 over 1,617 tickets for the year.

The first control ignores credits on the invoice and claims without an invoice, by design. The stronger control does neither and leaves out tickets with missing records, so it is the fairer comparison. Quote both.

Zero differences means the engine and the key agree on these generated months. It does not prove a rule that both share, as this review showed. The rule in item 8 changed the result in only 9 of the 5,000 months.

## Third change: missing evidence can never raise a claim

Until now, losing a ticket's history could move it out of the month it belonged to. A small month could then fall below target and a claim appear. The key followed the same rule, so the benchmark could not show it, and the property test skipped those cases.

The property test now has no exceptions: remove any evidence from any ticket and no credit, due amount or claim may grow. The engine as it stood before this change fails that test, in one case going from 2,125.00 to 899,999,999.99. The new engine passes. The rule is SPEC.md clarification 21.

The key was changed by the same person as the engine, knowing the rule, so it was not blind. On the first comparison, 11 of 1,500 months differed. The key had missed P1 tickets that were resolved, then reopened, with no report on record. The key was corrected. The property test does not use the key at all.

Final run after this change, on seeds 900001 to 905000 (not run before) is `final-strict.json`; the supplier year is `final-strict-year.json`. The earlier `final.json` and `final-year.json` belong to the older rule and are kept as a record.
