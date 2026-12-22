# App design

The engine (`src/engine`) decides every amount. This layer reads Jira and Confluence, stores decisions, and checks who may do what. It never does arithmetic on money.

## Who may do what
- Every Jira and Confluence call is made as the signed-in user (`asUser()`), so nobody sees a ticket or page they could not open themselves. No `asApp()`.
- The confirmed terms, fees, invoices, reviews and claims are shown only to someone who can open the contract page in Confluence at that moment, and to administrators of the Jira project, who confirm the terms here. If Confluence does not answer, others see nothing. Two exceptions: the sample is made up, so everyone in the project sees it, and the issue panel shows time limits and clause numbers, never amounts, to anyone who can see the ticket.
- Every resolver and action first checks the user's own project permission through `/rest/api/3/mypermissions`: `BROWSE_PROJECTS` to view, `ADMINISTER_PROJECTS` to confirm a contract, import an invoice, load sample data, or approve and move a claim. The project comes from the Forge context in resolvers, never from the browser payload. In actions, a project key given as input is only a request: it is checked the same way.
- Approval lives in `src/claims/approve.js`, imported by the resolver only. No action or MCP tool can reach it, and a test proves that by walking the imports. Approving, confirming, importing, loading and drafting are refused during admin impersonation (`actorAccountId` present) and without a user account.
- Storage has no permissions of its own, so every read of a claim or snapshot goes through the same check, and ticket details in a stored snapshot are hidden when the viewer cannot see that ticket (checked by fetching the tickets as the user).

## Reading tickets
- Jira priority names map to P1..P4: names that start P1..P4 as they are, else Highest/Critical/Blocker P1, High/Major P2, Medium P3, Low/Lowest/Minor/Trivial P4; anything else null, which makes the ticket unverified, not failed.
- Status names map through `/rest/api/3/status` categories: new, indeterminate (in_progress), done (resolved). A status whose name says it is waiting on the customer, client or reporter is `waiting_customer`.
- Initial priority and status are the `from` values of the first changelog entry for that field, else the current values.
- Root cause report: adding the label `rca-delivered` is `rca_delivered` at that time; `rca-not-delivered` likewise.
- Which tickets: created before the end of the month and (updated since the month began, or unresolved, or status changed or created within 60 days before the month). All pages are read. More than 1,000 tickets, or a time budget of 20 seconds passed, stops with a clear error, never a partial review. The budget is shorter when Forge would stop the function sooner.
- If a ticket's full changelog cannot be read, `historyComplete` is false, and its root cause report labels are left out, so the report is unverified and never late or missing. A rate limit or a fault in Jira gives an error instead of a review.
- If the contract excludes customer waiting time and no ticket was in a status read that way, the review carries a notice that names the statuses counted as the supplier's time. The rule: the name has wait, await or pending, and later customer, client or reporter. "On hold", or a name in another language, counts as the supplier's time until it is renamed in Jira.

## Known limit: tickets hidden from the reader
Jira does not tell a user that tickets are hidden from them, for example by an issue security level. Hidden met tickets make performance look worse, so an administrator who cannot see them could draft and approve a claim that is too high. A count made as the app would not settle it, because security levels can hide tickets from the app too. What the app does:
- Every review, claim and agent answer from a real contract says that it counts only the tickets the person can see.
- Approval is refused if the approver cannot see every ticket behind the draft.
- Drafting and approving are refused if an earlier draft of the month came to less and names a ticket this person cannot see.
- With the sample, the full list of tickets is known, so any hidden or deleted one stops drafting and approving.
So the approver should be someone who can see every ticket of the project.

## Sample data
Jira does not let an app backdate a ticket. Sample tickets show their timeline in the issue property `recourse.sample`, but the app always takes the timeline from its own code, by the issue ids it stored when it created the samples. So editing the property changes nothing. If a load was cut off before its ids were saved, the tickets are found by the private run id in the property and their creator, before a real contract is saved and again on every read. With the sample contract active only sample tickets are reviewed; with a real contract they are left out. Everything is labelled as sample data.

## Contract
Read from the Confluence page as `atlas_doc_format`, rows taken from every table whose header matches, parsed by the engine. The person confirms exactly what the server read: the server reads the page again and compares version and SHA-256 (of the page body, without the table ids Confluence makes up on each read) before saving. The sample contract is confirmed by the administrator who loads the sample. If the page has changed since, the review says so and keeps using the confirmed terms.

## Storage keys (`@forge/kvs`)
- `config:{projectId}`: confirmed contract and sample state.
- `invoice:{projectId}:{month}`: the invoices imported for that month.
- `claim:{projectId}:{claimId}`: a draft, never changed. The claim id comes from the evidence hash, so the same evidence gives the same draft.
- `current:{projectId}:{slot}`: the latest draft of a month. A slot is a month, kept apart for sample and real contracts.
- `move:{projectId}:{slot}:{step}`: Approved, Sent or Closed (recovered or disputed), written once (`FAIL_IF_EXISTS`), so two people cannot make the same step and a month has at most one approved claim.
- `snapshot:{claimId}:{part}`: frozen evidence, written once, split so no value passes 200 KB.
- `lock:{projectId}`: held with a random token while a contract is confirmed, an invoice is imported or sample data loads, so none of them overwrites another. After 30 seconds one caller can take it over (`lock:{projectId}:taken:{token}`), since Forge stops a page call after 25.

## Claims
Approving recomputes the review from live data. If it no longer matches the draft, it refuses and asks for a new draft. It also checks that the approver can see every ticket behind the draft. Otherwise it freezes contract terms with page version, tickets, invoice, review and claim text with a SHA-256.

Marking a claim as sent works out the month again. If less is outstanding than the claim says, for example because a credit note arrived, it refuses with `FIGURES_CHANGED`. The person can repeat the call with `confirmed: true`, and that is kept in the claim's history. An approved claim cannot be withdrawn; that is a known limit.

## Agent and MCP
Actions: `get-review-summary`, `list-findings`, `explain-finding`, `list-missing-evidence` (GET), `draft-claim` (CREATE, draft only). `rovo:mcp` exposes the four GET actions only. Actions return amounts already formatted, with clause, tickets and contract version, plus a link to the page where a person approves. Error results say what to do next.
