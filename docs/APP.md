# App design

The engine (`src/engine`) decides every amount. This layer reads Jira and Confluence, stores decisions, and checks who may do what. It never does arithmetic on money.

## Who may do what
- Every Jira and Confluence call is made as the signed-in user (`asUser()`), so nobody sees a ticket or page they could not open themselves. No `asApp()`.
- Every resolver and action first checks the user's own project permission through `/rest/api/3/mypermissions`: `BROWSE_PROJECTS` to view, `ADMINISTER_PROJECTS` to confirm a contract, import an invoice, load sample data, or approve and move a claim. The project comes from the Forge context in resolvers, never from the browser payload. In actions, a project key given as input is only a request: it is checked the same way.
- Approval lives in `src/claims/approve.js`, imported by the resolver only. No action or MCP tool can reach it, and a test proves that by walking the imports. Approval is refused during admin impersonation (`actorAccountId` present) and without a user account.
- Storage has no permissions of its own, so every read of a claim or snapshot goes through the same check, and ticket details in a stored snapshot are hidden when the viewer cannot see that ticket (checked by fetching the tickets as the user).

## Reading tickets
- Jira priority names map to P1..P4: names that start P1..P4 as they are, else Highest/Critical/Blocker P1, High/Major P2, Medium P3, Low/Lowest/Minor/Trivial P4; anything else null, which makes the ticket unverified, not failed.
- Status names map through `/rest/api/3/status` categories: new, indeterminate (in_progress), done (resolved). A status whose name says it is waiting on the customer, client or reporter is `waiting_customer`.
- Initial priority and status are the `from` values of the first changelog entry for that field, else the current values.
- Root cause report: adding the label `rca-delivered` is `rca_delivered` at that time; `rca-not-delivered` likewise.
- Which tickets: created before the end of the month and (updated since the month began, or unresolved, or status changed or created within 60 days before the month). All pages are read. More than 1,000 tickets, or a time budget of 20 seconds passed, stops with a clear error, never a partial review.
- If a ticket's full changelog cannot be read, `historyComplete` is false.

## Sample data
Jira does not let an app backdate a ticket. Sample tickets carry their timeline in the issue property `recourse.sample`. It is used only when the issue id is in the list this app stored when it created the samples. With the sample contract active only sample tickets are reviewed; with a real contract they are left out. Everything is labelled as sample data.

## Contract
Read from the Confluence page as `atlas_doc_format`, rows taken from every table whose header matches, parsed by the engine. The person confirms exactly what the server read: the server reads the page again and compares version and SHA-256 (of the page body, without the table ids Confluence makes up on each read) before saving. The sample contract is confirmed by the administrator who loads the sample. If the page has changed since, the review says so and keeps using the confirmed terms.

## Storage keys (`@forge/kvs`)
- `config:{projectId}`: confirmed contract and sample state.
- `invoice:{projectId}:{month}`: the invoices imported for that month.
- `claim:{projectId}:{claimId}`: a draft, never changed. The claim id comes from the evidence hash, so the same evidence gives the same draft.
- `current:{projectId}:{slot}`: the latest draft of a month. A slot is a month, kept apart for sample and real contracts.
- `move:{projectId}:{slot}:{step}`: Approved, Sent or Closed (recovered or disputed), written once (`FAIL_IF_EXISTS`), so two people cannot make the same step and a month has at most one approved claim.
- `snapshot:{claimId}:{part}`: frozen evidence, written once, split so no value passes 200 KB.
- `lock:{projectId}`: held while sample data loads, taken over if a run was cut off.

## Claims
Approving recomputes the review from live data. If it no longer matches the draft, it refuses and asks for a new draft. Otherwise it freezes contract terms with page version, tickets, invoice, review and claim text with a SHA-256.

## Agent and MCP
Actions: `get-review-summary`, `list-findings`, `explain-finding`, `list-missing-evidence` (GET), `draft-claim` (CREATE, draft only). `rovo:mcp` exposes the four GET actions only. Actions return amounts already formatted, with clause, tickets and contract version, plus a link to the page where a person approves. Error results say what to do next.
