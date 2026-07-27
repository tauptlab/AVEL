# AVEL versioning and schema freeze

The normative `avel-0.1.schema.json` contract is frozen as of 2026-07-27.
Its SHA-256 digest is stored beside the schema and enforced by the test suite.

## Compatibility rules

- Existing 0.1 records MUST continue to validate against the frozen schema.
- A change to required fields, enums, field types, identifier rules, or strict
  property handling requires AVEL 0.2 or later.
- Prose may clarify an existing rule when it does not change which records are
  valid.
- Runtime diagnostics and adapters may evolve without changing the record
  contract.
- New open-vocabulary values may be introduced through entity types, event
  types, relation predicates, participant roles, and namespaced attributes.

The checksum is a change detector, not a security signature. Updating it is an
explicit format-version decision and MUST NOT be done as part of an unrelated
implementation change.
