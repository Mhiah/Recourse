# Engine specification

Pure functions. No Forge imports, no clock reads, no network. Plain JavaScript ES modules (`.js`, JSDoc types), Node 22+.
All instants in input and output are ISO-8601 UTC strings (`2026-01-05T09:00:00.000Z`). All money is integer cents.
All percentages are integer basis points (9500 = 95%).

## Input: `reviewMonth({ versions, tickets, invoice, month, asOf })`

- `month`: `"YYYY-MM"`, in the contract's time zone.
- `asOf`: ISO instant. Nothing after it has happened yet; ignore events later than it.
- `invoice`: `null` when no invoice was supplied, else `{ id, currency, lines: [{ id, month, type: "fee"|"credit"|"other", clause: string|null, description, amountCents }] }`.
  A credit's `amountCents` may be negative or positive; its size is the absolute value. Only `type: "credit"` lines whose `month` equals the review month count.
- `versions[]` (contract versions):
  ```
  { id, label, effectiveFrom: "YYYY-MM-DD", timeZone: IANA name, currency,
    businessHours: { days: [1..7, Monday = 1], start: "09:00", end: "17:00" },
    holidays: ["YYYY-MM-DD"], monthlyFeeCents, capBps, pauseOnCustomerWait: boolean,
    suspensions: [{ from: "YYYY-MM-DD", to: "YYYY-MM-DD" (inclusive), clause, reason }],
    rules: [{ id, metric: "response"|"resolution"|"rca", priority: "P1"|"P2",
              calendar: "24x7"|"business", limitMinutes (response, resolution) | limitBusinessDays (rca),
              targetBps, creditBps, clause }],
    source: { pageId, pageVersion, sha256 } | null }
  ```
  Rule ids: `P1_RESPONSE, P2_RESPONSE, P1_RESOLUTION, P2_RESOLUTION, RCA` (RCA has priority P1).
  A version is in force from local midnight of `effectiveFrom` in its time zone until the next version starts.
- `tickets[]`:
  ```
  { key, summary, createdAt, priority: "P1".."P4"|null (at creation), initialStatus: "new" (default) , historyComplete: boolean,
    events: [ { at, type: "status", to: "new"|"in_progress"|"waiting_customer"|"resolved" },
              { at, type: "priority", to: "P1".."P4" },
              { at, type: "response" },
              { at, type: "rca_delivered" }, { at, type: "rca_not_delivered" } ] }
  ```
  Events may arrive unsorted. Sort by `at`, stable.

## Clocks

- **Version for the clock**: the version in force when the clock starts supplies the time limit, calendar, holidays and the pause setting.
- **Version for the money**: the version in force at the moment of failure supplies the target, credit %, fee, cap, suspension and clause number. If that version has no such rule, the ticket is not measured for it.
- `24x7`: elapsed real minutes. `business`: only minutes inside business hours on business days that are not holidays, in local time (daylight-saving safe).
- **Response** is satisfied by the first `response` event or the first status event leaving `new`, whichever is earlier. Nothing pauses it.
- **Resolution** is satisfied by the last `resolved` status with no later non-resolved status. Time while resolved before a reopening does not count, and the clock carries on after reopening. If `pauseOnCustomerWait`, time in `waiting_customer` does not count.
- The **due instant** is when the counted time reaches the limit. Finishing at or before it is met (`<=`).
- A failure is final: later resolution or a lowered priority does not undo it.
- **Changed priority**: severity order P1 > P2 > P3 > P4. The clock for priority p starts the first moment the ticket was at p or more severe. Walk the ticket's priority periods in time order: in a period at priority p, use rule p; the first thing to happen inside the period, satisfied or due, decides the outcome for that metric. If the due instant for p was already passed when the period began, it fails at the start of the period. Satisfied during a period with no rule means not measured. So each ticket is counted at most once per metric.
- **RCA**: applies when the ticket's priority at its final resolution equals the rule's priority (clarification 12 says which resolution decides after a reopening). Due at the close of business on the Nth business day after the local resolution date (the resolution day itself never counts). `rca_delivered` at or before due = met; delivered later = failed; `rca_not_delivered` recorded and due passed = failed; neither recorded and due passed = UNKNOWN; not yet due = pending.

## Outcome of a ticket under a rule: `MET | FAILED | UNKNOWN | PENDING | NOT_MEASURED`

- `UNKNOWN` when evidence is missing: `historyComplete` is false, or `priority` is null. Missing evidence is never a failure. An unknown ticket with a null priority or incomplete history counts once under each response/resolution rule that could apply: its known priority's rules, or both P1 and P2 rules when priority is null. For RCA, an incomplete history or null priority gives no RCA measurement unless the ticket has a recorded resolution and known priority, in which case apply the RCA rules above, except that a failure becomes `UNKNOWN` when the history is incomplete.
- `outcomeAt`: MET = the satisfied instant; FAILED = the due instant (or period start, above); UNKNOWN = `createdAt` (for RCA, the due instant).
- `PENDING`: not satisfied, and the due instant is after `asOf`. Not counted.
- A ticket belongs to the month containing `outcomeAt` in the time zone of the version in force at that moment. So a ticket opened on the 31st and due on the 1st counts in the next month. Outcomes before the first version are not measured.

