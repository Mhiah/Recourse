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
