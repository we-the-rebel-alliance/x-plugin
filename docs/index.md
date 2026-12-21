# X plugin

<p class="subtitle">
X's own MCP tools in OpenCode, one account per alias, and one events read for mentions, bookmarks and the home timeline.
</p>

X for OpenCode, on [plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract). X's hosted MCP server
holds each account's OAuth credential and owns its 101 tools, and this plugin passes those tools through per account
alias. It adds three reads of its own: `events_list` lists mentions, bookmarks or the home timeline as contract events
with a cursor, `probe` names the account signed in to an alias, and `status` reports the plugin and every alias.

It is for a person who reads X through an agent, and for a team that keeps a work account and a personal one apart.
Each alias signs in with the person's own X developer app, so one alias's token never reads another alias's posts. Every
X call is billed to that app's developer account, and each page says what it cost.

## How it fits together

```mermaid
flowchart LR
  Agent["OpenCode agent"] --> Plugin["X plugin"]
  Plugin -->|"status"| Host["OpenCode's MCP server list"]
  Plugin -->|"probe, events_list"| Tools["X's hosted MCP tools"]
  Tools --> X["X"]
```

OpenCode loads the plugin, and the plugin adds a server named `x` or `x-<alias>` with its own OAuth. X's tools run on
that server, not in the plugin. For its own reads, the plugin asks OpenCode for the alias's tool and runs it with the
caller's context, so the session's permission rules apply and the plugin holds no token.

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

- OpenCode `>=2.5.1 <2.7.0`, the contract's range, tested on `2.6.4`.
- An X developer app with an OAuth 2.0 client id, and its callback URL in the app's User authentication settings. The
  plugin's default is `http://127.0.0.1:8766/callback`.
- Node 24 to build and test the plugin. An install needs no build, because `dist/index.js` is committed.

## What it is not

- **Not an X client of its own.** X's hosted MCP server answers every call and bills it. The plugin adds no HTTP client,
  no index and no cache.
- **Not a credential store.** OpenCode holds each alias's OAuth; the plugin stores no token and offers no API key.
- **Not a writer of its own.** X's writes are X's own MCP tools, run by OpenCode under the session's permission rules.
  Its three feeds are reads through `events_list`, its inbox is a snapshot through `dms_inbox`, and its seven actions
  preview and commit through X's own tools. A commit nudges `rpc.x.changed`.
