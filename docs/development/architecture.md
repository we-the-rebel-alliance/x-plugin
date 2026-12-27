# Architecture

Four layers, each with one job:

| Layer | Files | Job |
|---|---|---|
| Server entry | `src/index.ts` | `assertHost`, the accounts plan, `registerAccounts`, the handler table, one `register` call |
| Handlers | `src/handlers/` | `status`, `accounts_list`, `probe`, `events_list` with its feed walk and cursor state, `dms_inbox`, the seven actions, `x.revoke`, the priced bounds and usage settlement in `paid.ts`, and the cost evidence in `shared.ts`; no door code |
| Provider | `src/provider/` | X's endpoint, scopes and tool names; the host executor per alias; the reads, the conversations read and the write; X's answer parsing; failures |
| Accounts | `src/accounts.ts` | the profile schema's values, the MCP server config per alias, the per-alias observations status reads |

`src/manifest.ts` reads `package.json` beside the bundle, so the installed manifest and the kit read one file.

## The bundle

`dist/index.js` is one esbuild bundle. `@opencode/*` and Node built-ins stay external; the contract's `register`,
`accounts`, `events`, `cursor` and `manifest` modules are bundled in, so the installed package needs no runtime
dependency. `dist/` is built by `npm run bundle` and committed, so a tag install ships its `./server` entry and runs no
build.

## Reading X

X's hosted MCP server holds the account's OAuth credential. OpenCode registers one MCP server per alias (`x`, `x-work`,
…), and each of the vendor's tools has the effective name `<server>_<tool>`. The provider asks `ctx.tool.list()` for
that name and runs the executor with the caller's context, so the session's own permission rules apply and the plugin
never holds a token. `ctx.mcp.list()` gives the per-alias server state that `status` reads; it is never used to choose
a tool.

On plain OpenCode, every metered read (`accounts_list` when connected, `probe`, `events_list`, `dms_inbox`) and every
`commit_*` runs after the person approves OpenCode's forced confirmation question; a commit asks once in total through
its fresh inner call id. A missing price is no reason to refuse: `src/handlers/paid.ts` returns
`{ kind: "unknown", unit, limit, note }` for previews when no `CostAuthority` is wired, and `settleCommitUsage` returns
`{}` when MCP omits `usage` and no USD bound is set. When a host configures a `CostAuthority`, it checks the reviewed
pricing provenance, finite positive microdollar bound and current ceiling at preflight and dispatch, and missing,
malformed, contradictory or over-bound usage stays uncertain without retry. Definite refusals by the service keep
their own contract code, and only unknown outcomes are `UNAVAILABLE`. A refusal after a metered read names the actual
units X reported and discloses that their USD price is unknown without retrying.

One `events_list` call makes at most `maxCalls` X reads, the account lookup included:

1. `get_users_me` names the signed-in owner and the alias's X id (one billed user read).
2. When the cursor has a post, one small `get_users_<feed>` read checks X still lists a post at or before it; when it
   does not, the page carries `gap` with `reason: "expired"`.
3. `get_users_mentions`, `get_users_bookmarks` or `get_users_timeline` fill the page, oldest first, until the page's
   limit or the read budget is reached.

Mentions and the timeline are read by `since_id` (or `start_time` on a first listing); bookmarks have no `since_id`.
A first bookmarks listing walks newest-first pages up to the read and limit bounds rather than cutting to the newest
five, marks `more: true` while an older backlog remains and resumes it from a page token or skipped-id state; later
cursors stop at the newest known bookmark boundary and list only new bookmarks above it. A window the call cannot
finish is narrowed for the next call rather than skipped: the cursor holds the feed's `since_id`, the window's cap and
the newest listed time. Every cursor points after its page and never repeats that earlier listing.

Pages are normalised by the contract: `makeEvent` for each post, `screenEvents` to refuse a post holding a secret,
`fitPage` for the size and limit, `eventsListResult` for the page. The cursor is `encodeBoundCursor` over
`(plugin, feed, account)`.

## What is kept between calls

Nothing about content. The plugin keeps, in memory for one plugin instance:

- the last owner each alias's probe or page answered, so `status` can name it without another billed read;
- the last provider failure per alias, so a refused refresh is `needs_sign_in` until a read succeeds;
- the accounts registration's problems, which `status` reports.

The plugin keeps no cache of posts, and a cursor is the consumer's. For actions, `register` keeps each preview and its
result (without tokens) in `opencode/plugin-data/x/execution.sqlite` under `$XDG_DATA_HOME` (otherwise `~/.local/share`),
readable only by that person's account. Tests keep only per-instance fake X state and a metered ledger; sign-in and
permissions stay owned by the host.

## Billed reads and class-based raw writes

Every billed read, including `accounts_list`, `probe`, `events_list`, `dms_inbox`, low-risk pass-through reads and
sensitive reads, carries `effect: "ask"` even under `access: all`; the handlers report measured `cost.units` and
assert no derived per-call USD total (documented rates are recorded in `fixtures/pricing.json`). Pass-through MCP write, send, delete, export and admin rows keep their classes, and
`src/mcp-classify.ts` forces a fresh question for every restored metered tool because every X call spends the app's
quota. The seven vendor tools that belong to a declared action ask every time; the action shows more before you decide,
and a commit's fresh inner call asks once in total. `read-only` still refuses every mutating call. All four sources are
private. A definite refusal by the service keeps its own code instead of `UNAVAILABLE`, and a refusal after a metered
read keeps the actual units X reported, discloses that their USD price is unknown in its contract refusal and never
retries.

## OpenCode APIs used

`Plugin.define`, `ctx.app.version` (`assertHost`), `ctx.options`, `ctx.integration`/`ctx.mcp.transform` (through
`registerAccounts`), `ctx.tool.list()` and an executor's `execute`, `ctx.mcp.list()`, `ctx.skill.transform`
(`registerSkills`), `ctx.agent.transform`, `ctx.permission.assert`, `ctx.tool.transform` and `ctx.rpc.register`
(through `register`), `ctx.session.get` and `ctx.agent.get` (through `register`), and the tool context's `signal`.
No private or experimental OpenCode module is imported.

## Adding a method

Declare it in `package.json` `capabilities.methods` with its class, operations and accounts, put its handler in
`src/handlers/`, add it to `src/handlers/index.ts`, then run `npx plugin-kit docs` and `npm run check`. A pass-through
vendor tool is declared `mcp:<tool>` and has no handler.
