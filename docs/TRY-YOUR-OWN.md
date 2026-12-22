# Try it with your own contract

This uses no sample data. You write a contract in Confluence, make two tickets by hand in Jira, and Recourse measures them. Allow about ten minutes once the project and page exist. The example limits are very short, 3 and 6 minutes, so a missed target does not take days.

The example files are in `examples/`. `test/app/examples.test.js` runs these steps with those files against stand-ins for Jira, Confluence and Forge storage. The steps have not been timed on a live site, and Atlassian's own menu names can differ a little.

## What you need

- Recourse installed in both Jira and Confluence on one site. See `docs/DEPLOY.md`.
- To be an administrator of the Jira project. Whoever creates a project normally is.
- A date in January 2027. For any other month, change two things first: the Version date in the contract table to the first day of the current month, and the month in both rows of `examples/invoice.csv`.

The example contract uses UTC. The month starts and ends at midnight UTC, not at your local midnight. A limit that runs out at or after 00:00 UTC on 1 February counts in February.

## 1. Make a new project

1. Newer Jira sites call a project a "space". It is the same thing, and this guide says project. In the Jira sidebar, choose the plus sign beside Projects or Spaces, then create one. Pick the Kanban software template. If Jira asks for a type, pick company-managed.
2. Open the Create form once and check that it has a **Priority** field with **Highest** in it. If not, add Priority to the work type in the project's settings, or use another template.

Do not load the sample data in this project. Recourse keeps sample and real contracts apart: once you confirm a real contract, the sample cannot be loaded there.

Do not use a service project for this first try. Its new requests may start in a status that Jira files under In progress, and the ticket then counts as answered the moment it is created. Only "Waiting for support" is known to mean not answered yet.

## 2. Put the contract in Confluence

1. Create a page. Give it a title you can search for, such as "Example support contract".
2. Copy the table below and paste it into the page. If your view does not copy it as a table, download `examples/contract-table.html`, open the downloaded file in a browser and copy the table from there. GitHub itself shows only the source of that file.
3. Publish the page.

| Section | Item | Value | Target | Credit | Clause |
|---|---|---|---|---|---|
| Version | Example terms | 2027-01-01 | | | |
| Setting | Time zone | UTC | | | |
| Setting | Currency | USD | | | |
| Setting | Business days | Mon-Fri | | | |
| Setting | Business hours | 09:00-17:00 | | | |
| Setting | Monthly fee | 10000.00 | | | |
| Setting | Monthly cap | 12% | | | |
| Setting | Pause for customer | No | | | |
| Rule | P1 response | 3 minutes 24x7 | 90% | 5% | 4.1 |
| Rule | P1 resolution | 6 minutes 24x7 | 90% | 10% | 5.1 |

`examples/contract-table.csv` has the same rows for a spreadsheet. Spreadsheets often rewrite dates. If the date does not arrive in Confluence as `2027-01-01`, Recourse refuses the row and names it.

Change any value you like. The review follows your terms, and the figures below will then differ. Keep the header and the first two columns as they are. The full format is described at the top of `src/engine/contract.js`.

## 3. Confirm it in Setup

1. In the Jira project, open Apps > Recourse and allow access if asked. Then open **Setup**.
2. Under **Contract terms**, type the page title and press **Search**. A page published a moment ago can take a minute to be found. An empty search lists the latest pages.
3. Press **Read terms** next to your page. Compare what Recourse read with the page.
4. Tick **I have checked these terms against the signed contract** and press **Confirm terms**.

To see how mistakes are handled, change one `90%` to `ninety` on the page, publish it, and press **Review the terms** in Setup (**Read terms** if you have not confirmed yet). Recourse names the row and offers no way to confirm. Terms you confirmed before stay in use. Put the page back afterwards, publish it and confirm it again, because its version has changed.

## 4. Make two tickets

| Minute | What to do |
|---|---|
| 0 | Create ticket A, "Checkout is down", priority **Highest**. Leave it in its first status and do not touch it |
| 1 | Create ticket B, "Login page is slow", priority **Highest** |
| Within 3 minutes of creating B | Move B to **In Progress** |
| Within 6 minutes of creating B | Move B to **Done** |
| 7 | Ticket A has now missed both limits. Ticket B has met both |

### What the app looks at

