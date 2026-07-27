# AVEL 0.1 Architecture

AVEL separates semantic capture from agent reasoning:

1. **Adapters** convert detector, tracker, VLM, or existing metadata output into
   AVEL records.
2. **Validator** enforces the structural contract.
3. **Runtime** projects an append-only record log into current semantic state.
4. **Agent surface** retrieves compact state and the evidence required to
   verify it.
5. **Exporters** translate AVEL into domain formats or UI overlays.

The 0.1 implementation covers steps 2 and 3. Its first step-1 integration is an
ONVIF Scene Description object adapter.

## Evidence, state, and event layers

- The evidence layer points to frames and clips.
- The state layer consists of entities, observations, and relations.
- The event layer captures durative or instantaneous meaning and its revision
  history.

This separation lets an agent reason over compact events and descend to source
evidence only when uncertainty or policy requires it.

## Deliberate omissions

AVEL 0.1 does not include:

- model training or inference;
- a universal object/action ontology;
- video transport;
- binary encoding;
- query-conditioned summarization;
- complete ONVIF coverage and an OpenLABEL adapter;
- distributed stream consistency.

Those features should be added only after the core record model passes
token-budget, latency, recall, and correction benchmarks.
