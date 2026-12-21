# Testing

The tests run on Node 24 with vitest, the runner the reusable CI sets up. Run every suite with:

```sh
npm test
```

The pack suite installs the tarball, so it needs the npm registry once. The rest need no network, no X account and no
sign-in: the provider reads are driven by a synthetic OpenCode runtime, and the conformance fixture is synthetic.

## What proves what

| Test | Proves |
|---|---|
| `test/unit/package.test.ts` | the package name, version, exports and files, the committed bundle, and the manifest's 122 methods, its 4 sources and its 8 actions |
| `test/unit/supply-chain.test.ts` | the lockfile resolves no `cross-spawn` below 7.1.0, past GHSA-ghv9-86vm-4v8m, and the override that holds it |
| `test/unit/accounts.test.ts` | one MCP server per alias, the names, the profile and the per-alias observations |
| `test/unit/oauth-redirect.test.ts` | the OAuth redirect precedence (alias, top-level, flat options, `X_OAUTH_*` environment pair), the URL and port refusals, the `callback_port` forwarding and the per-alias loopback default |
| `test/unit/handlers.test.ts` | `events_list`, `probe` and `status` against the synthetic runtime |
| `test/unit/actions.test.ts` | each plan writes nothing, each commit sends exactly its planned input, a plan of another action or alias never reaches X, and the recorded grants still verify as recorded |
| `test/unit/feed.test.ts` | the mentions, bookmarks and timeline walks, the cursor state and the cost counts |
| `test/unit/provider.test.ts` | X's endpoint, scopes, tool names, answer parsing and failures |
| `test/unit/docs.test.ts` | the install tag, the generated sections and the fixed-context budget |
| `test/unit/repository.test.ts` | the README's sections and links, the docs site, its self-hosted and pinned faces, the workflows, the brand guard's allow file and no legacy word |
| `test/unit/dead-code.test.ts` | every `src/` and `test/support/` export is imported by another file, and the handlers' recorded X tools match each method's declared operations |
| `test/unit/skills.test.ts` | the skills and their frontmatter |
| `test/unit/notice.test.ts` | `NOTICE` against the packages the bundle inlines |
| `test/unit/release.test.ts` | the Release workflow's files and checksums |
| `test/host/` | the built bundle, the events page over RPC and the skills in the real 2.5.1 host |
| `test/pack/` | the packed tarball, its files and its `./server` entry |
| `test/conformance/` | the recorded fixture replays through the handlers |

## The gate

`npm run check` is the whole gate: it lints, typechecks, runs the brand guard, bundles `dist/index.js`, runs the unit,
conformance-recording, host and pack tests, then runs `npx plugin-kit check` and `npx plugin-kit docs --check`.

`npx plugin-kit check` covers conformance on the real 2.5.1 host, generated docs drift, forbidden patterns and the
bundled-kit check. [CI](ci.md) runs the same gate through the reusable plugin CI, and the same workflow builds the
docs site.

`npm run check:brand` reads every shipped text file and path and fails when one names a product brand. Its
`--self-test` plants a name, a bad path, a clean file, an ordinary word and a snake-case name, and proves the guard
answers each one correctly. CI runs the self-test and then the tree in its own `brand` job, and the `ci` check needs
that job.

A change to the manifest needs `npx plugin-kit docs` in the same commit. A change under `src/` needs `npm run bundle`
and the resulting `dist/index.js` in the same commit; CI rebuilds it and fails when the committed bundle is stale.

## The docs site

```sh
python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```

A generated section under `<!-- generated:<section> -->` markers is edited in `package.json`, never in the page: run
`npx plugin-kit docs` and commit the result.

## One full check at a time

The pack and host tests share the checkout's bundle, so run one full check at a time on a shared machine:

```sh
flock /tmp/opencode/x-plugin-check.lock -c 'npm run check'
```