## Result for a rule in the month

Count over tickets whose outcome falls in the month: M met, F failed while credits were not suspended, S failed while suspended, U unknown (Uo outside a suspension, Us inside, judged at `outcomeAt`). N = M+F+S+U.
`below(x, t)` means `(N - x) * 10000 < t * N` (integers).

1. Sort the F failures by time. The first i-th failure (i = 1..F) with `below(i, target of the version at that failure)` is the **decisive failure**. If there is one: a credit is due. Its version supplies clause, credit %, fee and cap.
2. Else, with t = target of the latest version in force during the month that has the rule: `below(F+Uo, t)` → `UNVERIFIED`.
3. Else `below(F+S, t)` → `SUSPENDED`.
4. Else `below(F+S+U, t)` → `UNVERIFIED`.
5. Else `MET` (including N = 0).

## Money

- `grossCents = floor(monthlyFeeCents * creditBps / 10000)`. Round down: never over-claim.
- Monthly cap = `floor(monthlyFeeCents * capBps / 10000)`, the smallest across the decisive versions in the month.
- Allocate the cap over credits in the order the rules appear in the ids list above: `dueCents = min(gross, cap left)`.
- Invoice credits: a credit line whose `clause` equals a due finding's clause is applied to that finding first, up to `dueCents`. Everything left over (no clause, unknown clause, or excess) is applied to the remaining findings in the same order. So total outstanding = `max(0, total due - total credits on the invoice)`.
- Result for a credit: outstanding = due - credited. credited 0 → `CREDIT_DUE`; credited >= due and due > 0 → `ALREADY_CREDITED`; between → `PARTLY_CREDITED`. If due is 0 because the cap is used up: `CREDIT_DUE` with `outstandingCents: 0` and `capped: true`.
- No invoice (`invoice` is null): what was already credited is unknown, so any due credit becomes `UNVERIFIED` with reason `INVOICE_MISSING`, `outstandingCents: 0` and the amount in `unverifiedCents`.

## Output

```
{ month, asOf, currency, inProgress: boolean (month not finished at asOf), versionIds: [versions in force during the month],
  findings: [ one per rule id present in any version in force during the month, in id order:
    { id: "<month>:<ruleId>", ruleId, metric, priority, result, reason: string|null, clause, versionId,
      counts: { total, met, failed, suspended, unknown }, targetBps, performanceBps ((M+U)/N to the nearest basis point, for display only: never at or above the target when it was missed, never 10000 when a ticket failed; null if N = 0),
      creditBps, feeCents, grossCents, dueCents, creditedCents, outstandingCents, unverifiedCents, suspendedCents, capped: boolean,
      decisiveTicket: key|null, creditLineIds: [invoice line ids applied],
      tickets: [ { key, summary, outcome, suspended: boolean, startAt, dueAt, satisfiedAt, outcomeAt, limitMinutes|limitBusinessDays,
                   usedMinutes, pausedMinutes, metOnlyBecausePaused: boolean, clause, clockVersionId, versionId, reason } ],
      steps: [ { label, value } ] plain-words calculation trail } ],
  totals: { capCents, grossCents, dueCents, outstandingCents, alreadyCreditedCents, unverifiedCents, suspendedCents, unmatchedCreditCents } }
```
For UNVERIFIED, SUSPENDED: gross/due/outstanding are 0 and the amount that would be at stake (floor(fee*creditBps/10000) at version t) is in `unverifiedCents` / `suspendedCents`.
`usedMinutes`: counted minutes from start until satisfied (or until asOf if still open), rounded down. `pausedMinutes`: minutes excluded for waiting on the customer, counted on the rule's own calendar. `metOnlyBecausePaused`: MET, but would have failed had the paused time counted.

Bad input (non-integer money, bad dates, no version in force during the month, duplicate rule ids) throws `EngineError` with `code` and a plain message.

## Modules in `src/engine/`

- `calendar.js`: `localDate(instantMs, tz)`, `localToUtcMs(dateStr, "HH:MM", tz)`, `addCounted(startMs, minutes, cal)`, `countedMinutes(aMs, bMs, cal)`, `closeOfNthBusinessDay(...)`
- `clocks.js`: `measureTicket(ticket, versions, asOf)` → measurements
- `review.js`: `reviewMonth(...)`, `versionAt(versions, ms)`
- `invoice.js`: `parseInvoiceCsv(text)`: header `invoice_id,month,line_id,type,clause,description,amount,currency`; quoted fields; strict money parsing to cents without floats (`1,234.56`, `-500.00`, `(500.00)`; reject more than 2 decimals); errors name the row
- `contract.js`: `parseContractTable(rows)`: rows = array of arrays of strings from the Confluence table → versions; format documented in that file; errors name the row
- `claim.js`: `draftClaim(review)` → text and line items, copied only from the review, only findings with outstanding > 0, refuses an in-progress month; `nextState(claim, action, actor, at)` for Draft > Approved > Sent > Recovered | Disputed; `freeze(evidence)` canonical JSON + SHA-256 (`node:crypto`), `verifySnapshot`
- `index.js`: re-exports

