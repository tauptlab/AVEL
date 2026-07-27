# Changelog

All notable changes to AVEL are documented in this file. The project follows
Semantic Versioning for the npm package and explicit versioning for the AVEL
record format.

## [Unreleased]

### Added

- AVEL-Eval 0.1 schema, evaluation engine, CLI command, and public API.
- Versioned synthetic E1 corpus with equivalent ONVIF/OpenLABEL vehicle and
  crossing-person identity scenarios.
- Quantitative gates for observation, type, bbox, time, confidence, attributes,
  evidence, identity, schema validity, diagnostics, and determinism.
- Reproducible Node.js 22 evaluation baseline and deliberate degradation tests.
- Global maximum-cardinality, maximum-weight observation matching plus track
  coverage, identity F1, ID-switch, and fragmentation diagnostics.
- Reproducible FFmpeg 8.1 H.264 experiment with decoded-pixel ground truth,
  immutable media/metadata hashes, and representation-effect measurements.
- Non-normative temporal agent view that groups effective observations by
  source frame while retaining geometry, semantics, and evidence locators.
- External real-video FFmpeg/OpenCV pilot with pinned media hash, single-review
  detector audit, exact OpenLABEL-to-AVEL fidelity checks, and reproducible
  tokenizer measurements.
- Fixed-question Codex/Claude A/B harness with structured output, model-reported
  token/cost capture, counterbalanced condition order, and checked pilot report.

## [0.1.0] - 2026-07-27

### Added

- Frozen AVEL 0.1 JSON Schema and TypeScript record types.
- JSONL parser, validator, append-only runtime, and correction semantics.
- ONVIF Analytics Scene Description object adapter.
- ASAM OpenLABEL 1.0.0 camera object adapter.
- CLI commands for validation, state inspection, conversion, benchmarking,
  and semantic comparison.
- Adapter performance and representation-size benchmark API.
- Conformance, malformed-input, identity, correction, CLI, and package tests.
- Equivalent-scene semantic comparison and reproducible benchmark baseline.
- Cross-version CI, enforced coverage thresholds, and consumer-install checks.
- Apache-2.0 licensing and guarded GitHub/npm release automation.

[Unreleased]: https://github.com/tauptlab/AVEL/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/tauptlab/AVEL/releases/tag/v0.1.0
