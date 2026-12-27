# Installation

## Requirements

- OpenCode `2.6.7`, the exact supported and recommended beta host. `tested` stays empty until a real binary passes.
- An X developer app with an OAuth 2.0 client id. X has no dynamic client registration, so the plugin cannot create one.
- Node 24 only for a checkout; a release install needs no build.

## Register the app's callback

In your X developer app's User authentication settings, add the callback URL. The plugin's default is
`http://127.0.0.1:8766/callback`; another value goes in the profile's `redirectUri`.

## Install a release

```sh
opencode plugin add github:we-the-rebel-alliance/x-plugin#v0.0.0-beta.4
```

`v0.0.0-beta.4` is a beta release for OpenCode 2.6.7 on capabilities wire version 2. A Git install does not update by
itself: remove the exact tag you installed and add the next one. Start a new OpenCode session after the install.

Name the app's client id in the plugin's options:

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/x-plugin#v0.0.0-beta.4",
      "options": {
        "accounts": {
          "default": { "clientId": "your-x-app-client-id" }
        }
      }
    }
  ]
}
```

A confidential app keeps its client secret in an environment variable and names that variable with `clientSecretEnv`,
never the secret itself. A native app uses PKCE and leaves the field out.

## Sign in

The plugin registers one X MCP server per account alias: `x` for `default`, and `x-<alias>` for another. OpenCode owns
sign-in and holds each server's OAuth, so the plugin never sees a token and never serves a provider-controlled sign-in
form or redirect.

1. Open `/mcps`, choose `x` and press Enter, or run `opencode mcp auth x`.
2. Review the requested scopes in the host's neutral or deployment-branded screen, then sign in to X and approve.
3. Wait for the host to verify the account and the scopes X actually granted. A callback alone is not a verified
   connection; start a new session when the alias is ready.

For a second account, add its alias under `accounts`, then sign in to its own server: `opencode mcp auth x-work` for
`work`, or `opencode mcp auth x-personal` for `personal`. Each alias has its own OAuth session. Check the selected
account before connecting: a wrong-account or mismatched observation fails rather than showing success.

A refused token refresh leaves only that alias in `needs_sign_in`, with a redacted reason. Sign that alias in again.
`SCOPE_MISSING` means the X app lacks the scope: update the app and sign that alias in again.

## First check

Ask the agent to call `tools.x.status`. It reports the plugin and OpenCode versions, one entry for each alias with
`ready`, `needs_sign_in` or `error`, and one next step, and costs nothing. On plain OpenCode, metered plugin methods
(`accounts_list` when connected, `probe`, `events_list`, `dms_inbox` and every `commit_*`) ask freshly before running
and succeed after the person's approval; documented X unit rates are recorded in `fixtures/pricing.json` (retrieved
`2026-12-27`), while effective per-call USD depends on app type and 24-hour UTC deduplication, so previews disclose
the unknown price and USD bound. `status`, `plan_revoke`, the seven `plan_*` previews and an empty `accounts_list`
read and write nothing. Raw pass-through read tools ask once at the host boundary, and restored raw writes and
action-backed vendor tools ask every time.

## From a checkout

To work on the plugin, or to run it before a release:

```sh
git clone https://github.com/we-the-rebel-alliance/x-plugin
cd x-plugin
npm ci --ignore-scripts
npm run check
```

Then point a local OpenCode configuration at the checkout:

```json
{ "plugins": ["/path/to/x-plugin"] }
```

That is a developer checkout, not an install path.

## What the install carries

`npm pack` ships `package.json`, `dist/index.js`, the two skills, the icons, `presentation.v1.json`, `README.md`,
`LICENSE` and `NOTICE`. `NOTICE` carries the licence of every package inlined into the bundle, so an install builds
nothing and needs no package from npm.

## Next

[Quick start](quickstart.md) reads the first page of mentions. [Accounts](../accounts.md) adds a second alias, and
[Configuration](../configuration.md) sets every option.
