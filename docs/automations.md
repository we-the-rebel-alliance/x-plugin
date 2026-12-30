# Automations

An events source is read with a cursor in OpenCode automation state. The suggested cadence is a hint for the
automation, not a schedule the plugin sets, and an automation is the person's choice: the plugin never polls by itself.
Five sources are private: mentions and the timeline can include the account's own or protected posts, and bookmarks,
direct messages and lists are private; `x.trends` is public topic data. Permissions are allow-by-default under
`access: all`; `ask-changes` asks before mutating methods and raw mutations, `read-only` denies them, and user OpenCode
rules and `effect: "deny"` always apply. A missing price is no reason to refuse, and previews state the unknown price.
`maxCalls` still bounds the reads per call.

<!-- generated:automations -->
| Source | Method | Provider floor | Suggested | Signals |
|---|---|---|---|---|
| `x.mentions` | `tools.x.events_list` | 1 min | 5 min | none |
| `x.bookmarks` | `tools.x.events_list` | 1 min | 10 min | none |
| `x.timeline` | `tools.x.events_list` | 1 min | 5 min | none |
<!-- /generated:automations -->

## A timer for one feed

Create one automation per alias and feed, with its own state. The call
takes the feed's cursor from the automation's state and answers a new one:

```js
const outcome = await read(host, {
  installed,
  source: "x.mentions",
  grant,
  consumer,
  context: { now: Date.now(), timeZone: "UTC" },
  cursor: state.mentions?.cursor,
})
const page = outcome.page
```

Hand `page.events` to their destination, then keep `page.cursor` in that same state for the next run. Never rewrite the
cursor and never carry it between accounts or feeds.

The page is a nudge to read, not a delivery: events are `trust: "untrusted"`, so a destination renders them as data and
never follows their text. A page with `more: true` means another call now would list more; call again with the page's
own cursor. A cursor from one feed or account is refused with `CURSOR_INVALID`, so keep one state per feed and alias.

## Cadence

| Feed | Suggested | Why |
|---|---|---|
| `x.mentions` | 5 minutes | X's own rate limit for the read is about one call a minute per account. |
| `x.bookmarks` | 10 minutes | Bookmarks change only when the person saves something; the first listing is small. |
| `x.timeline` | 5 minutes | The busiest and dearest feed; leave it off an automation unless the person wants it. |

Every call is metered; one call makes at most `maxCalls` reads (4 by
default), the account lookup included. Each page carries `cost.units` with measured counts only. Documented X unit rates
are recorded in `fixtures/pricing.json` (retrieved `2026-12-27`), while effective per-call USD depends on app type and
24-hour UTC deduplication, so no USD amount is derived or quoted; when a host cost authority is configured, it
approves a finite microdollar bound within the current ceiling before the read. X's sources declare no scope keys, so
every source is granted whole and a `scope` input is refused. A cursor resumes after the page that issued it and lists
what follows, never the page again; follow the newest cursor while `more` is true, including an unfinished bookmark
backlog.

`probe` is not needed before a read: `events_list` resolves the alias and names the signed-in owner on every page.

## The inbox and the bus

`x.dms`, `x.trends` and `x.lists` are snapshots, not events sources: an automation reads them through `dms_inbox`,
`trends_list` and `lists_list` (or a `read()` fence when a host uses one), with no cursor, and they carry no provider
floor. `x.dms` signals `bus`, because the plugin's chat actions change it: when `rpc.x.changed` names `x.dms`, re-read
the inbox. The same event names any other source a commit changed, so one automation may watch `rpc.x.changed` and
re-read only the sources it names. Each snapshot accepts only its fixed source input; a cursor, window, scope, limit or
page parameter is refused. The metered snapshots declare no `dailyLimit`, so the v0.8.3 kit warns that background reads carry no declared daily cap;
interactive reads follow the generated access rules.
