# Installation

## Requirements

- OpenCode `>=2.4.1 <2.5.0`, the contract's range, tested on `2.4.5`.
- An X developer app with an OAuth 2.0 client id. X has no dynamic client registration, so the plugin cannot create one.
- Node 24 only for a checkout; a release install needs no build.

## Register the app's callback

In your X developer app's User authentication settings, add the callback URL. The plugin's default is
`http://127.0.0.1:8766/callback`; another value goes in the profile's `redirectUri`.

## Install a release

```sh
opencode plugin add github:we-the-rebel-alliance/x-plugin#v0.0.4
```

This release is `v0.0.4`; each later release pins its own tag. A Git install does not update by itself: remove the
exact tag you installed and add the next one. Start a new OpenCode session after the install.

Name the app's client id in the plugin's options:

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/x-plugin#v0.0.4",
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

The plugin registers one X MCP server per account alias: `x` for `default`, and `x-<alias>` for another. OpenCode holds
each server's OAuth, so the plugin never sees a token.

1. In OpenCode, run `/connect` and choose X, or run `opencode mcp auth x`.
2. Sign in to X and approve the connection.
3. Start a new session.

For a second account, add its alias under `accounts`, then sign in to its own server: `opencode mcp auth x-work` for
`work`, or `opencode mcp auth x-personal` for `personal`. Each alias has its own OAuth session.

A refused token refresh leaves only that alias in `needs_sign_in`, with a redacted reason. Sign that alias in again.

## First check

Ask the agent to call `tools.x.status`. It reports the plugin and OpenCode versions, one entry for each alias with
`ready`, `needs_sign_in` or `error`, and one next step. `tools.x.probe` confirms one alias and names its X owner without
reading a post.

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

`npm pack` ships `package.json`, `dist/index.js`, the two skills, the icons, `README.md`, `LICENSE` and `NOTICE`.
`NOTICE` carries the licence of every package inlined into the bundle, so an install builds nothing and needs no
package from npm.

## Next

[Quick start](quickstart.md) reads the first page of mentions. [Accounts](../accounts.md) adds a second alias, and
[Configuration](../configuration.md) sets every option.
