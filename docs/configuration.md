# Configuration

The options and their defaults, generated from `capabilities.options`.

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much the plugin's methods may do. |
| `accounts` | object | none | One profile per account alias; each alias signs in to its own X MCP server. |
| `oauth` | object | none | The OAuth redirect a sign-in uses when a proxy forwards the callback to this machine; it replaces the flat redirectUri and callbackPort. X_OAUTH_REDIRECT_URI and X_OAUTH_CALLBACK_PORT fill both when it is absent. The pair must be set together. |
| `connectorTokenEndpoint` | string | none | Optional host connector-token broker URL for broker-mode accounts (defaults to OPENCODE_CONNECTOR_TOKEN_URL or the host bridge). |
| `clientId` | string | none | Shared X developer app OAuth 2.0 client id inherited by any account alias without its own clientId. |
| `clientSecretEnv` | string | none | Shared environment variable name holding the X app client secret, inherited by aliases without their own. |
| `redirectUri` | string | none | Shared OAuth callback URL inherited by aliases without their own. |
| `callbackPort` | integer | none | Starting loopback callback port for aliases without explicit redirectUri or callbackPort (default: 8766). |
| `maxCalls` | integer | `4` | The most X reads one events_list call makes, the account lookup included. |
| `dailyLimits` | object | none | Default unique posts read per account and UTC day for mentions (60), bookmarks (30) and timeline (100). Set a feed to 0 to disable it. |
| `allowUntestedHost` | boolean | `false` | Accepted and has no effect. The plugin starts on any OpenCode version; status reports versions other than 2.6.7 as untested. |
<!-- /generated:configuration -->

## Install

```sh
opencode plugin add github:we-the-rebel-alliance/x-plugin#v0.0.10
```

## One account

An X developer app is required: X's hosted MCP server has no dynamic client registration. In the app's User
authentication settings, add the callback URL (the default is `http://127.0.0.1:8766/callback`), then give the plugin
the app's OAuth 2.0 client id.

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/x-plugin#v0.0.10",
      "options": {
        "access": "ask-changes",
        "accounts": {
          "default": { "clientId": "your-x-app-client-id" }
        }
      }
    }
  ]
}
```

Open `/mcps`, choose `x` and sign in, or run `opencode mcp auth x`. A confidential app keeps its secret in an environment
variable and names it with `clientSecretEnv`; a native app uses PKCE and leaves it out.

## Two accounts

One alias per X account, and one MCP server per alias:

```json
{
  "accounts": {
    "work": { "clientId": "your-work-app-client-id" },
    "personal": { "clientId": "your-personal-app-client-id", "clientSecretEnv": "X_PERSONAL_CLIENT_SECRET" }
  }
}
```

Sign in to `x-work` and `x-personal` separately. With two aliases a call that names no account is refused with
`ACCOUNT_REQUIRED`, whose next step lists them.

## Metered reads and priced bounds

`maxCalls` bounds the X reads one `events_list` call makes, the account lookup included; the default is 4. Each page
reports the measured counts it returned in `cost.units`. Documented X unit rates are recorded in `fixtures/pricing.json`
(retrieved `2026-12-27` from `https://docs.x.com/x-api/getting-started/pricing`), while effective per-call USD depends on
app type and 24-hour UTC deduplication, so the sources declare
`cost: { class: "metered" }` with no price units and no USD amount is derived. Every metered call asks the host even
under `access: all`. A change preview carries a structured cost with a host-verified finite microdollar bound, current
ceiling and price provenance, or discloses that the unit price and USD bound are unknown. Raw pass-through MCP writes
work by class: the seven vendor tools that belong to a declared action ask every time (the action shows more before you
decide; a commit asks once in total), while every restored metered tool asks every time through the per-call classifier.
`read-only` still refuses every mutating call. The plugin stops at the page's limit.

On plain OpenCode, metered own methods (`accounts_list` when connected, `probe`, `events_list`, `dms_inbox` and every
`commit_*`) run after the person approves the forced confirmation question; a missing price is no reason to refuse,
and the question says the price is unknown. When a host configures a `CostAuthority`, it checks the reviewed pricing
provenance, finite microdollar bound and current ceiling at preflight and dispatch. Unbilled `status`, `plan_revoke`,
the seven `plan_*` previews and an `accounts_list` with no alias to read cost nothing. A refusal after a metered read
names the actual units X reported, discloses that their USD price is unknown and never retries automatically. On a
USD-bounded plan, missing, contradictory or over-bound post-dispatch usage is uncertain without retrying; without a USD
bound, a commit without reported MCP `usage` still succeeds.

## Daily UTC read limits

`dailyLimits` (and per-account `accounts.<alias>.dailyLimits`) cap unique posts returned by X per account and UTC day,
defaulting to `60` (`mentions`), `30` (`bookmarks`), and `100` (`timeline`); `0` disables a source without calling X.
Counts include initial catch-up fills and posts later dropped by screening or byte limits, and survive restarts in
`$XDG_STATE_HOME/opencode/plugins/x/daily-limits.json` (mode `0600`, keyed by `alias:<alias>` and truncated SHA-256
owner/post digests only; relative
`XDG_STATE_HOME` values are ignored per spec). The last verified `{ id, label }` owner for zero-cost `status` responses
after a restart is stored separately in `$XDG_STATE_HOME/opencode/plugins/x/owners.json` (mode `0600`) and cleared on
`revoke`, `NEEDS_SIGN_IN`, and `SCOPE_MISSING`.

Because X's feed endpoints require `max_results >= 5`, when `1..4` posts remain on the final page that request may
overshoot the limit by up to 4 posts before refusing with `RATE_LIMITED` until `00:00:00Z`. The structured
`retryAfterSec` field is attached to the in-process refusal object and is omitted when a feed is set to `0`; RPC callers
currently receive the resume time and wait seconds in the refusal text. A corrupt, unreadable, or symlinked
`daily-limits.json` fails closed with `UNAVAILABLE` and recovers without restarting once removed or repaired.
Concurrent in-flight `events_list` calls merge their counts under a lockfile but do not reserve quota ahead of X network
I/O, raw `mcp:*` pass-through reads are outside `dailyLimits`, and accumulating more than 8 disjoint paused skip spans in
one fill falls back to re-sweeping previously emitted spans (keeping the encoded cursor well under 1,024 characters).

## An untested host

The plugin is made for OpenCode `2.6.7`. Another version is not refused: the plugin starts and `status` reports it as
untested. Only a missing required host function refuses, and the error names it. `allowUntestedHost` is accepted and has
no effect.
