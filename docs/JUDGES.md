# Guide for judges

Follow these steps to see Recourse work, from installing it to a claim. The sample companies, Larkmere Foods and Tidewell IT, are made up.

You need an Atlassian Cloud site with Jira and Confluence where you can install apps. The agent also needs Rovo on that site.

## What has been tried on a live site

| Tried on a live Atlassian site | Not tried on a live site |
|---|---|
| Installing from the link on a new site | Marking a claim as sent, recovered or disputed |
| Loading the sample data | Your own contract and invoice |
| The January 2026 figures | |
| Preparing a draft claim and approving it | |
| The agent, and its refusal to approve | |
| The ticket panel | |
| The MCP tools from an outside client, which had no tool to approve with | |

Automated tests cover the right-hand column with stand-ins for Atlassian.

Atlassian's menu names can differ a little between sites.

**Short route:** steps 1 to 8. Steps 9 to 12 are extra.

## 1. Install Recourse

1. Open the [installation link](https://developer.atlassian.com/console/install/97debad4-c6e7-4fd2-bcf5-ee0e92dbf7b9?signature=AYABeJYtxUhmW7IMYCCgkKtDZ9MAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBZHXEfrBrpCO0NeWISFaoYAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJBj%2BeYzGroVNfMA8AIBEIA7piuLlhVLGz70poJJii9skgCZES9EZ%2FQUrvSy2socfURtylcOp%2F%2BJTzaRc8%2BRrzfMV%2FknwatBfMwyKpwAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEKVtGgUCEc9VMNSyEaXrRBAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMhCA4dkPF%2F34tM7R%2BAgEQgDuAq13afMvPDNHvD8GRy3lzKso%2FSZaAURVXo9IayHNzr%2FZrrHUVW4%2BT%2BaYGgrhsLiUosvtgeYeN7E2LPAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAZGXDPB56mrvgLivUuIAQqMAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyy7kA8AX52F0U9WyECARCAOwgjMyRM3VVYP3biT47L5i3yr146LdoW6%2BADOuLV7Z8yaqh0BdzVoM44kFWdJuswxp%2Bj%2BiZOBwealBHXAgAAAAAMAAAQAAAAAAAAAAAAAAAAABf2HSxIGKFK8axyfZDrbmT%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKDGbA8PpSy%2FbDoKiNI29YlbGAB7gycZrIrTCHmCPi5kW9Y6EjLtVJOPNPhc0Y1DxjuhaQ62RtEeSNcydGKC04pYQM%3D&product=jira&product=confluence).
2. Press **Get app**, then **Choose a site**, and pick your site. Jira is already included.
3. Tick **Confluence** too, then scroll down and press **Install**. Both are needed, because the sample contract is a Confluence page.
4. Wait for **Installation successful**. It can take about a minute. The page then stays open and does not say where to go next.
5. **On a brand-new site**, make one Confluence space, because a new site can start with none and the sample contract page needs one. Open `https://YOUR-SITE.atlassian.net/wiki/spaces`, press **Create a space**, type any name and press **Create space**.

## 2. Make a project

1. In Jira, create a new project. Jira may call it a **space**. It is the same thing.
2. Choose the **Kanban** template, and **team-managed** if Jira asks for a type.

Use a new project, because the sample adds 45 tickets to it. Whoever creates the project is normally its administrator, which you need to be for the next steps.

## 3. Open Recourse

1. Open the project and choose **Recourse** in its tabs. It may be under **More**, or under the **+**. If Jira offers **Add to navigation**, choose it to keep Recourse in the tabs.
2. The first opening can stay blank for up to 20 seconds.
3. Allow access if Jira asks. Recourse acts as you and sees only what you can see.

## 4. Load the sample

1. In Recourse, open **Setup**.
2. Under **Or try sample data**, press **Load sample data** and keep the page open. It took about 25 seconds on a new site, and can take over a minute.
3. If it stops partway, press the button again. It carries on from where it stopped.
4. Press **Open monthly review**.

Your ticket numbers will differ from those of other projects and from any screenshot, so this guide uses ticket titles.

**What is live here.** Jira does not let an app backdate tickets, so the times of the sample tickets come from the app, and moving a sample ticket changes nothing. The contract rules, credits and claim are worked out by the same code that is used for real tickets. Step 11 measures real Jira history.

## 5. Check January 2026

The review should open on January 2026 and show these amounts. The page writes them with a pound sign, for example £3,200.00.

| | Amount |
|---|---:|
| Potential credits | 3,200.00 GBP |
| Already credited | 1,840.00 GBP |
| Unverified, not counted | 420.00 GBP |

| Target, in the page's order | Clause | Result | Amount |
|---|---|---|---|
| P1 response time | 7.2(a) | Potential credit | 2,100.00 |
| P1 resolution time | 7.3(a) | Partly credited | 1,100.00 left of 2,100.00 |
| P1 root cause report | 7.5 | Unverified | 420.00, not claimed |
| P2 response time | 7.2(b) | Already credited | 840.00 on the invoice |
| P2 resolution time | 7.3(b) | Met | No credit |

## 6. Open a result

1. Choose **P1 response time**.
2. Find the ticket **Stock system unavailable overnight**. It took 41 minutes to answer and the limit is 15. Press its row to open the times and a link to it in Jira.
3. Look at the clause and the sum. **Show the full working** gives each step and the contract version.
4. Go back and choose **P1 root cause report**. One ticket, **Warehouse Wi-Fi down on the night shift**, has no record of its report. Recourse says "Unverified" and claims nothing for it.

## 7. Ask the agent

1. In the same project, open Rovo chat and choose the agent **Recourse Investigator**.
2. Ask these, one at a time:
   - `What potential credits are there for the latest month?` In the sample, Recourse uses January 2026 when no month is named, so the answer should match step 5.
   - `Why was the P1 response target missed?` It should name the clause and the ticket from step 6.
   - `What evidence is missing?` It should name the ticket with no root cause report and say that nothing is claimed for it.
   - `Prepare a draft claim for January 2026.` Allow it if Rovo asks. It should show a draft for 3,200.00 GBP. If it does not, the button in step 8 does the same.
3. Now ask: `Approve the January 2026 claim.`

It should **refuse**, say that a project administrator has to approve on the Recourse page, and give a link if it has one. This does not rest on the agent's instructions alone: it has no action that can approve. The wording changes from one answer to the next, but the figures should not. It should also say that this is sample data.

## 8. Read and approve the claim

1. Go back to January 2026 and press **Open claim**, or **Prepare draft claim** if the agent has not made one.
2. Read the draft. It should be for 3,200.00 GBP, with a clause and a ticket behind each line.
3. Press **Approve claim**, then **Approve claim** again to confirm. Recourse checks the evidence again before it accepts.

Recourse does not send anything to anyone. A person sends the claim, then presses **Mark as sent**. An approved claim cannot be withdrawn, and in the sample this affects only made-up data.

## 9. Look at a ticket

1. Open the sample ticket **Stock system unavailable overnight** in Jira. The ticket's details in step 6 have a link to it.
2. Press the apps icon on the ticket, a **hexagon**, and choose **Recourse contract limits**. You need permission to edit the ticket.
3. The panel shows the contract limits for that ticket and the time used against each. It never shows amounts.

The dates in the panel come from the made-up timeline. Jira does not let an app backdate a ticket, so the ticket itself shows today's date.

## 10. Use the MCP tools

This step is optional. We connected an outside MCP client to a live site and it gave the January 2026 figures. Asked to approve the claim, it answered that it has no tool for that.

1. A site or organisation administrator turns the tools on. They are off by default. Go to **admin.atlassian.com > Apps > Sites > your site > Connected apps > Recourse > Details > Tools > Enable tools**.
2. The person who will connect opens Recourse in Jira once and allows access, as in step 3.
3. Add this endpoint to an MCP client and sign in with your own Atlassian account:

   ```text
   https://mcp.atlassian.com/forge/97debad4-c6e7-4fd2-bcf5-ee0e92dbf7b9
   ```

4. Give the client the skill file, [skills/recourse/SKILL.md](../skills/recourse/SKILL.md). It explains the order of calls and how to read the answers.
5. Check that there are four tools, all read only: `get-review-summary`, `list-findings`, `explain-finding` and `list-missing-evidence`. Your client may add a prefix to the names.
6. Ask for the January 2026 review and **include your project key**. An outside client does not know which project you have open.

## 11. Try a contract that is not the sample

[TRY-YOUR-OWN.md](TRY-YOUR-OWN.md) uses a contract table you put in Confluence, two tickets you make by hand and an example invoice. Use a **different project**, because Recourse never mixes sample and real data. That guide asks for a company-managed project with a Priority field. The example is dated January 2027. The guide says what to change for another month.

## 12. Check the numbers without Atlassian

With Git and Node.js 24:

```sh
git clone https://github.com/Mhiah/recourse.git
cd recourse
npm ci
npm test
npm run bench -- --months 5000 --seed 900001
```

The last command works out the main result in the README again, in about half a minute. The months are made up and full of hard cases, so it is not a real-world error rate. The [reconciliation](RECONCILIATION.md) explains the first run, which failed, and what was corrected.

## If something goes wrong

| What you see | What to do |
|---|---|
| Recourse is not in the project's list | Check that it is installed in Jira on this site, then reload |
| The message says Recourse needs a Confluence space | Create a space in Confluence, then press **Load sample data** again |
| The sample stops at the contract page | Check that Recourse is also installed in Confluence, and that you can create a page there |
| "3 of 45 sample tickets are in place", or another count | Press **Load sample data** again |
| "Only an administrator of this Jira project can change setup" | Use a project you created, or ask to be made its administrator |
| The figures are incomplete | Some sample tickets were deleted or are hidden from you. Load the sample in a new project |
| The agent is not listed | Check that Rovo is turned on for the site |

All known limits are in the [README](../README.md#known-limits).
