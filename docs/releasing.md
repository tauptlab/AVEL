# Release process

This process prepares a verifiable GitHub and npm release without allowing
source, package, tag, and artifact versions to drift.

## One-time publication setup

Established in the repository:

- Apache-2.0 `LICENSE` and `NOTICE`;
- matching SPDX package metadata;
- public npm package configuration.

Before the first public package release:

1. Authenticate the publishing owner with npm.
2. Confirm ownership of the `avel-lang` name through the initial publication.
3. Configure npm trusted publishing for GitHub repository `tauptlab/AVEL`,
   workflow `publish.yml`, and the `npm publish` action.

Do not automate npm publication before these decisions are complete.

## Release candidate verification

From a clean checkout:

```bash
npm ci
npm run release:check
npm run release:tag-check -- v0.1.0
npm run benchmark:compare
npm run release:build
npm audit --omit=dev
git diff --check
git status --short
```

`release:check` must report:

- at least 80% line, 70% branch, and 85% function coverage;
- `consumer_import: "passed"`;
- `cli_smoke: "passed"`;
- `registry_publishable: true` for an npm release;
- an empty `publish_blockers` array.

Review `npm pack --dry-run --json` and verify that no credentials, source media,
or unrelated files are included.

`release:build` writes the verified tarball and a SHA-256 checksum into the
ignored local `release/` directory.

## Version and changelog

1. Choose the SemVer package version.
2. Update `package.json` and `package-lock.json` together.
3. Move relevant `CHANGELOG.md` entries from `Unreleased` to the version.
4. Confirm that the AVEL record format version is unchanged unless an explicit
   schema-version decision was made.
5. Run the complete verification sequence again.

## GitHub release

1. Merge the verified release commit to `main`.
2. Wait for all CI matrix and release-check jobs to pass.
3. Create an annotated tag matching the package version, for example `v0.1.0`.
4. Push the tag.
5. Create a draft GitHub release from that tag using the changelog entry.
6. Publish the GitHub release.

Publishing the GitHub release triggers `.github/workflows/publish.yml`. The
workflow verifies the tag/package/lockfile/changelog versions, reruns the test
and package gates, publishes the exact tarball through npm trusted publishing,
and attaches the tarball plus SHA-256 digest to the GitHub release.

## npm publication

The automated workflow publishes only from the verified GitHub release tag:

```bash
npm publish release/*.tgz --access public
```

Trusted publishing requires npm CLI 11.5.1 or later, Node.js 22.14.0 or later,
a GitHub-hosted runner, and `id-token: write`. Provenance is generated
automatically for a public package published from this public repository.

After publication:

```bash
npm view avel-lang version dist.integrity repository license
npm install avel-lang
npx avel
```

Record the package URL and integrity in the GitHub release notes.

## Rollback

npm versions are immutable and cannot be overwritten. If a published version
is defective:

1. deprecate it with a precise message;
2. fix the defect on a new branch;
3. publish a new patch version;
4. document both versions in the changelog.

Do not delete Git history, rewrite a published tag, or reuse a version number.
