# Recourse

Recourse is an app for Jira and Confluence that compares an IT supplier's contract with your tickets and invoices, shows the potential service credits for each month, and drafts a claim for a person to approve.

It is built on Atlassian Forge and entered in Codegeist 2026, Apps for Business Teams.

![The January 2026 review: £3,200.00 in potential credits, with each ticket against its contract limit](docs/images/review.png)

*Sample data about made-up companies.*

- **Install it:** [Install Recourse in Jira and Confluence](https://developer.atlassian.com/console/install/97debad4-c6e7-4fd2-bcf5-ee0e92dbf7b9?signature=AYABeJYtxUhmW7IMYCCgkKtDZ9MAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBZHXEfrBrpCO0NeWISFaoYAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJBj%2BeYzGroVNfMA8AIBEIA7piuLlhVLGz70poJJii9skgCZES9EZ%2FQUrvSy2socfURtylcOp%2F%2BJTzaRc8%2BRrzfMV%2FknwatBfMwyKpwAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEKVtGgUCEc9VMNSyEaXrRBAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMhCA4dkPF%2F34tM7R%2BAgEQgDuAq13afMvPDNHvD8GRy3lzKso%2FSZaAURVXo9IayHNzr%2FZrrHUVW4%2BT%2BaYGgrhsLiUosvtgeYeN7E2LPAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAZGXDPB56mrvgLivUuIAQqMAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyy7kA8AX52F0U9WyECARCAOwgjMyRM3VVYP3biT47L5i3yr146LdoW6%2BADOuLV7Z8yaqh0BdzVoM44kFWdJuswxp%2Bj%2BiZOBwealBHXAgAAAAAMAAAQAAAAAAAAAAAAAAAAABf2HSxIGKFK8axyfZDrbmT%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKDGbA8PpSy%2FbDoKiNI29YlbGAB7gycZrIrTCHmCPi5kW9Y6EjLtVJOPNPhc0Y1DxjuhaQ62RtEeSNcydGKC04pYQM%3D&product=jira&product=confluence)
- **Watch the video:** [Recourse in three minutes](https://youtu.be/pH-c60VQUvQ)
- **Step by step for judges:** [docs/JUDGES.md](docs/JUDGES.md)

## Main result

These are made-up months, and we wrote the two comparison calculators ourselves. We generated 5,000 months of supplier tickets, contracts and invoices, each with an answer key. Recourse and the two calculators then worked out the claim for every month.

| 5,000 months, 95,384 tickets | Recourse | Simple calculator | Careful calculator |
|---|---:|---:|---:|
| Months where it claimed too much | **0** | 4,451 | 2,618 |
| Months where it claimed too little | **0** | 36 | 63 |
| Wrong results, out of 24,938 | **0** | 16,265 | 13,095 |

Source: [bench/results/final-strict.json](bench/results/final-strict.json), seeds 900001 to 905000. The file calls the three columns `engine`, `control` and `strongerControl`.

- The **simple calculator** is our idea of a basic spreadsheet. It uses only the latest contract version, does not pause for time spent waiting on the customer, ignores periods when credits are suspended, ignores credits already on the invoice and treats missing records as failures.
- The **careful calculator** is the fairer comparison. It subtracts the credits on the invoice, claims nothing when there is no invoice and leaves out tickets with missing records. It keeps the other three shortcuts.
- We wrote both. Neither is a product on sale.

**How to read this honestly**

- The months are made up and packed with hard cases on purpose. This is not a real-world error rate, for Recourse or for spreadsheets.
- The very first run **failed 277 of 1,012 months**. The claim totals and results matched, but other figures in the working did not. That run is kept in [bench/results/first-run.json](bench/results/first-run.json).
- The answer key was corrected in places, in some cases with the engine's answer already known. The disagreements, and which side was changed, are in [docs/RECONCILIATION.md](docs/RECONCILIATION.md).
- Zero differences means the calculation and the answer key agree on these months. A mistake that both share would not show. Reviewers found some of those by hand, and they were fixed.
- The benchmark tests the calculation only. It does not test reading Jira, the contract table or the invoice file, or the wording of the claim.

### Tested on real IT tickets

The benchmark above uses made-up months, so the same calculation was also run on real ones: the [UCI incident event log](https://archive.ics.uci.edu/dataset/498/incident+management+process+enriched+event+log), with 24,918 anonymised incidents and 141,712 updates from an IT company's ServiceNow system.

| Check on the real tickets | Result |
|---|---|
| Ticket results for March to May 2016, compared with a second calculation written separately in Python | **1,351 compared, 0 differences** |
| Monthly results compared | **12 compared, 0 differences** |
| Real tickets with updates missing from their log | 9,255 of 24,918 |
| Amount claimed when those tickets are treated as incomplete | **0. Every target became "unverified"** |
| Evidence removed at random from the real tickets, 600 monthly reviews | The claim never went up |

**What this does not show.** Only the tickets are real. The dataset has no contract or invoice, so the made-up sample terms were applied, and the amounts say nothing about the company behind the data. The file was read directly, not through Jira. On its first run the Python check differed on 14 tickets. It had counted tickets that changed priority twice, against the written rule, so the check was corrected and the engine was not changed.

The results are in [bench/results/real-tickets.json](bench/results/real-tickets.json). To repeat them, download the dataset and run:

```
node bench/real/run.js incident_event_log.csv out.json
python3 bench/real/check.py incident_event_log.csv out.json
```

Data: Amaral, Fantinato and Peres, "Incident management process enriched event log", UCI Machine Learning Repository, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Priorities 1 and 2 were read as P1 and P2, and "Awaiting User Info" as waiting on the customer.

## For judges, start here

| What to look at | Where | How to check it |
|---|---|---|
| The app working | [docs/JUDGES.md](docs/JUDGES.md) | Install it, load the sample and compare January 2026 with the figures there |
| The main result | [bench/results/final-strict.json](bench/results/final-strict.json) | `npm run bench -- --months 5000 --seed 900001` works out the same figures again, in about half a minute |
| What went wrong on the way | [docs/RECONCILIATION.md](docs/RECONCILIATION.md) and `bench/results/first-run.json` | Read the table of disagreements |
| The agent (Best Agents) | `rovo:agent` in [manifest.yml](manifest.yml), [src/actions.js](src/actions.js) | Ask Recourse Investigator for the latest month, then ask it to approve the claim. It should refuse |
| The MCP tools (Best app with Atlassian MCP) | `rovo:mcp` in [manifest.yml](manifest.yml), [skills/recourse/SKILL.md](skills/recourse/SKILL.md) | Four tools, all read only. Steps to connect are in docs/JUDGES.md |
| Only a person can approve | [src/claims/approve.js](src/claims/approve.js) | `npm run test:app` includes a test that no action can reach this code |
| Every permission and its reason | [docs/SCOPES.md](docs/SCOPES.md) | Compare it with `permissions` in manifest.yml |
| Your own contract, not the sample | [docs/TRY-YOUR-OWN.md](docs/TRY-YOUR-OWN.md) | Two tickets, one Confluence table and an example invoice |
| What it cannot do | [Known limits](#known-limits) | Listed in full below |

## The problem

You pay a company to look after your IT. The contract says that if your shop's order system goes down, they must answer within 15 minutes. One night they take 41. Your contract gives you money off that month's bill, called a **service credit**. Did anyone claim it?

Often nobody checks. The promise is in a contract, the delay is in a ticket, and the bill is with finance. Someone has to bring the three together every month and allow for working hours, holidays, time spent waiting on the customer, contract changes and a monthly cap. Claiming too much is a problem too, because it damages trust with the supplier.

### This happens in real life

Government auditors have found versions of this problem again and again:

- **Virginia, 2019.** The state's IT agency had not penalised suppliers for missed targets, although its contracts let it collect penalties automatically. Suppliers missed 46 of the 116 targets they reported on, and sent no data for 141 of 257. Then the state began enforcing the contracts. Between August 2019 and June 2020 it charged **$5.5 million** in penalties. ([2019 report](https://rga.lis.virginia.gov/Published/2020/RD152), [2020 update](https://jlarc.virginia.gov/pdfs/reports/Rpt539-1.pdf))
- **New York, 2019.** One year into a service desk contract, a change removed the service credits. The state lost its chance to pay less when certain targets were missed. ([Audit 2018-S-38](https://www.osc.ny.gov/state-agencies/audits/2019/09/16/oversight-information-technology-consultants-and-contract-staffing))
- **Texas, 2019.** On a $371.6 million IT contract, the transport department relied on the supplier's own data to support payments and performance results. ([Report 19-024](https://sao.texas.gov/SAOReports/ReportNumber?id=19-024))
- **FDIC, a US government agency, 2026.** On a $300 million agreement, auditors found that invoice charges and service level credits were not always checked. They estimated **$2,000,375** in potential credits, subject to review and approval, so it is not a settled sum. ([Report AUD-26-02](https://www.fdicoig.gov/reports-publications/audits-and-evaluations/oversight-infrastructure-support-services-contract))

None of these organisations has any connection with Recourse, and we are not saying it would have recovered this money. They show that the problem is real, even for large organisations with auditors.

### What Recourse does about it

| What goes wrong | What Recourse does |
|---|---|
| Nobody compares the contract, tickets and bill | Checks all three together, month by month, inside Jira and Confluence |
| The supplier marks its own work | Works from the ticket history in your own Jira |
| The contract changes and people lose track | Uses the contract version that was in force at the time |
| Records are missing | Marks the result "unverified", says what is missing and claims nothing for it |
| The supplier already gave part of the credit | Takes it off, so nothing is claimed twice |
| The delay was the customer's own | Pauses the clock while a ticket waits on the customer, if the contract allows it |

### Who it helps

- **The service manager**, who knows the supplier was late but has no time to prove it.
- **The finance team**, who pay the invoice without seeing the tickets.
- **The supplier**, who gets a fair claim with evidence it can check, not a guess.

**Why not use SLA tracking?** SLA tracking tells you that a target was missed. Recourse goes on to the money: it applies the contract version in force, the credit percentage, the monthly cap and any suspension, takes off what the invoice already credited, and drafts the claim. 
### One month, from start to finish

The sample uses two made-up companies: Larkmere Foods, and its IT supplier, Tidewell IT.

In January the stock system fails overnight. The supplier must answer in 15 minutes and takes 41. That puts the month below its target, so the contract gives 5% of the monthly fee: £2,100.00. Another fault takes too long to fix. That is worth £2,100.00 too, but the invoice already gives £1,000.00 back, so only £1,100.00 is left.

Recourse shows **£3,200.00 in potential credits**, with the ticket and the clause behind each amount. Another £420.00 is unverified, because one report has no record of being delivered, and it is left out of the claim.

## How it works

![One result: the ticket that missed its limit, the clause, and the sum](docs/images/finding.png)

1. **Contract.** An administrator writes the terms in a table on a Confluence page. Recourse reads the table, and the administrator checks and confirms it. Only confirmed terms are used. If the page changes later, Recourse says so.
2. **Tickets.** Recourse reads the Jira tickets and their history: when each was opened, answered, paused and resolved, and at what priority.
3. **Invoice.** The administrator imports the supplier's invoice as a CSV file, so credits already given are taken off.
4. **Review.** For each month, Recourse shows every target with its clause, the actual performance, the tickets behind it and the calculation.
5. **Claim.** Once the month has ended, someone prepares a draft claim. A project administrator reads it and approves it. Recourse then keeps the evidence with a SHA-256 fingerprint. Recourse never contacts the supplier: a person sends the claim and marks it as sent.

**What is live in the sample.** Jira does not let an app backdate tickets, so the times of the sample tickets come from the app, and moving a sample ticket changes nothing. The sample's contract, credits and claim are still worked out by the same code that is used for real tickets. To see real Jira history measured, follow [docs/TRY-YOUR-OWN.md](docs/TRY-YOUR-OWN.md).

It checks up to five targets: response and resolution for P1 and P2 tickets, and the root cause report for P1 tickets.

### Rules it follows

- **Code calculates every amount.** The agent is told to explain only what the code returns, and never to add, estimate or round.
- **The monthly cap is applied.** Credits for a month never go over the limit in the contract.
- **Unverified is not a breach.** If missing records could change a result, or a missed target has no invoice to check against, it is "Unverified" and nothing is claimed for it. Missing ticket records can never raise a claim.
- **A person approves.** Neither the agent nor an MCP tool can approve, send or close a claim.
- **Whole cents only.** Money is held as whole cents and credits are rounded down, so rounding never adds to a claim.
- **They are potential credits.** The customer and the supplier decide what is owed.

The full rules are in [docs/SPEC.md](docs/SPEC.md).

## How it uses Forge

| Part | Forge module | What it does |
|---|---|---|
| Recourse page | `jira:projectPage` | Monthly review, claims and setup, inside a Jira project |
| Recourse contract limits | `jira:issuePanel` | The contract limits and time used for one ticket. It shows no amounts |
| Recourse Investigator | `rovo:agent` | Answers questions about a month and prepares a draft when asked |
| Recourse tools | `rovo:mcp` | Lets MCP clients outside Jira read the same reviews |
| Actions | `action` | The five functions behind the agent and the tools |

| Action | Agent | MCP | Changes anything? |
|---|---|---|---|
| `get-review-summary` | Yes | Yes | No |
| `list-findings` | Yes | Yes | No |
| `explain-finding` | Yes | Yes | No |
| `list-missing-evidence` | Yes | Yes | No |
| `draft-claim` | Yes | No | Prepares a draft only |

The MCP tools are off until a site or organisation administrator turns them on. [skills/recourse/SKILL.md](skills/recourse/SKILL.md) tells an MCP client how to use them. Confirmed terms, invoices and claims are kept in Forge storage.

### Permissions, and why

Every call to Jira and Confluence is made as the signed-in person, so Recourse can read only the tickets and pages that person can open. The confirmed terms and amounts are shown to people who can open the contract page, and to administrators of the Jira project. The sample is shown to everyone in the project.

The app sends nothing outside Atlassian and asks for no admin or delete scope. If an administrator turns on the MCP tools, a client that someone connects receives the answers it asks for. The [privacy policy](docs/PRIVACY.md) says what is kept.

| Scope | Why |
|---|---|
| `read:jira-work` | Read tickets, their history and the person's project permissions |
| `write:jira-work` | Create the sample tickets. Nothing else writes to Jira |
| `read:jira-user` | Record the name of the person who confirms, imports, drafts or approves |
| `read:page:confluence` | Read the contract page and check whether it has changed |
| `search:confluence` | Find the contract page by title |
| `read:space:confluence` | Choose a space for the sample contract page |
| `write:page:confluence` | Create the sample contract page. Nothing else writes to Confluence |
| `storage:app` | Keep confirmed terms, invoices, claims and evidence |

## Set it up and try it

### Install it

1. Open the [installation link](https://developer.atlassian.com/console/install/97debad4-c6e7-4fd2-bcf5-ee0e92dbf7b9?signature=AYABeJYtxUhmW7IMYCCgkKtDZ9MAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBZHXEfrBrpCO0NeWISFaoYAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJBj%2BeYzGroVNfMA8AIBEIA7piuLlhVLGz70poJJii9skgCZES9EZ%2FQUrvSy2socfURtylcOp%2F%2BJTzaRc8%2BRrzfMV%2FknwatBfMwyKpwAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEKVtGgUCEc9VMNSyEaXrRBAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMhCA4dkPF%2F34tM7R%2BAgEQgDuAq13afMvPDNHvD8GRy3lzKso%2FSZaAURVXo9IayHNzr%2FZrrHUVW4%2BT%2BaYGgrhsLiUosvtgeYeN7E2LPAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAZGXDPB56mrvgLivUuIAQqMAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyy7kA8AX52F0U9WyECARCAOwgjMyRM3VVYP3biT47L5i3yr146LdoW6%2BADOuLV7Z8yaqh0BdzVoM44kFWdJuswxp%2Bj%2BiZOBwealBHXAgAAAAAMAAAQAAAAAAAAAAAAAAAAABf2HSxIGKFK8axyfZDrbmT%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKDGbA8PpSy%2FbDoKiNI29YlbGAB7gycZrIrTCHmCPi5kW9Y6EjLtVJOPNPhc0Y1DxjuhaQ62RtEeSNcydGKC04pYQM%3D&product=jira&product=confluence) and install Recourse in **both Jira and Confluence** on the same site: pick the site, tick **Confluence**, then press **Install**.
2. On a brand-new site, create one Confluence space with any name. The sample contract page needs somewhere to go.
3. Open Recourse in a Jira project that you administer and allow access when asked.
4. In **Setup**, press **Load sample data**. It adds 45 tickets, a contract page and invoices for a made-up company and its made-up supplier.

[docs/JUDGES.md](docs/JUDGES.md) has the full steps and the figures to expect. To use your own terms, follow [docs/TRY-YOUR-OWN.md](docs/TRY-YOUR-OWN.md) in a different project, because sample and real data are never mixed.

### Run the code

You need Git and Node.js 24, the version Forge runs. No Atlassian account is needed for the tests and the benchmark.

```sh
git clone https://github.com/Mhiah/Recourse.git
cd Recourse
npm ci
npm test
```

### Deploy your own copy

You need the Forge CLI and an Atlassian site. Your copy needs its own app id, which `forge register` writes into `manifest.yml`. If you use the MCP tools, the endpoint in the skill file must then have that id too.

```sh
forge register
npm run deploy
forge install -p jira
forge install -p confluence
```

Use `npm run deploy`, not `forge deploy` by itself, because the page must be built first. More detail is in [docs/DEPLOY.md](docs/DEPLOY.md).

## Tests and checks

| Command | What it checks |
|---|---|
| `npm test` | All the tests below |
| `npm run test:engine` | The calculation: calendars, clocks, contract and invoice reading, and claims |
| `npm run test:spec` | Tests written from the specification, including every mix of due and not due across five targets |
| `npm run test:fuzz` | Random months: a claim stays within the cap, missing ticket records never raise it, money is whole cents, and every amount has a clause, a contract version and a ticket |
| `npm run test:app` | Permissions, setup, claims, the actions and the example files, against stand-ins for Jira, Confluence and Forge storage |
| `npm run bench -- --months 1000` | The benchmark. It stops with an error if any month differs from the answer key |
| `npm run bench -- --months 0 --year` | One made-up supplier over 12 months |
| `node bench/selfcheck.js` | The benchmark's own generator, without the engine |
| `npm run build` | Builds the page for Forge |

Each benchmark run writes its result to `bench/results/`. To try other random cases, set `FUZZ_SEED` or `FUZZ_RUNS` before the fuzz tests.

[.github/workflows/ci.yml](.github/workflows/ci.yml) runs the tests, a 1,000-month benchmark, the build, a manifest check, an npm audit and a Semgrep security scan on each push and pull request to `main`. The audit allows one known advisory in a package that `@forge/bridge` brings in. The reason is written in that file.

## Known limits

**What has been tried**

- All data so far is made up. Recourse has not been used with a real supplier's contract or invoice.
- On live Atlassian sites we have tried installing from the link on a new site, the sample load, the January figures, a draft claim, approving a claim, the agent and its refusal to approve, the ticket panel, and the MCP tools from an outside client. Nothing else has been tried on a live site, such as marking a claim as sent or measuring real tickets against a real contract.

**Evidence and results**

- **Hidden tickets.** Jira does not say when tickets are hidden from a person. On a real contract, an approver who cannot see some tickets is only warned that hidden tickets can change the result, so the claim could be too high. Approval is refused only when Recourse can tell: a ticket already in the draft is hidden, or an earlier, lower draft names a hidden ticket. The approver should be someone who can see every ticket in the project.
- **A limit used up exactly at closing time counts as missed**, even if the work was finished that evening and no counted time had passed. The ticket's reason says so, and a supplier may dispute it.
- **Reversed credits count as two credits.** If a credit on the invoice is later reversed, both lines are counted. This can only make the claim too small.
- **Missing records hold back real credits.** A real credit can stay "Unverified" until the records are found. This is on purpose.
- After a mid-month change to a stricter target, a result can say evidence is missing when no ticket is incomplete. Nothing is claimed for it.
- If the file for a month leaves out some of the supplier's credits, Recourse cannot know, and the claim can be too high. The review page warns when the month has no fee line, but not in every case.

**Reading Jira**

- **Waiting statuses are recognised from English names only**, such as "Waiting for customer". "On hold", or a name in another language, counts as the supplier's time, which could make a claim too high. If the contract excludes waiting time, Recourse shows a notice when it recognised no waiting status, or when a status name such as "On hold" or "Pending" was counted as the supplier's time.
- Priorities are also recognised by name: P1 to P4, or English names such as Highest, Critical and High. A ticket with any other name counts as having evidence missing.
- A reply means the first move to a status outside Jira's "To do" category. A comment does not count. "Waiting for support" counts as not answered yet.
- Root cause reports are tracked with the labels `rca-delivered` and `rca-not-delivered`, which someone has to add.
- A month with more than 1,000 matching tickets, or one that takes over about 20 seconds to read, gives an error and no figures.

**Contract and invoices**

- Each Jira project has one contract. Only P1 and P2 targets are checked, and the root cause report only for P1. Other terms, such as uptime, are not covered.
- The contract has to be typed into a set table in Confluence. Recourse does not read a PDF or ordinary contract wording.
- Invoices must be CSV files with set columns, up to 400 KB, in the contract's currency.
- Up to 24 months can be reviewed.

**Claims**

- **An approved claim cannot be withdrawn**, and each month can have only one approved claim.
- The saved evidence cannot be viewed or exported yet. Only its fingerprint is shown.
- The claim text names the clauses and tickets. The times are on the result page, not in the text.
- The person who prepared a draft can also approve it, if they are a project administrator.
- A claim cannot be drafted until the month has ended.
- Recourse does not send the claim or collect the credit.

**Agent and MCP**

- The agent writes its answers in its own words. The figures come from the code, but check the page before relying on an answer.
- The Rovo description block in `manifest.yml` is commented out, because Forge CLI 16.2.0 rejects it.

## Project layout

| Path | What is there |
|---|---|
| `manifest.yml` | The Forge modules, agent, tools and scopes |
| `src/engine/` | The calculation. It has no Forge code and makes no network calls |
| `src/jira/`, `src/confluence/` | Reading tickets and pages, and creating the sample |
| `src/claims/` | Reviews from live data, drafts, evidence and approval |
| `src/sample/` | The made-up contract, tickets and invoices |
| `src/actions.js` | What the agent and MCP clients can call |
| `src/resolvers.js` | What the pages can call |
| `static/app/` | The screens |
| `test/` | Engine, specification, fuzz and app tests |
| `bench/` | The generator, answer key, both comparison calculators and every saved run |
| `examples/` | A contract table and invoice to try |
| `skills/recourse/` | Instructions for MCP clients |
| `scripts/` | The page build, and browser checks and screenshots for development |
| `docs/` | The specification, test plan, reconciliation, app design, scopes, deploying and guides |
| `.github/workflows/` | The automatic checks |
