import type {
  AssertionDisposition,
  AssertionRecord,
  AvelRecord,
  EntityRecord,
  EventRecord,
  EvidenceRecord,
  ObservationRecord,
  RelationRecord,
  RevisionRecord,
  StreamRecord,
} from "./types.js";

export type DiagnosticSeverity = "error" | "warning";

export interface RuntimeDiagnostic {
  severity: DiagnosticSeverity;
  code: string;
  message: string;
  record_id: string;
}

export interface ProjectedObservation {
  record_id: string;
  event_time: string;
  attributes?: ObservationRecord["attributes"];
  geometry?: ObservationRecord["geometry"];
  confidence?: number;
  evidence: string[];
  disposition: AssertionDisposition;
}

export interface ProjectedRelation {
  relation_id: string;
  subject: string;
  predicate: string;
  object: string;
  phase: RelationRecord["relation"]["phase"];
  state: "active" | "ended" | "retracted" | "superseded";
  record_id: string;
  event_time: string;
  evidence: string[];
}

export interface ProjectedEvent {
  event_id: string;
  type: string;
  phase: EventRecord["event"]["phase"];
  status: "tentative" | "confirmed" | "retracted" | "superseded";
  participants: Record<string, string>;
  record_id: string;
  event_time: string;
  evidence: string[];
}

export interface AvelSnapshot {
  version: "0.1";
  record_count: number;
  streams: Record<string, StreamRecord["stream"]>;
  entities: Record<string, EntityRecord["entity"]>;
  evidence: Record<string, EvidenceRecord["evidence"]>;
  observations: Record<string, ProjectedObservation>;
  relations: Record<string, ProjectedRelation>;
  events: Record<string, ProjectedEvent>;
  assertions: Record<string, AssertionDisposition>;
  diagnostics: RuntimeDiagnostic[];
}

function diagnostic(
  severity: DiagnosticSeverity,
  code: string,
  message: string,
  recordId: string,
): RuntimeDiagnostic {
  return {
    severity,
    code,
    message,
    record_id: recordId,
  };
}

function isAssertion(record: AvelRecord): record is AssertionRecord {
  return (
    record.kind === "observe" ||
    record.kind === "relation" ||
    record.kind === "event"
  );
}

