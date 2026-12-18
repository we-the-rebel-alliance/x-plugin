# Accounts

Every alias is one X account, and its credential lives in the vendor's MCP server: one server per alias, so
OpenCode's own OAuth state keeps them apart. A refused refresh is that alias's `needs_sign_in`, never a shared failure.

<!-- generated:accounts -->
Accounts are held by the **mcp** mechanism: the vendor's MCP server holds them.

| Field | Type | Required |
|---|---|---|
| `clientId` | string | no |
| `clientSecretEnv` | string | no |
| `redirectUri` | string | no |
| `callbackPort` | integer | no |
| `oauth` | object | no |
<!-- /generated:accounts -->

## Servers and sign-in

| Alias | MCP server | Sign in |
|---|---|---|
| `default` (no alias) | `x` | `/connect`, choose X, or `opencode mcp auth x` |
| `work` | `x-work` | `opencode mcp auth x-work` |
| `personal` | `x-personal` | `opencode mcp auth x-personal` |

`default` is the account with no alias, and its server is `x`. To use it, declare it in the map
(`{ "default": { "clientId": "…" } }`); a map with `work` and `personal` has no `default` account. With no `accounts`
option at all the plugin still has one `default` account, and its server cannot sign in until a profile names the app.

## The profile

| Field | Meaning |
|---|---|
| `clientId` | Optional per-alias OAuth 2.0 client id of the X developer app. Falls back to top-level `options.clientId`, `X_CLIENT_ID`, or host/dynamic OAuth configuration. |
| `clientSecretEnv` | The name of the environment variable that holds the app's client secret, for a confidential app. Falls back to top-level `options.clientSecretEnv`; a native app uses PKCE and leaves it out. |
| `redirectUri` | The callback URL registered on the X app. Defaults to a per-alias loopback callback starting at `http://127.0.0.1:8766/callback` (incrementing the port per alias index so multiple aliases do not collide). |
| `callbackPort` | Optional local loopback port for this alias when `redirectUri` is omitted. Set beside `redirectUri`, it is also the local port a hosted redirect forwards to. |
| `oauth` | A nested `{ redirectUri, callbackPort }` pair, which replaces the flat `redirectUri` and `callbackPort` for this alias. The pair must be set together. |

The profile is deliberately small: X needs nothing else per account. The alias chooses the account; the X handle is
whatever that account's OAuth sign-in is, and `probe` or `accounts_list` reports it.

## A hosted sign-in behind a reverse proxy

OpenCode listens on this machine, so a browser elsewhere cannot reach a loopback callback. A host that serves OpenCode
behind an HTTPS proxy sets the address the browser is redirected to, and the local port that address forwards to:

```json
{
  "oauth": { "redirectUri": "https://vm.example.test/oauth/x/callback", "callbackPort": 8765 }
}
```

The same block is accepted under `accounts.<alias>.oauth` for one alias, and the pair must be set together: a
`redirectUri` without `callbackPort`, or the reverse, is half a redirect and is refused. A redirect is an `https:` URL,
or an `http:` URL on `localhost`, `127.0.0.1` or `[::1]`; a user name, a password, a query and a fragment are refused.

An environment pair fills both settings for a managed deployment:

| Variable | Holds |
|---|---|
| `X_OAUTH_REDIRECT_URI` | The address the browser is redirected to. |
| `X_OAUTH_CALLBACK_PORT` | The local port that address forwards to, from 1 to 65535. |

Precedence is `accounts.<alias>.oauth`, then the alias's flat `redirectUri` and `callbackPort`, then top-level `oauth`,
then the flat top-level pair, then the environment pair, then the plugin's own per-alias loopback default. An alias's own
flat `callbackPort` is never overridden by a lower-precedence value. A configured pair forwards `callback_port` to
OpenCode so the forwarded callback reaches the listener; the loopback default does not, because its port is already in
the redirect.

X's OAuth scopes are pinned, because X's 401 names none: `tweet.read`, `users.read`, `follows.read`, `like.read`,
`block.read`, `list.read`, `list.write`, `space.read`, `broadcast.read`, `calls.read`, `bookmark.read`, `bookmark.write`,
`tweet.write`, `media.write` and `offline.access`. The plugin does not ask for a scope per call and never widens one.

## Picking an account

Pass `account: "<alias>"` on `probe`, `events_list`, `plan_revoke` or `revoke`, as the tool's input or a script's
argument. With one account it may be left out; with two and no account the call is `ACCOUNT_REQUIRED`; an alias the
plugin does not have is `ACCOUNT_UNKNOWN`. `status` and `accounts_list` take no account.

A cursor is bound to its plugin, feed and account. A cursor issued for `work` is refused for `personal` with
`CURSOR_INVALID`, and a cursor from one feed is refused by another.

## X's own tools per alias

X's pass-through tools are per alias too: `x-work_get_users_me` is the `work` server's tool and
`x-personal_get_users_me` is `personal`'s. A rule or grant for one alias never matches the other's tools. The plugin's
own methods resolve their account through the same alias; they never assume `default`.
