# Deploying

Do these in order, all for the same site.

1. `npm install`
2. `forge register`, once. It writes the app id into `manifest.yml`.
3. `npm run deploy`. It builds the page and then runs `forge deploy`. Do not run `forge deploy` by itself: the built page is not in git, so a plain deploy can ship an old page or none.
4. `forge install -p jira`
5. `forge install -p confluence`. Installing in Jira does not connect Confluence, and both the sample and the contract picker need it.

## After installing

1. Open the project, then Apps > Recourse, and allow access when Jira asks.
2. Open Setup and press "Load sample data". Do this well before showing the app. If it says that some tickets are in place, press again: it carries on from there.
3. Open one sample ticket, choose Apps > Recourse contract limits, then, as a Jira administrator, "Show for all work items" in the panel's menu. The panel does not show by itself, and only people who can edit a ticket can add it.
4. Ask the agent for the latest month and compare the `openInJira` link with the address of the project page in the browser. The project type in the address is not documented, so check it for the type of project you use. If it differs, correct `HOME` in `src/forge.js`.

## Using the tools from an outside MCP client

1. A site or organisation administrator turns on the four tools: Atlassian Administration > Apps > Sites > your site > Connected apps > Recourse. They are off by default.
2. The person who will use the client first opens Recourse in Jira and allows access, and checks that it is listed in their own Connected apps. The tools act as that person, and Atlassian documents that calls from outside clients can fail without this. The agent inside Jira asks for access by itself.

## If the deploy asks for Rovo metadata

The documentation calls the `app.rovo` block required when `rovo:mcp` is used, but Forge CLI 16.2.0 rejects it, so it is commented out in `manifest.yml`. If the deploy asks for it, update `@forge/cli` and uncomment the block. If that does not work, leave out the `rovo:mcp` module for that deploy. The agent does not need it.
