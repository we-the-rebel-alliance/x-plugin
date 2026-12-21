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
- X's hosted MCP server at `https://api.x.com/mcp` owns the 101 tools that the plugin passes through and bills each
  call to the account's developer app.
- OpenCode holds each alias's OAuth token. The plugin stores no token, adds no HTTP client, index or cache, and prints
  no provider body.

X's writes are the vendor's MCP tools. The plugin's seven actions run those same tools through the provider shim, so
OpenCode's session rules still decide each inner call; a person confirms each change first through its `plan_*` method,
and a commit nudges `rpc.x.changed` for each source it changed.

## Publishes

A GitHub Release on tag `v0.0.9`, with three files:

- `we-the-rebel-alliance-x-plugin-0.0.9.tgz`, the packed plugin. It installs through the `./server` entry for OpenCode's
  plugin API and carries the contract's manifest at wire version 1.
- `conformance.json`, the `plugin-kit` conformance report for `@we-the-rebel-alliance/plugin-contract` `v0.0.0-beta`.
- `SHA256SUMS`, the SHA-256 digest of the tarball and the conformance report.

A host installs the release tag, `github:we-the-rebel-alliance/x-plugin#v0.0.9`, and `dist/` is committed, so the
install runs no build. Nothing is published to npm.

## Consumes

- `@we-the-rebel-alliance/plugin-contract` `v0.0.0-beta`, pinned by tag in `package.json` and by commit
  `06404083bb6a9f201e05c95410afefcbee0ca570` in `package-lock.json`. Its modules are bundled into `dist/index.js`.
- OpenCode's plugin API `@opencode/plugin` 2.6.4, which the host provides at run time.
- X's hosted MCP server at `https://api.x.com/mcp`, whose 101 tools the plugin passes through per account alias.

## Run by

The OpenCode hosts that install it: the host in an app profile and a person's own OpenCode. `deploy` does not run it.
