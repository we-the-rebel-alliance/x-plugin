# X plugin

<p class="subtitle">
X's own MCP tools in OpenCode, one account per alias, and one events read for mentions, bookmarks and the home timeline.
</p>

X for OpenCode, on [plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract). X's hosted MCP server
holds each account's OAuth credential and owns its 101 tools, and this plugin passes those tools through per account
alias. It adds reads of its own: `events_list` lists mentions, bookmarks or the home timeline as contract events with a
cursor, `dms_inbox` reads the chat inbox snapshot, `probe` names the account signed in to an alias, `accounts_list`
lists connected aliases, and `status` reports the plugin and every alias. Every source category and privacy is
explicit: all four sources are personal. Mentions and the timeline are mixed social feeds that can include the
account's own or protected posts; bookmarks and direct messages are private. Only a new post is public. Every metered
call asks the host even under `access: all`, and raw pass-through works by class: send, delete, export and admin calls
ask every time, restored metered writes ask every time through the per-call classifier, and the seven vendor tools
that belong to a declared action ask every time (the action shows more before you decide; a commit asks once in total).
`read-only` still refuses every mutating call. On plain OpenCode, metered own methods (`accounts_list` when connected,
`probe`, `events_list`, `dms_inbox` and every `commit_*`) run after the person approves the forced confirmation
question; a missing price is no reason to refuse, and the question says the price is unknown.

It is for a person who reads X through an agent, and for a team that keeps a work account and a personal one apart.
Each alias signs in with the person's own X developer app, so one alias's token never reads another alias's posts. Every
X call is metered to that app's developer account, every metered call asks for confirmation even under `all`, and each
page reports measured units; documented X unit rates are recorded in `fixtures/pricing.json` (retrieved `2026-12-27`),
while effective per-call USD depends on app type and 24-hour UTC deduplication.

## How it fits together

```mermaid
flowchart LR
  Agent["OpenCode agent"] --> Plugin["X plugin"]
  Plugin -->|"status"| Host["OpenCode's MCP server list"]
  Plugin -->|"probe, events_list, dms_inbox, actions"| Tools["X's hosted MCP tools"]
  Tools --> X["X"]
```

OpenCode loads the plugin, and the plugin adds a server named `x` or `x-<alias>` with its own OAuth. X's tools run on
that server, not in the plugin. On plain OpenCode, metered reads and commits ask freshly and run after the person
approves the confirmation question (a missing price is no reason to refuse). When a host configures a `CostAuthority`,
it checks the finite microdollar bound and ceiling before running the alias's tool. Raw pass-through MCP writes ask
every time through the per-call classifier, and the seven action-backed vendor tools ask every time (the action shows
more before you decide; a commit asks once in total).

## Where to start

| Goal | Page |
|---|---|
| Install the plugin and sign in | [Installation](getting-started/installation.md) |
| Read the first page of mentions | [Quick start](getting-started/quickstart.md) |
| Keep a work and a personal account apart | [Accounts](accounts.md) |
| Set every option | [Configuration](configuration.md) |
| Read each method and its class | [Capabilities](capabilities.md) |
| Schedule a feed | [Automations](automations.md) |
| Know what leaves the machine and what it costs | [Security](reference/security.md) |
| When a call fails | [Troubleshooting](guides/troubleshooting.md) |
| Work on the plugin | [Architecture](development/architecture.md) |

## Requirements

- OpenCode `2.6.7`, the exact supported and recommended beta host. `tested` stays empty until a real binary passes.
- An X developer app with an OAuth 2.0 client id, and its callback URL in the app's User authentication settings. The
  plugin's default is `http://127.0.0.1:8766/callback`.
- Node 24 to build and test the plugin. An install needs no build, because `dist/index.js` is committed.

## What it is not

- **Not an X client of its own.** X's hosted MCP server answers every call and meters it. The plugin adds no HTTP client,
  no index and no cache.
- **Not a credential store.** OpenCode holds each alias's OAuth; the plugin stores no token and offers no API key.
- **Not a writer of its own.** X's writes are X's own MCP tools, run by OpenCode under the session's permission rules.
  Its three feeds are reads through `events_list`, its inbox is a snapshot through `dms_inbox`, and its seven
  preview/commit pairs plus sign-in revocation preview and commit through X's own tools. A commit nudges
  `rpc.x.changed`. Every change asks for explicit host confirmation.
