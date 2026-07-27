# AVEL 0.1 Architecture

AVEL separates semantic capture from agent reasoning:

1. **Adapters** convert detector, tracker, VLM, or existing metadata output into
   AVEL records.
2. **Validator** enforces the structural contract.
3. **Runtime** projects an append-only record log into current semantic state.
4. **Agent surface** retrieves compact state and the evidence required to
   verify it.
5. **Exporters** translate AVEL into domain formats or UI overlays.

The 0.1 implementation covers steps 1 through 3 for the object-observation
subset of ONVIF Scene Description and ASAM OpenLABEL 1.0.0. It also includes a
non-normative temporal agent-view prototype for step 4. The projection is not a
new wire format: AVEL JSONL remains the append-only source of truth.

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
- complete ONVIF or OpenLABEL coverage;
- distributed stream consistency.

The current common adapter benchmark covers representation size and local
conversion, validation, and projection latency. Shared-corpus token-budget,
recall, correction, and evidence-retrieval evaluations remain future work.
