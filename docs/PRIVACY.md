# Privacy policy for Recourse

Last updated: 22 December 2026

Recourse is an app for Jira and Confluence. It compares an IT support contract, Jira tickets and supplier invoices, and drafts a claim for a person to approve. It is made by Mhiah.

## Where data is kept

Recourse runs on Atlassian Forge. Everything it keeps is in Forge storage, which Atlassian hosts, and is separate for each site the app is installed on. The app sends nothing to the developer or to any server outside Atlassian. It has no advertising, analytics or tracking.

## What Recourse keeps

- **Names and Atlassian account IDs** of people who confirm a contract, import an invoice, approve a claim or record what happened to it. For a person who drafts a claim, only the display name is kept. This shows who did what.
- **Contract terms** read from the Confluence page that an administrator confirms.
- **Invoice lines** that an administrator imports.
- **Claims**: the text, amounts, ticket numbers, notes that people write, and the state of each claim.
- **Evidence for approved claims**: the contract terms and invoice, and for each ticket counted its number, title, priority, and the times it was opened, answered, paused and resolved.

Notes, ticket titles, contract terms and invoice lines can contain personal data if someone typed it there.

## What Recourse reads but does not keep

It reads tickets, their history, Confluence pages and your project permissions to work out a review. It reads them as the signed-in person, so it sees only what that person can see. Apart from what is listed above, this is not kept.

## Who can see it

People who can open the Jira project can see that Recourse is there. Contract terms, amounts and claims are shown to people who can open the contract page and to administrators of the Jira project. The sample data is shown to everyone in the project.

The Rovo agent is part of Atlassian's Rovo, and Atlassian handles what you type to it under its own terms. If an administrator turns on the tools for outside MCP clients, a client that a person connects receives the answers it asks for. That client's own privacy terms then apply.

## How long it is kept, and deletion

Data stays while the app is installed. The app has no button to delete one record, and an approved claim is kept on purpose, so that its evidence cannot be changed. If someone changes their name or closes their Atlassian account, a name already stored does not update by itself. After the app is uninstalled, Atlassian deals with its Forge storage under Atlassian's own rules.

## Questions and requests

Open an issue at <https://github.com/Mhiah/Recourse/issues>. Issues are public, so do not put personal or confidential details in one. Say only that you have a privacy request.

## Changes

Changes to this policy are made on this page, and its history is public in the repository.