## Clarifications

Added when the engine, the answer key and the tests were compared. Each settles something the text above left open. Where readings differed in money, the one that claims less was chosen. `docs/RECONCILIATION.md` gives the reasons.

1. **Invoice missing.** `grossCents`, `dueCents` and `outstandingCents` are 0, as for every `UNVERIFIED`. `unverifiedCents` is the amount after the monthly cap.
2. **`totals.capCents`.** The smallest cap across the decisive versions, also when the invoice is missing. When no failure is decisive it is the cap of the latest version in force in the month, for display only.
3. **`capped`** is true whenever the cap reduces a credit, wholly or partly.
4. **Order of credit lines.** Invoice credit lines are applied in text order of their `id`, matching clauses first, then the rest. The order of rows on the invoice changes nothing. `creditLineIds` lists the lines in the order they were applied.
5. **`totals.unmatchedCreditCents`** is the size of the month's credit lines that no due credit could absorb.
6. **Ties.** Failures at the same instant are taken in text order of ticket key.
7. **No clock rule.** If no version, or a version without the rule, is in force when the clock starts, the ticket is not measured for that rule.
8. **RCA version.** The clock version is the one in force at the resolution that decides (clarification 12). A report delivered before the final resolution (for example before a reopening) is met.
9. **`initialStatus` other than `new`** counts as responded at `createdAt`.
10. **An invoice with no lines for the review month** is still a supplied invoice: nothing was credited. Only `null` means missing. The app should warn when the invoice has no line for the month.
11. **Step 2 without unknown tickets.** Step 2 uses the latest target, so a failure under an earlier, looser target can give `UNVERIFIED` with no unknown ticket. Nothing is claimed.

Added after review. Reasons are in `docs/RECONCILIATION.md`, second review.

12. **Which resolution decides an RCA.** Every `resolved` status starts a new report clock, also when it follows another `resolved` (Resolved, then Closed). Take them in time order. The first one settled before the next status event decides for good: the report was delivered by its due instant, or the due instant had passed and a late or missing report was already on record. If none was settled, the last resolution decides, and an open ticket has no RCA outcome. So a failure that could be claimed stays in its month and cannot be claimed again.
13. **RCA with an incomplete history.** A lost reopening could have moved the due date, so a failure is `UNKNOWN`. A report delivered in time is still met.
14. **Reopened after the month ended.** If a ticket was resolved within its limit in the review month and reopened only after that month, its outcome belongs elsewhere, but the decisive failure is looked for with N + the number of such tickets. If there is a decisive failure only without them, the result is `UNVERIFIED`, reason `REOPENED_LATER`. Reopening a met ticket can therefore never create a claim for a finished month.
15. **A day that closes at 24:00.** What falls due at that close is judged (month, version, suspension) by the day that closed. `outcomeAt` still shows the instant.
16. **Clock changes.** Business time is every instant whose local time is inside business hours. A skipped hour counts nothing and a repeated hour counts twice.
17. **A limit used up exactly at closing time.** The due instant is that closing time, as stated under Clocks, so finishing the same evening is late although no counted time passed. The ticket's reason says so.
18. **Nothing to earn.** A missed target with a 0% credit or a zero fee is `CREDIT_DUE` with 0 and reason `NO_AMOUNT`. With the cap used up the reason is `CAP_REACHED`.
19. **Refused input.** Besides the above: a rule or suspension whose clause has no visible letter or digit, a ticket without an `events` list or a true or false `historyComplete`, a control character in a ticket key or clause, an invoice without a currency.
20. **Claims.** A claim moves only if its total is a positive whole number equal to the sum of its lines, and every line has a clause, a version and a failed ticket. What was approved is hashed (`approvedSha256`) and may not change later. The letter's performance counts only the failures it names; suspended failures and missing records are stated beside it.
21. **Missing evidence can never raise a claim.** A ticket created before the month ended may belong to the month although it is not counted there, if its history is incomplete, its priority is not recorded, or (RCA only) it was resolved as a P1 and no report is on record. The decisive failure is looked for with N plus all such tickets, as if they had been met. If a credit exists only without them, the result is `UNVERIFIED`, reason `EVIDENCE_MISSING`. If any evidence is missing and an earlier version in force that month would have given a smaller credit, the result is also `UNVERIFIED`. If any evidence is missing, the cap is the smallest across all versions in force in the month. Each finding lists the keys in `hiddenTickets`.

## Known limits

- An invoice credit that is later reversed on the invoice counts as two credits, because a credit's size is its absolute value. This can only claim too little.
- Clarification 21 is strict on purpose. A real credit is held back as `UNVERIFIED` until the missing records are found.
