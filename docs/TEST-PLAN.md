# Test plan (written before any run)

**Question.** Given a month of supplier tickets, a contract with amendments and an invoice, does the engine claim exactly what is owed?

**Data.** A seeded generator builds each month from a chosen answer: it first decides how many tickets are met, failed, suspended or unknown under each rule, then builds ticket timelines that produce them. The expected money comes from that choice, by arithmetic written separately from the engine. The generator does not import the engine.

**Size.** At least 1,000 months, fixed seeds, plus one full year of a single supplier replayed month by month.

**Conditions covered.** Business hours, holidays, several time zones with clock changes, customer waits, reopened tickets, changed priority, tickets crossing month end, mid-month amendments, suspended credits, missing histories, missing invoices, full, partial, excess and unlabelled credits, cap reached.

**Control.** A simple checker of the kind a spreadsheet would hold: latest contract version only, no pauses, no suspension, ignores credits already on the invoice, treats missing evidence as a failure.

**Measures, for both.**
1. Wrong claims: months where the claim is higher than the answer key
2. Missed credits: months where the claim is lower than the answer key
3. Total dollar error: sum of absolute differences
4. Wrong result labels, per rule

**Pass mark for the engine.** Zero on all four. Any failure is reported in the results with its seed, fixed or not.

**Record.** Every run is saved with its seed range, commit, time and results, including failed runs.

## Added after the first runs

- A second, stronger control. It is the same checker, but it subtracts the credits printed on the invoice, claims nothing without an invoice, and leaves out tickets with missing records. The first control lacks these on purpose, so its error alone overstates how hard the task is. Quote both.
- The decisive ticket is now compared as well.
