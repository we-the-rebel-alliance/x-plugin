# Contract

What this repository is for, where its concerns end, and how its release reaches a host. The README carries the same
five lines under [Contract](https://github.com/we-the-rebel-alliance/x-plugin#contract).

## For

Reading X through an OpenCode agent, with one X account per alias and a work account kept apart from a personal one. It
adds one events read each for mentions, bookmarks and the home timeline, a probe that names the signed-in account, and
a status that reports every alias, while X's own MCP tools stay X's.

It is for a person who reads X through an agent, and for a team that keeps a work account and a personal one apart.
Every alias signs in with the person's own X developer app, so one alias's token never reads another alias's posts.

## Not for

A general-purpose X client, a credential store, X's own tools or their billing, or the plugin standard itself.

- `plugin-contract` holds the plugin standard, the manifest and the registration that this plugin uses.
- X's hosted MCP server at `https://api.x.com/mcp` owns the 101 tools that the plugin passes through and meters each
  call to the account's developer app.
- OpenCode holds each alias's OAuth token. The plugin stores no token, adds no HTTP client, index or cache, and prints
  no provider body.

X's writes are the vendor's MCP tools. The plugin's seven preview/commit actions are designed to run those same tools
through the provider shim inside the contract's isolated `act()` fences, so OpenCode's session rules still decide each
inner call; sign-in revocation makes no X tool call. Raw pass-through MCP writes work by class: the seven vendor tools
that belong to a declared action ask every time (the action shows more before you decide; a commit asks once in total),
every restored metered tool asks every time through the per-call classifier, and `read-only` denies every non-read call.
On plain OpenCode, metered own methods (`accounts_list` when connected, `probe`, `events_list`, `dms_inbox` and every
`commit_*`) run after the person approves the forced confirmation question; a missing price is no reason to refuse,
and the question says the price is unknown. Documented X unit rates are recorded in `fixtures/pricing.json` (retrieved `2026-12-27`), while effective per-call USD depends on app type and 24-hour UTC deduplication, so the sources declare
`cost: { class: "metered" }` with no price units, and a host cost authority enforces a finite microdollar bound and
current ceiling only when configured. A commit without reported MCP `usage` succeeds when no USD bound is set. Every
metered read and change asks the host even under `access: all`, and each action declares its combined effects; no
unproven inverse is claimed for bookmarks, which cannot restore prior folder state or previous membership. Every source
is private because mentions and the timeline are mixed with the account's own or protected posts; only a new post is
public. A person confirms each change first through its `plan_*` method and the host's permission ask or signed action
grant, and a commit nudges `rpc.x.changed` for each source it changed.

## Publishes

`v0.0.0-beta.6` is a beta release for OpenCode 2.6.7 with contract capabilities wire version 2. Its three files are:

- `we-the-rebel-alliance-x-plugin-0.0.0-beta.6.tgz`, the packed plugin. It installs through the `./server` entry for
  OpenCode's plugin API and carries the contract's manifest at wire version 2.
- `conformance.json`, the `plugin-kit` conformance report for `@we-the-rebel-alliance/plugin-contract` `v0.0.0-beta.9`.
- `SHA256SUMS`, the SHA-256 digest of the tarball and the conformance report.

Install `github:we-the-rebel-alliance/x-plugin#v0.0.0-beta.6`; `dist/` is committed, so
the install runs no build. Nothing is published to npm.

## Consumes

- `@we-the-rebel-alliance/plugin-contract` v0.0.0-beta.9, at commit `4634b2073cd17872fe748aa2393c0dab3d6540e1` (pinned by tag in `package.json` and bundled into `dist/index.js`).
- OpenCode's plugin API `@opencode/plugin` 2.6.7, which the host provides at run time. The exact supported and
  recommended beta host is OpenCode `2.6.7`; `tested` stays empty until a real binary passes.
- X's hosted MCP server at `https://api.x.com/mcp`, whose 101 tools the plugin passes through per account alias.

## Run by

The OpenCode hosts that install it: the host in an app profile and a person's own OpenCode. `deploy` does not run it.