- **Priority.** `Highest`, `Critical`, `Blocker` or a name starting with `P1` is P1. `High`, `Major` or `P2` is P2. The example has no P2 rules, so a High ticket is not measured. `Medium`, `Low`, `Lowest`, `Minor` and `Trivial` are never measured. A ticket with no priority, or with any other priority name, is shown as evidence missing, and its target can become unverified. If you raise a ticket to Highest later, its P1 clock starts at that change.
- **A reply** is the first move to a status outside Jira's **To do** category. In the usual workflow that is In Progress. A move straight to Done counts as the reply and the resolution at once. Moving from Backlog to Selected for Development normally stays inside To do, so it does not count. Comments, assigning someone and editing the text do not count either.
- **A resolution** is a status in the **Done** category, with no later move back. The Resolution field is not used. If you reopen a ticket, its clock carries on.
- **The start** is when the ticket was created. Jira records these times, so they cannot be backdated.
- **Finishing late does not undo a miss.** You can move A to Done after minute 7 and it still counts as missed.

## 5. Read the review

Open **Monthly review** and reload the page. It opens on January 2027 and says **This month is still running**. If a ticket is missing, wait a minute and reload, because Jira's search can lag. The page writes US dollars as US$, so 500.00 USD below is US$500.00 there.

| Finding | Actual | Before the invoice |
|---|---|---|
| P1 response time, clause 4.1 | 50% against 90% | Unverified, 500.00 USD |
| P1 resolution time, clause 5.1 | 50% against 90% | Unverified, 700.00 USD |

The potential credits are still 0.00, because without an invoice nobody knows what the supplier has already credited. The second amount would be 10% of the fee, 1,000.00, but the 12% cap leaves only 700.00.

If you look between minute 3 and minute 6, the response target is already missed while the resolution of ticket A is still running and is not counted.

Open a finding to see the clause, both tickets with their times, and the calculation. To see the clocks on one ticket, open it and choose Apps > **Recourse contract limits**. You need permission to edit the ticket to add that panel.

## 6. Import the invoice

Download `examples/invoice.csv` to your computer. In **Setup**, under **Supplier invoices**, choose the file and press **Import invoice**. It has the monthly fee and one credit of 200.00 for clause 4.1. Then go back to the review:

| | Amount |
|---|---|
| P1 response time | Partly credited, 300.00 USD left of 500.00 |
| P1 resolution time | Potential credit, 700.00 USD, monthly cap reached |
| Potential credits | 1,000.00 USD |
| Already credited | 200.00 USD |

Change the credit in the file and import it again. An invoice with the same id is replaced, not added.

## What you can do while the month is running

| Works now | Does not work until the month ends |
|---|---|
| Confirm the contract and import invoices | Draft a claim |
| Read the review and each finding | Approve a claim, or mark it as sent |
| Ask the Recourse agent, or use the four read-only tools | |

**A claim cannot be drafted for a running month.** There is no button for it, and the agent's draft action refuses with `MONTH_IN_PROGRESS`. More tickets could still change the result, so this is on purpose. You can still try drafting in three ways:

1. **Come back after the month.** From 1 February 2027, 00:00 UTC, the same January review shows **Prepare draft claim**. With these two tickets the draft is for 1,000.00 USD. Leave the tickets as they are until then.
2. **Use a project that already has history.** This is real data and works today. You need a project you administer, not one with the sample in it, with P1 tickets from a finished month. Use a copy of the contract page with the Version date set to the first day of that month and with limits that suit those tickets. Import an invoice for that month in the contract's currency. If a target was missed and an amount is still outstanding, the draft button is there. Recourse only reads the tickets.
3. **Load the sample in a second project.** Press **Load sample data** in Setup. Its January 2026 is a finished month, so you can draft, approve and close a claim. These are made-up tickets with a fixed timeline, so this shows the claim steps and not your own data.

A draft made this way is a test. Recourse never contacts a supplier.

## If the result is not what you expected

| What you see | Likely reason |
|---|---|
| No months to review yet | The contract starts later than today in UTC. Check the Version date |
| Met, with "None measured" | No ticket was P1, or no limit has run out yet. Check the priority |
| Ticket A counts as met | It left the To do category within 3 minutes, or it was created in another status |
| Evidence missing | It has no priority, its priority name is not one the app knows, or part of its history could not be read |
| Another month opens first | The contract covers a finished month too. Choose the month at the top |
| No contract table was found | The first row of the table must read Section, Item, Value, Target, Credit, Clause |
