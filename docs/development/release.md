# Release

A release is a tag, not an npm package. A host installs a release as
`github:we-the-rebel-alliance/x-plugin#v<version>`. `v0.0.0-beta.5` is a beta release for OpenCode 2.6.7.

## Prepare the release

The version and the `CHANGELOG.md` section are prepared in one pull request, `chore(release): prepare vX.Y.Z`, with the
version in `package.json` and `package-lock.json`, the changelog section, and `npx plugin-kit docs` if the manifest
changed. Merge it only when CI passed.

## Cut the tag

On a green commit of `master`, level with `origin/master` and with nothing uncommitted, run:

```sh
npx plugin-kit release <version>
```

It runs the gate, checks the version and the `CHANGELOG.md` section, and cuts an annotated tag locally. It pushes
nothing. Pushing the annotated tag `v<version>` on that commit starts `release.yml`.

## What the workflow does

`release.yml` calls the organisation's reusable plugin release workflow on a `v*` tag. The reusable workflow:

1. Checks that the tag is on `master` and names `package.json`'s version.
2. Runs `npx --no-install plugin-kit check --json` from the committed `dist/`; it never rebuilds the bundle, and fails
   when the check changes the tree.
3. Packs the tarball, writes the conformance report and `SHA256SUMS`, with each sum naming its file by bare name.
4. Checks the files against `SHA256SUMS`, which passes in the folder a person downloads, then creates a non-draft
   GitHub Release with generated notes and those files. A published asset is never replaced. A tag with a `-` makes a
   prerelease.

After the Release exists, the local `verify` job downloads its files and runs `sha256sum -c SHA256SUMS` over them, so
the Release is proved from what a person receives and not only from the build folder.

`NOTICE` carries the licence of every package the bundle inlines, and a test checks it against the bundle's metafile. The
tarball carries the runtime, the skills and the icons, and nothing else.

## Install the release

```sh
opencode plugin add github:we-the-rebel-alliance/x-plugin#v0.0.0-beta.5
```

A Git install does not update by itself: remove the exact tag and add the next one.
