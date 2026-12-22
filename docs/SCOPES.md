# Scopes

Every call is made as the signed-in user, so a scope never gives anyone more than they already have in Jira or Confluence. There are no external permissions: the app sends nothing outside Atlassian.

| Scope | Needed for | Calls |
|---|---|---|
| `read:jira-work` | Check the user's project permission, read tickets with their history, priorities and statuses, and find an issue type for sample tickets | `GET /rest/api/3/mypermissions`, `GET /project/{key}`, `POST /search/jql`, `GET /issue/{id}`, `POST /issue/bulkfetch`, `POST /changelog/bulkfetch`, `GET /status`, `GET /issue/createmeta/...` |
| `write:jira-work` | Create the sample tickets when an administrator presses "Load sample data". Nothing else writes to Jira | `POST /rest/api/3/issue/bulk` |
| `read:jira-user` | Record the name of the person who confirms a contract, drafts a claim or approves it | `GET /rest/api/3/myself` |
| `read:page:confluence` | Read the contract page an administrator chooses, and check later whether it has changed | `GET /wiki/api/v2/pages`, `GET /wiki/api/v2/pages/{id}` |
| `search:confluence` | Let an administrator find the contract page by title | `GET /wiki/rest/api/content/search` |
| `read:space:confluence` | Choose a space for the sample contract page | `GET /wiki/api/v2/spaces` |
| `write:page:confluence` | Create the sample contract page when an administrator presses "Load sample data". Nothing else writes to Confluence | `POST /wiki/api/v2/pages` |
| `storage:app` | Keep the confirmed terms, invoices, drafts, decisions and frozen evidence | `@forge/kvs` |

`GET /rest/api/3/serverInfo`, used to build the link to the app's page, needs no scope.

Not requested: any admin scope, any delete scope, and any access on behalf of the app itself.
