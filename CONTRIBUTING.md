# Contributing

The plugin follows the
[plugin standard](https://github.com/we-the-rebel-alliance/plugin-contract/blob/master/docs/reference/plugin-standard.md)
and the [contract](https://github.com/we-the-rebel-alliance/plugin-contract/blob/master/docs/reference/contract.md). Read
`AGENTS.md` first; it is the short version for this repository.

## Before a pull request

```sh
npm ci --ignore-scripts
npm run check
```

`npm run check` lints, bundles `dist/index.js`, typechecks, runs the unit, conformance-recording, host and pack tests,
then runs `npx plugin-kit check` (conformance on the real 2.6.7 host, generated docs, forbidden patterns and the
bundled-kit check). A change to the manifest needs `npx plugin-kit docs` in the same commit.

`dist/` is committed. A change under `src/` needs `npm run bundle` and the resulting `dist/index.js` in the same
commit; `npm run check` and CI fail when the committed bundle is stale.

Never skip a test to get a green run: fix it, or delete it with the reason in the pull request.

## The contract pin

`package.json` pins `@we-the-rebel-alliance/plugin-contract` v0.8.3, at commit `cccf84a31421717b335bde9f7d06bf86e5a863ec` over `git+https://`, so a runner needs no SSH key. Never copy a contract module into this repository.

## A change to a method or source

1. Change `capabilities` in `package.json` first: the manifest is wire version 2, so declare the method's class,
   operations and accounts (and `effect: "deny"` only when a method is off by default), the source's category, privacy,
   cost and bound, and each action's `effects`, `reversible` and `undo` link. Every rendered input field, nested ones
   included, needs a title.
2. Add or update its handler in `src/handlers/`, and the provider call in `src/provider/`.
3. Unit-test the handler and the provider mapping, then record the fixture:
   `RECORD=1 npx vitest run test/conformance && npx plugin-kit record --account work`.
4. Run `npx plugin-kit docs` and `npm run check`.
5. Describe the observable change in the skill only when agents need it, with the real prefixed tool name.

## Install paths

Published installs use a release tag only:

```sh
opencode plugin add github:we-the-rebel-alliance/x-plugin#v0.0.11
```

During development, point a local OpenCode configuration at the checkout instead:

```json
{ "plugins": ["/path/to/x-plugin"] }
```

That is a developer checkout, not an install path; do not document it as one.

## Commits

Conventional commits; one pull request per concern. Every commit is authored by its operator and committed
through GitHub, so the org's verified-signature rule holds. Never push to `master`, and never merge your own pull
request.

## Releasing

The owner cuts a release, not a contributor and not an agent. An annotated tag `v<version>` on a green commit of
`master` starts `release.yml`, which publishes the GitHub Release with the tarball, conformance report and `SHA256SUMS`.
`npx plugin-kit release <version>` prepares and checks the annotated tag locally.
