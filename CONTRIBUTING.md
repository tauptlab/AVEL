# Contributing to AVEL

AVEL is in its 0.1 implementation phase. Contributions should preserve the
small, evidence-grounded core rather than expand the schema speculatively.

## Development setup

Requirements:

- Node.js 22 or 24 LTS;
- npm 11 or later;
- Git; and
- FFmpeg plus ffprobe when regenerating the pixel-grounded media experiment.

```bash
git clone https://github.com/tauptlab/AVEL.git
cd AVEL
npm ci
npm test
npm run test:coverage
```

## Change workflow

1. Create a focused branch.
2. Add or update tests before changing observable behavior.
3. Run `npm test` and `npm run test:coverage`.
4. Run `npm run benchmark:compare` for adapter or runtime changes.
5. Run `npm run evaluation:run` for adapter fidelity changes.
6. Run `npm run evaluation:media` for media-grounding or tracking-evaluator
   changes.
7. Run `npm run release:check` for packaging or public API changes.
8. Explain compatibility, evaluation, and benchmark effects in the pull
   request.

## Schema compatibility

`schema/avel-0.1.schema.json` is frozen and protected by a checked-in SHA-256
digest. Do not update the schema or digest as part of an implementation change.
A change to record validity requires a new AVEL format version and an explicit
design decision. See `docs/versioning.md`.

## Adapter expectations

Adapters must:

- emit only schema-valid AVEL records;
- preserve source time and identity deterministically;
- attach every assertion to evidence;
- report unsupported or ambiguous input instead of guessing;
- keep source-specific data in namespaced attributes;
- include equivalent-scene and malformed-input tests; and
- add a gold scenario plus a deliberate degradation test for newly evaluated
  capabilities.

## Tests and performance

The test suite uses the Node.js test runner and exercises schema conformance,
runtime projection, corrections, adapters, CLI behavior, semantic equivalence,
and packed-package installation.

Performance numbers are regression evidence, not universal claims. Use the
equivalent ONVIF/OpenLABEL fixtures and record the Node.js version, operating
system, architecture, iteration count, and diagnostics with any result.

The FFmpeg experiment may be run with `AVEL_FFMPEG_DIR` pointing to a
directory containing `ffmpeg` and `ffprobe`. Review semantic metrics and hashes
separately from machine-sensitive latency before replacing its baseline.

## Reporting issues

Use GitHub Issues for reproducible bugs and feature proposals. Include the
smallest input that demonstrates the problem, the command used, expected and
actual output, AVEL version, and Node.js version.

Do not report security vulnerabilities in a public issue. Follow
`SECURITY.md`.