function evidenceReferences(record: AvelRecord): string[] {
  switch (record.kind) {
    case "observe":
    case "relation":
    case "event":
      return record.evidence;
    case "revise":
      return record.evidence ?? [];
    default:
      return [];
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

export class AvelRuntime {
  private readonly recordLog: AvelRecord[] = [];

  private readonly recordsById = new Map<string, AvelRecord>();
  private readonly sequenceKeys = new Set<string>();
  private readonly maxSequenceByStream = new Map<string, number>();
  private readonly streamRecords = new Map<string, StreamRecord>();
  private readonly entityRecords = new Map<string, EntityRecord>();
  private readonly evidenceRecords = new Map<string, EvidenceRecord>();
  private readonly observationsBySubject = new Map<string, ObservationRecord[]>();
  private readonly relationsById = new Map<string, RelationRecord[]>();
  private readonly eventsById = new Map<string, EventRecord[]>();
  private readonly dispositions = new Map<string, AssertionDisposition>();
  private readonly pendingRevisions = new Map<string, RevisionRecord[]>();
  private readonly storedDiagnostics: RuntimeDiagnostic[] = [];

  get records(): readonly AvelRecord[] {
    return this.recordLog;
  }

  applyAll(records: Iterable<AvelRecord>): RuntimeDiagnostic[] {
    const diagnostics: RuntimeDiagnostic[] = [];

    for (const record of records) {
      diagnostics.push(...this.apply(record));
    }

    return diagnostics;
  }

  apply(record: AvelRecord): RuntimeDiagnostic[] {
    const diagnostics: RuntimeDiagnostic[] = [];

    if (this.recordsById.has(record.record_id)) {
      const issue = diagnostic(
        "error",
        "duplicate_record_id",
        `Record ID "${record.record_id}" already exists.`,
        record.record_id,
      );
      this.storedDiagnostics.push(issue);
      return [issue];
    }

    const sequenceKey = `${record.stream_id}:${record.sequence}`;
    if (this.sequenceKeys.has(sequenceKey)) {
      const issue = diagnostic(
        "error",
        "duplicate_sequence",
        `Sequence ${record.sequence} already exists in stream "${record.stream_id}".`,
        record.record_id,
      );
      this.storedDiagnostics.push(issue);
      return [issue];
    }

    const identityIssue = this.checkDeclaredIdentity(record);
    if (identityIssue !== undefined) {
      this.storedDiagnostics.push(identityIssue);
      return [identityIssue];
    }

    const maxSequence = this.maxSequenceByStream.get(record.stream_id);
    if (maxSequence !== undefined && record.sequence < maxSequence) {
      diagnostics.push(
        diagnostic(
          "warning",
          "out_of_order",
          `Sequence ${record.sequence} arrived after ${maxSequence} in stream "${record.stream_id}".`,
          record.record_id,
        ),
      );
    }

    this.maxSequenceByStream.set(
      record.stream_id,
      Math.max(maxSequence ?? record.sequence, record.sequence),
    );
    this.sequenceKeys.add(sequenceKey);
    const acceptedRecord = deepFreeze(structuredClone(record));
    this.recordLog.push(acceptedRecord);
    this.recordsById.set(acceptedRecord.record_id, acceptedRecord);

    diagnostics.push(...this.indexRecord(acceptedRecord));
    this.storedDiagnostics.push(...diagnostics);
    return diagnostics;
  }

  getRecord(recordId: string): AvelRecord | undefined {
    return this.recordsById.get(recordId);
  }

  snapshot(): AvelSnapshot {
    return {
      version: "0.1",
      record_count: this.recordLog.length,
      streams: Object.fromEntries(
        [...this.streamRecords].map(([id, record]) => [id, record.stream]),
      ),
      entities: Object.fromEntries(
        [...this.entityRecords].map(([id, record]) => [id, record.entity]),
      ),
      evidence: Object.fromEntries(
        [...this.evidenceRecords].map(([id, record]) => [id, record.evidence]),
      ),
      observations: this.projectObservations(),
      relations: this.projectRelations(),
      events: this.projectEvents(),
      assertions: Object.fromEntries(this.dispositions),
      diagnostics: this.diagnostics(),
    };
  }

  diagnostics(): RuntimeDiagnostic[] {
    return [...this.storedDiagnostics, ...this.referenceDiagnostics()];
  }

  private checkDeclaredIdentity(
    record: AvelRecord,
  ): RuntimeDiagnostic | undefined {
    if (
      record.kind === "stream" &&
      this.streamRecords.has(record.stream_id)
    ) {
      return diagnostic(
        "error",
        "duplicate_stream_id",
        `Stream "${record.stream_id}" is already declared.`,
        record.record_id,
      );
    }

    if (
      record.kind === "entity" &&
      this.entityRecords.has(record.entity.entity_id)
    ) {
      return diagnostic(
        "error",
        "duplicate_entity_id",
        `Entity "${record.entity.entity_id}" is already declared.`,
        record.record_id,
      );
    }

    if (
      record.kind === "evidence" &&
      this.evidenceRecords.has(record.evidence.evidence_id)
    ) {
      return diagnostic(
        "error",
        "duplicate_evidence_id",
        `Evidence "${record.evidence.evidence_id}" is already declared.`,
        record.record_id,
      );
    }

    if (record.kind === "relation") {
      const first = this.relationsById
        .get(record.relation.relation_id)
        ?.at(0);
      if (
        first !== undefined &&
        (first.relation.subject !== record.relation.subject ||
          first.relation.predicate !== record.relation.predicate ||
          first.relation.object !== record.relation.object)
      ) {
        return diagnostic(
          "error",
          "relation_identity_changed",
          `Relation "${record.relation.relation_id}" changed its subject, predicate, or object.`,
          record.record_id,
        );
      }
    }

    if (record.kind === "event") {
      const first = this.eventsById.get(record.event.event_id)?.at(0);
      if (first !== undefined && first.event.type !== record.event.type) {
        return diagnostic(
          "error",
          "event_type_changed",
          `Event "${record.event.event_id}" changed type from "${first.event.type}" to "${record.event.type}".`,
          record.record_id,
        );
      }
    }

    if (record.kind === "revise") {
      const target = this.recordsById.get(record.revision.target_record_id);
      if (target !== undefined && !isAssertion(target)) {
        return diagnostic(
          "error",
          "revision_target_not_assertion",
          `Revision target "${target.record_id}" is not an observation, relation, or event.`,
          record.record_id,
        );
      }
    }

    return undefined;
  }

  private indexRecord(record: AvelRecord): RuntimeDiagnostic[] {
    switch (record.kind) {
      case "stream":
        this.streamRecords.set(record.stream_id, record);
        return this.rejectPendingRevisions(record);
      case "entity":
        this.entityRecords.set(record.entity.entity_id, record);
        return this.rejectPendingRevisions(record);
      case "evidence":
        this.evidenceRecords.set(record.evidence.evidence_id, record);
        return this.rejectPendingRevisions(record);
      case "observe":
        this.addToHistory(this.observationsBySubject, record.subject, record);
        this.dispositions.set(record.record_id, "active");
        this.applyPendingRevisions(record.record_id);
        break;
      case "relation":
        return this.indexRelation(record);
      case "event":
        return this.indexEvent(record);
      case "revise":
        return this.indexRevision(record);
    }

    return [];
  }

  private indexRelation(record: RelationRecord): RuntimeDiagnostic[] {
    const history = this.relationsById.get(record.relation.relation_id);
    const diagnostics: RuntimeDiagnostic[] = [];

    if (
      (history === undefined || history.length === 0) &&
      record.relation.phase === "end"
    ) {
      diagnostics.push(
        diagnostic(
          "warning",
          "relation_end_without_assert",
          `Relation "${record.relation.relation_id}" ended before an assertion was seen.`,
          record.record_id,
        ),
      );
    }

    this.addToHistory(
      this.relationsById,
      record.relation.relation_id,
      record,
    );
    this.dispositions.set(record.record_id, "active");
    this.applyPendingRevisions(record.record_id);
    return diagnostics;
  }

  private indexEvent(record: EventRecord): RuntimeDiagnostic[] {
    const history = this.eventsById.get(record.event.event_id);
    const diagnostics: RuntimeDiagnostic[] = [];

    if (history !== undefined && history.length > 0) {
      const last = history.at(-1);

      if (
        last !== undefined &&
        (last.event.phase === "end" || last.event.phase === "instant")
      ) {
        diagnostics.push(
          diagnostic(
            "warning",
            "event_after_terminal_phase",
            `Event "${record.event.event_id}" received "${record.event.phase}" after "${last.event.phase}".`,
            record.record_id,
          ),
        );
      }
    } else if (
      record.event.phase === "update" ||
      record.event.phase === "end"
    ) {
      diagnostics.push(
        diagnostic(
          "warning",
          "event_phase_without_start",
          `Event "${record.event.event_id}" began with phase "${record.event.phase}".`,
          record.record_id,
        ),
      );
    }

    this.addToHistory(this.eventsById, record.event.event_id, record);
    this.dispositions.set(
      record.record_id,
      record.event.status === "confirmed" ? "confirmed" : "active",
    );
    this.applyPendingRevisions(record.record_id);
    return diagnostics;
  }

  private indexRevision(record: RevisionRecord): RuntimeDiagnostic[] {
    const target = this.recordsById.get(record.revision.target_record_id);

    if (target === undefined) {
      this.addToHistory(
        this.pendingRevisions,
        record.revision.target_record_id,
        record,
      );
      return [];
    }

    if (!isAssertion(target)) {
      return [
        diagnostic(
          "error",
          "revision_target_not_assertion",
          `Revision target "${target.record_id}" is not an observation, relation, or event.`,
          record.record_id,
        ),
      ];
    }

    this.applyRevision(record);
    return [];
  }

  private rejectPendingRevisions(record: AvelRecord): RuntimeDiagnostic[] {
    const pending = this.pendingRevisions.get(record.record_id);
    if (pending === undefined) {
      return [];
    }

    this.pendingRevisions.delete(record.record_id);
    return pending.map((revision) =>
      diagnostic(
        "error",
        "revision_target_not_assertion",
        `Revision target "${record.record_id}" is not an observation, relation, or event.`,
        revision.record_id,
      ),
    );
  }

  private applyPendingRevisions(recordId: string): void {
    const pending = this.pendingRevisions.get(recordId);
    if (pending === undefined) {
      return;
    }

    for (const revision of pending) {
      this.applyRevision(revision);
    }
    this.pendingRevisions.delete(recordId);
  }

  private applyRevision(record: RevisionRecord): void {
    const { action, target_record_id: target } = record.revision;

    switch (action) {
      case "confirm":
        this.dispositions.set(target, "confirmed");
        break;
      case "retract":
        this.dispositions.set(target, "retracted");
        break;
      case "supersede":
        this.dispositions.set(target, "superseded");
        break;
    }
  }

  private addToHistory<T>(
    map: Map<string, T[]>,
    key: string,
    value: T,
  ): void {
    const history = map.get(key);
    if (history === undefined) {
      map.set(key, [value]);
    } else {
      history.push(value);
    }
  }

  private projectObservations(): Record<string, ProjectedObservation> {
    const result: Record<string, ProjectedObservation> = {};

    for (const [subject, history] of this.observationsBySubject) {
      const latest = [...history]
        .reverse()
        .find((record) => {
          const disposition = this.dispositions.get(record.record_id);
          return disposition !== "retracted" && disposition !== "superseded";
        });

      if (latest === undefined) {
        continue;
      }

      const projected: ProjectedObservation = {
        record_id: latest.record_id,
        event_time: latest.event_time,
        evidence: latest.evidence,
        disposition: this.dispositions.get(latest.record_id) ?? "active",
      };

      if (latest.attributes !== undefined) {
        projected.attributes = latest.attributes;
      }
      if (latest.geometry !== undefined) {
        projected.geometry = latest.geometry;
      }
      if (latest.confidence !== undefined) {
        projected.confidence = latest.confidence;
      }
      result[subject] = projected;
    }

    return result;
  }

  private projectRelations(): Record<string, ProjectedRelation> {
    const result: Record<string, ProjectedRelation> = {};

    for (const [relationId, history] of this.relationsById) {
      const latest = history.at(-1);
      if (latest === undefined) {
        continue;
      }

      const disposition =
        this.dispositions.get(latest.record_id) ?? "active";
      const state =
        disposition === "retracted" || disposition === "superseded"
          ? disposition
          : latest.relation.phase === "end"
            ? "ended"
            : "active";

      result[relationId] = {
        relation_id: relationId,
        subject: latest.relation.subject,
        predicate: latest.relation.predicate,
        object: latest.relation.object,
        phase: latest.relation.phase,
        state,
        record_id: latest.record_id,
        event_time: latest.event_time,
        evidence: latest.evidence,
      };
    }

    return result;
  }

  private projectEvents(): Record<string, ProjectedEvent> {
    const result: Record<string, ProjectedEvent> = {};

    for (const [eventId, history] of this.eventsById) {
      const latest = history.at(-1);
      if (latest === undefined) {
        continue;
      }

      const disposition =
        this.dispositions.get(latest.record_id) ?? "active";
      const status =
        disposition === "confirmed"
          ? "confirmed"
          : disposition === "retracted" || disposition === "superseded"
            ? disposition
            : latest.event.status;

      result[eventId] = {
        event_id: eventId,
        type: latest.event.type,
        phase: latest.event.phase,
        status,
        participants: latest.event.participants,
        record_id: latest.record_id,
        event_time: latest.event_time,
        evidence: latest.evidence,
      };
    }

    return result;
  }

  private referenceDiagnostics(): RuntimeDiagnostic[] {
    const diagnostics: RuntimeDiagnostic[] = [];

    for (const record of this.recordLog) {
      if (
        record.kind !== "stream" &&
        !this.streamRecords.has(record.stream_id)
      ) {
        diagnostics.push(
          diagnostic(
            "warning",
            "unknown_stream",
            `Stream "${record.stream_id}" has not been declared.`,
            record.record_id,
          ),
        );
      }

      for (const evidenceId of evidenceReferences(record)) {
        if (!this.evidenceRecords.has(evidenceId)) {
          diagnostics.push(
            diagnostic(
              "warning",
              "unknown_evidence",
              `Evidence "${evidenceId}" has not been declared.`,
              record.record_id,
            ),
          );
        }
      }

      for (const entityId of this.entityReferences(record)) {
        if (!this.entityRecords.has(entityId)) {
          diagnostics.push(
            diagnostic(
              "warning",
              "unknown_entity",
              `Entity "${entityId}" has not been declared.`,
              record.record_id,
            ),
          );
        }
      }

      if (record.kind === "revise") {
        if (!this.recordsById.has(record.revision.target_record_id)) {
          diagnostics.push(
            diagnostic(
              "warning",
              "unknown_revision_target",
              `Revision target "${record.revision.target_record_id}" has not arrived.`,
              record.record_id,
            ),
          );
        }

        const replacement = record.revision.replacement_record_id;
        if (replacement !== undefined) {
          const replacementRecord = this.recordsById.get(replacement);
          if (replacementRecord === undefined) {
            diagnostics.push(
              diagnostic(
                "warning",
                "unknown_replacement",
                `Replacement record "${replacement}" has not arrived.`,
                record.record_id,
              ),
            );
          } else if (!isAssertion(replacementRecord)) {
            diagnostics.push(
              diagnostic(
                "error",
                "replacement_not_assertion",
                `Replacement "${replacement}" is not an observation, relation, or event.`,
                record.record_id,
              ),
            );
          }
        }
      }
    }

    return diagnostics;
  }

  private entityReferences(record: AvelRecord): string[] {
    switch (record.kind) {
      case "observe":
        return [record.subject];
      case "relation":
        return [record.relation.subject, record.relation.object];
      case "event":
        return Object.values(record.event.participants);
      default:
        return [];
    }
  }
}
