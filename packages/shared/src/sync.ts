import type { ChangeOperation, LocalStore, LocalTransaction, Note, NoteType } from './notes.js';
import { TYPE_TASK, validTaskColor } from './notes.js';
import { noteReferences } from './references.js';
import {
  TYPE_CHECK,
  checkDifferences,
  isCheckedNote,
  mergeCheckResults,
  validCheck,
  type CheckChoices,
  type CheckedNote,
} from './checks.js';

export interface ServerChange {
  sequence: number;
  entity: ChangeOperation['entity'];
  record: Note | NoteType;
}
export type PushResult =
  | { status: 'accepted'; change: ServerChange }
  | { status: 'conflict'; current: Note | NoteType | null }
  | { status: 'rejected'; message: string };
export interface ChangePage {
  changes: ServerChange[];
  cursor: string;
  hasMore: boolean;
}
export interface SyncTransport {
  push(operation: ChangeOperation): Promise<PushResult>;
  pull(cursor: string): Promise<ChangePage>;
}
export interface SyncIssue {
  id: string;
  operation: ChangeOperation;
  local: Note | NoteType;
  result: Exclude<PushResult, { status: 'accepted' }>;
}
type StoredSyncIssue = SyncIssue & { observedSequence?: number };

const issueId = (operation: ChangeOperation, result: SyncIssue['result']) =>
  JSON.stringify([
    operation.operationId,
    result.status,
    result.status === 'conflict' ? result.current?.revisionId : result.message,
  ]);

// Prototype retention policy: immutable variants, no automatic pruning or merging.
export async function readSyncIssues(tx: LocalTransaction): Promise<SyncIssue[]> {
  return readIssues(tx, 'syncIssues');
}
async function readIssues(tx: LocalTransaction, metaKey: string): Promise<StoredSyncIssue[]> {
  return JSON.parse((await tx.getMeta(metaKey)) || '[]');
}
async function retainIssue(
  tx: LocalTransaction,
  operation: ChangeOperation,
  result: SyncIssue['result'],
  metaKey = 'syncIssues',
  observedSequence?: number,
) {
  const issues = await readIssues(tx, metaKey);
  const id = issueId(operation, result);
  if (issues.some((issue) => issue.id === id)) return;
  const local =
    operation.entity === 'note'
      ? await tx.getNote(operation.entityId)
      : await tx.getType(operation.entityId);
  issues.push({
    id,
    operation,
    local: local ?? operation.record,
    result,
    ...(observedSequence === undefined ? {} : { observedSequence }),
  });
  await tx.putMeta(metaKey, JSON.stringify(issues));
}
const key = (entity: ChangeOperation['entity'], id: string) => `${entity}:${id}`;
const sameEntity = (op: ChangeOperation, entity: ChangeOperation['entity'], id: string) =>
  op.entity === entity && op.entityId === id;
async function put(
  tx: LocalTransaction,
  entity: ChangeOperation['entity'],
  record: Note | NoteType,
) {
  if (entity === 'note') await tx.putNote(record as Note);
  else await tx.putType(record as NoteType);
}

export type ConflictResolution = 'local' | 'server';
export type CheckResolution = {
  settings: ConflictResolution;
  outcomes: CheckChoices;
  expectedLocal: Note;
};

interface RevisionChain {
  bases: (string | null)[];
  revision: string | null;
  createdAt: string;
}

async function clearQueuedOperation(tx: LocalTransaction, operationId: string) {
  await tx.deleteOperation(operationId);
  await tx.putMeta(`sending:${operationId}`, '');
  await tx.putMeta(`observed:${operationId}`, '');
}

function createUuid(): string {
  // getRandomValues is also available on HTTP LAN origins, unlike randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function replaceCheckQueue(
  tx: LocalTransaction,
  local: CheckedNote,
  server: CheckedNote,
  resolved: CheckedNote,
  pending: ChangeOperation[],
): Promise<ChangeOperation | undefined> {
  const entityKey = key('note', local.id);
  for (const operation of pending) await clearQueuedOperation(tx, operation.operationId);
  await tx.putMeta(`problem:${entityKey}`, '');
  await tx.putMeta(`chain:${entityKey}`, '');
  if (
    resolved.timestamp === server.timestamp &&
    !checkDifferences(resolved, server).settings &&
    JSON.stringify(resolved.check.results) === JSON.stringify(server.check.results)
  ) {
    await tx.putNote(server);
    return;
  }
  const record: Note = {
    ...resolved,
    createdAt: server.createdAt,
    updatedAt: new Date().toISOString(),
    updatedById: local.updatedById,
    deviceId: local.deviceId,
    revisionId: server.revisionId,
  };
  const operation: ChangeOperation = {
    ...pending[0],
    operationId: createUuid(),
    record,
    baseRevisionId: server.revisionId,
  };
  await tx.putNote(record);
  await tx.addOperation(operation);
  return operation;
}

/**
 * Resolves an active conflict locally:
 * - 'local' rebases the entity's pending queue onto the newest known server revision.
 * - 'server' drops the entity's pending operations and replaces the local record.
 */
export async function resolveSyncConflict(
  store: LocalStore,
  id: string,
  resolution: ConflictResolution | CheckResolution,
): Promise<void> {
  await store.transaction(async (tx) => {
    const issues = await readSyncIssues(tx);
    const issue = issues.find((item) => item.id === id);
    if (!issue) throw new Error('Конфликт не найден.');
    if (issue.result.status !== 'conflict' && resolution !== 'server')
      throw new Error('Этот случай не является конфликтом версий.');
    const { entity, entityId, operationId } = issue.operation;
    const entityKey = key(entity, entityId);
    const pending = (await tx.listOperations())
      .filter((op) => sameEntity(op, entity, entityId))
      .sort((a, b) => a.sequence - b.sequence);
    if (!pending.some((op) => op.operationId === operationId))
      throw new Error('Этот конфликт уже разрешён.');
    const problem = await tx.getMeta(`problem:${entityKey}`);
    const latest = problem ? (JSON.parse(problem) as SyncIssue['result']) : issue.result;
    const server =
      latest.status === 'conflict'
        ? latest.current
        : issue.result.status === 'conflict'
          ? issue.result.current
          : null;
    const local = entity === 'note' ? await tx.getNote(entityId) : undefined;
    const remote = entity === 'note' ? (server as Note | null) : null;
    if (isCheckedNote(local) && !local.deletedAt && isCheckedNote(remote) && !remote.deletedAt) {
      if (typeof resolution === 'string')
        throw new Error('Выберите результаты для спорных сроков проверки.');
      if (
        issue.result.status !== 'conflict' ||
        issue.result.current?.revisionId !== remote.revisionId ||
        JSON.stringify(local) !== JSON.stringify(resolution.expectedLocal)
      )
        throw new Error('Варианты проверки изменились. Проверьте результаты и выберите заново.');
      const differences = checkDifferences(local, remote);
      for (const row of differences.results) {
        const choice = resolution.outcomes[row.local.scheduledAt];
        if (choice !== row.local.outcome && choice !== row.server.outcome)
          throw new Error('Выберите результат для каждого спорного срока.');
      }
      const preferred = resolution.settings === 'local' ? local : remote;
      const resolved = mergeCheckResults(preferred, local, remote, resolution.outcomes);
      await replaceCheckQueue(tx, local, remote, resolved, pending);
      return;
    }
    if (typeof resolution !== 'string') throw new Error('Конфликт проверки изменился.');
    if (resolution === 'server') {
      if (!server)
        throw new Error(
          issue.result.status === 'conflict'
            ? 'На сервере нет этой записи. Выберите локальную копию.'
            : 'Для этого отказа нет сохранённой серверной версии.',
        );
      // Discarded local edits/deletions also queued technical history entries and tombstones.
      const localEdits = new Set(
        pending
          .filter((op) => op.record.deletedAt === null)
          .map((op) => `${op.record.deviceId}:${op.record.updatedAt}`),
      );
      const cascadedDeletions = new Set(
        pending
          .filter((op) => op.record.deletedAt !== null)
          .map((op) => `${op.record.deviceId}:${op.record.deletedAt}`),
      );
      for (const op of pending) await clearQueuedOperation(tx, op.operationId);
      if (entity === 'note' && (localEdits.size || cascadedDeletions.size)) {
        const now = new Date().toISOString();
        const technicalOperations = (await tx.listOperations()).filter(
          (op) =>
            op.entity === 'note' &&
            (op.record as Note).typeId === 'type-technical' &&
            noteReferences({ ...(op.record as Note), deletedAt: null }).some(
              (reference) => reference.targetId === entityId,
            ),
        );
        const discardedHistory = new Set(
          technicalOperations
            .filter((op) => {
              const record = op.record as Note;
              return (
                !record.deletedAt &&
                record.revisionId === null &&
                localEdits.has(`${record.deviceId}:${record.createdAt}`)
              );
            })
            .map((op) => op.entityId),
        );
        const restored = new Set<string>();
        for (const op of technicalOperations) {
          const record = op.record as Note;
          const discard = discardedHistory.has(op.entityId);
          const undoCascade =
            !!record.deletedAt && cascadedDeletions.has(`${record.deviceId}:${record.deletedAt}`);
          if (!discard && !undoCascade) continue;
          await clearQueuedOperation(tx, op.operationId);
          if (restored.has(op.entityId)) continue;
          restored.add(op.entityId);
          const technical = (await tx.getNote(op.entityId)) ?? record;
          const technicalKey = key('note', op.entityId);
          const baseline = await tx.getMeta(`cascadeBase:${technicalKey}`);
          const technicalProblem = await tx.getMeta(`problem:${technicalKey}`);
          const observed = technicalProblem
            ? (JSON.parse(technicalProblem) as SyncIssue['result'])
            : undefined;
          const remote = observed?.status === 'conflict' ? observed.current : undefined;
          if (discard) {
            // A later cascade must not resurrect history of an edit we just discarded.
            await tx.putNote({ ...technical, deletedAt: now, updatedAt: now });
          } else if (baseline || remote) {
            await tx.putNote(baseline ? JSON.parse(baseline) : (remote as Note));
          } else if (!server.deletedAt) {
            // Compatibility with cascades queued before baseline snapshots were introduced.
            await tx.putNote({ ...technical, deletedAt: null });
          }
          await tx.putMeta(`cascadeBase:${technicalKey}`, '');
          await tx.putMeta(`problem:${technicalKey}`, '');
        }
      }
      await tx.putMeta(`problem:${entityKey}`, '');
      await tx.putMeta(`chain:${entityKey}`, '');
      await put(tx, entity, structuredClone(server));
      return;
    }

    const current = entity === 'note' ? local : await tx.getType(entityId);
    const priorChain = await tx.getMeta(`chain:${entityKey}`);
    const chain = priorChain ? (JSON.parse(priorChain) as RevisionChain) : undefined;
    const revisionId = server?.revisionId ?? null;
    const createdAt =
      server?.createdAt ?? current?.createdAt ?? chain?.createdAt ?? pending[0].record.createdAt;
    const bases = [
      ...new Set([...(chain?.bases ?? []), ...pending.map((op) => op.baseRevisionId), revisionId]),
    ];
    const nextChain: RevisionChain = { bases, revision: revisionId, createdAt };
    await tx.putMeta(`chain:${entityKey}`, JSON.stringify(nextChain));
    // The server stores receipts by operationId, so the rejected request needs a fresh ID.
    const blocked = pending.find((op) => op.operationId === operationId)!;
    await clearQueuedOperation(tx, operationId);
    await tx.addOperation({
      ...blocked,
      operationId: createUuid(),
      baseRevisionId: revisionId,
      record: { ...blocked.record, createdAt, revisionId },
    });
    for (const op of pending) {
      if (op.operationId !== operationId) await tx.putMeta(`sending:${op.operationId}`, '');
    }
    if (current) await put(tx, entity, { ...current, createdAt, revisionId });
  });
}

// Default type additions can also be created by a data migration later in the queue.
// Later edits and custom records always go through the normal revision check.
function equivalentSeed(op: ChangeOperation, change: ServerChange) {
  const ids = [
    'type-note',
    'type-user',
    'type-task',
    'type-technical',
    'user-demo',
    'task-demo',
    'note-demo',
  ];
  const addedType =
    op.entity === 'noteType' &&
    ['type-person', 'type-tag', 'type-contact', 'type-firm', 'type-page', TYPE_CHECK].includes(
      op.entityId,
    );
  const originalSeed = op.sequence === ids.indexOf(op.entityId) + 1;
  if ((!addedType && !originalSeed) || op.baseRevisionId !== null) return false;
  const content = (record: Note | NoteType) => {
    const {
      createdAt: _c,
      updatedAt: _u,
      deviceId: _d,
      revisionId: _r,
      timestamp: _t,
      ...rest
    } = record as Note;
    return JSON.stringify(Object.entries(rest).sort(([a], [b]) => a.localeCompare(b)));
  };
  return content(op.record) === content(change.record);
}

const runningStores = new WeakSet<LocalStore>();
export class SyncClient {
  constructor(
    private readonly store: LocalStore,
    private readonly transport: SyncTransport,
  ) {}

  async run() {
    if (runningStores.has(this.store)) throw new Error('Обмен уже выполняется.');
    runningStores.add(this.store);
    try {
      await this.pull();
      // Bound this run to the queue visible now; edits during sending wait for the next run.
      const queue = (await this.store.transaction((tx) => tx.listOperations())).sort(
        (a, b) => a.sequence - b.sequence,
      );
      const retriedChecks = new Set<string>();
      for (let index = 0; index < queue.length; index++) {
        const queued = queue[index];
        const operation = await this.store.transaction(async (tx) => {
          if (
            queued.entity === 'note' &&
            isCheckedNote(queued.record as Note) &&
            !(await tx.listOperations()).some((op) => op.operationId === queued.operationId)
          )
            return;
          const saved = await tx.getMeta(`sending:${queued.operationId}`);
          if (saved) return JSON.parse(saved) as ChangeOperation;
          const chain = await tx.getMeta(`chain:${key(queued.entity, queued.entityId)}`);
          const base = chain
            ? (JSON.parse(chain) as {
                bases: (string | null)[];
                revision: string;
                createdAt: string;
              })
            : undefined;
          const baseRevisionId =
            base && base.bases.includes(queued.baseRevisionId)
              ? base.revision
              : queued.baseRevisionId;
          const sending = {
            ...queued,
            baseRevisionId,
            record: {
              ...queued.record,
              createdAt: base?.createdAt ?? queued.record.createdAt,
              revisionId: baseRevisionId,
            },
          };
          await tx.putMeta(`sending:${queued.operationId}`, JSON.stringify(sending));
          return sending;
        });
        if (!operation) continue;
        const result = await this.transport.push(operation);
        if (result.status !== 'accepted') {
          const checkConflict =
            result.status === 'conflict' &&
            queued.entity === 'note' &&
            isCheckedNote(queued.record as Note);
          // The initial pull can predate a new conflict, and a replayed receipt can
          // predate that pull. Refresh the journal before choosing a server revision.
          if (checkConflict) await this.pull();
          if (checkConflict && !retriedChecks.has(queued.entityId)) {
            const merged = await this.store.transaction(async (tx) => {
              const local = await tx.getNote(queued.entityId);
              const problem = await tx.getMeta(`problem:${key('note', queued.entityId)}`);
              const observed = problem ? (JSON.parse(problem) as SyncIssue['result']) : undefined;
              const server = (
                observed?.status === 'conflict' ? observed.current : result.current
              ) as Note | null;
              if (
                !isCheckedNote(local) ||
                local.deletedAt ||
                !isCheckedNote(server) ||
                server.deletedAt
              )
                return;
              const differences = checkDifferences(local, server);
              if (differences.settings || differences.results.length) return;
              const pending = (await tx.listOperations())
                .filter((op) => sameEntity(op, 'note', queued.entityId))
                .sort((a, b) => a.sequence - b.sequence);
              if (!pending.some((op) => op.operationId === queued.operationId)) return;
              return {
                retry: await replaceCheckQueue(
                  tx,
                  local,
                  server,
                  mergeCheckResults(server, local, server, {}),
                  pending,
                ),
              };
            });
            if (merged) {
              retriedChecks.add(queued.entityId);
              if (merged.retry) queue.splice(index + 1, 0, merged.retry);
              continue;
            }
          }
          await this.store.transaction(async (tx) => {
            const observedKey = `observed:${operation.operationId}`;
            const staged = await readIssues(tx, observedKey);
            if (staged.length) {
              const issues = await readSyncIssues(tx);
              for (const { observedSequence: _sequence, ...issue } of staged) {
                if (!issues.some((saved) => saved.id === issue.id))
                  issues.push({ ...issue, operation });
              }
              await tx.putMeta('syncIssues', JSON.stringify(issues));
              await tx.putMeta(observedKey, '');
            }
            await retainIssue(tx, operation, result);
            const problemKey = `problem:${key(queued.entity, queued.entityId)}`;
            const observed = await tx.getMeta(problemKey);
            // A replayed conflict receipt can predate the latest pull. Keep both variants.
            if (observed) {
              const latest = JSON.parse(observed) as SyncIssue['result'];
              await retainIssue(tx, operation, latest);
            }
            if (!observed) await tx.putMeta(problemKey, JSON.stringify(result));
          });
          throw new Error(
            result.status === 'conflict'
              ? 'Конфликт версий. Варианты и очередь сохранены. Откройте «Настройки → Активные конфликты».'
              : result.message,
          );
        }
        await this.store.transaction(async (tx) => {
          const entityKey = key(queued.entity, queued.entityId);
          const change = result.change;
          if (
            change.entity !== queued.entity ||
            change.record.id !== queued.entityId ||
            !change.record.revisionId
          )
            throw new Error('Сервер подтвердил другую запись.');
          await tx.deleteOperation(queued.operationId);
          await tx.putMeta(`sending:${queued.operationId}`, '');
          const observed = Number((await tx.getMeta(`seen:${entityKey}`)) ?? '0');
          const problem = await tx.getMeta(`problem:${entityKey}`);
          const remote =
            observed > change.sequence && problem
              ? (JSON.parse(problem) as { current?: Note | NoteType }).current
              : undefined;
          await tx.putMeta(`seen:${entityKey}`, String(Math.max(observed, change.sequence)));
          const priorChain = await tx.getMeta(`chain:${entityKey}`);
          const bases: (string | null)[] = priorChain ? JSON.parse(priorChain).bases : [];
          await tx.putMeta(
            `chain:${entityKey}`,
            JSON.stringify({
              bases: [
                ...new Set([
                  ...bases,
                  queued.baseRevisionId,
                  operation.baseRevisionId,
                  change.record.revisionId,
                ]),
              ],
              revision: change.record.revisionId,
              createdAt: change.record.createdAt,
            }),
          );
          const pendingOperations = (await tx.listOperations())
            .filter((op) => sameEntity(op, queued.entity, queued.entityId))
            .sort((a, b) => a.sequence - b.sequence);
          const pending = pendingOperations.length > 0;
          const cascadeKey = `cascadeBase:${entityKey}`;
          if (await tx.getMeta(cascadeKey))
            await tx.putMeta(cascadeKey, pending ? JSON.stringify(remote ?? change.record) : '');
          if (pending && remote) {
            // Later remote revisions can still conflict with the next local edit.
            const next = pendingOperations[0];
            const nextKey = `observed:${next.operationId}`;
            const variants = await readIssues(tx, nextKey);
            for (const issue of await readIssues(tx, `observed:${queued.operationId}`)) {
              if ((issue.observedSequence ?? 0) <= change.sequence) continue;
              const id = issueId(next, issue.result);
              if (!variants.some((saved) => saved.id === id))
                variants.push({ ...issue, id, operation: next });
            }
            if (variants.length) await tx.putMeta(nextKey, JSON.stringify(variants));
          }
          await tx.putMeta(`observed:${queued.operationId}`, '');
          const current =
            queued.entity === 'note'
              ? await tx.getNote(queued.entityId)
              : await tx.getType(queued.entityId);
          await put(
            tx,
            queued.entity,
            pending && current
              ? {
                  ...current,
                  createdAt: change.record.createdAt,
                  revisionId: change.record.revisionId,
                }
              : (remote ?? change.record),
          );
          if (!pending || !remote) await tx.putMeta(`problem:${entityKey}`, '');
          if (!pending && remote) await tx.putMeta(`chain:${entityKey}`, '');
        });
      }
      await this.pull();
      await this.store.transaction((tx) => tx.putMeta('lastSync', new Date().toISOString()));
    } finally {
      runningStores.delete(this.store);
    }
  }

  private async pull() {
    let more = true;
    while (more) {
      const cursor = await this.store.transaction(
        async (tx) => (await tx.getMeta('syncCursor')) ?? '0',
      );
      const page = await this.transport.pull(cursor);
      if (
        !/^\d+$/.test(page.cursor) ||
        !Number.isSafeInteger(Number(page.cursor)) ||
        page.changes.some(
          (change, index) =>
            change.sequence <= Number(index ? page.changes[index - 1].sequence : cursor) ||
            change.sequence > Number(page.cursor),
        ) ||
        Number(page.cursor) !== Number(page.changes.at(-1)?.sequence ?? cursor) ||
        Number(page.cursor) < Number(cursor) ||
        (page.hasMore && Number(page.cursor) <= Number(cursor))
      )
        throw new Error('Сервер вернул неверную позицию чтения.');
      await this.store.transaction(async (tx) => {
        for (const change of page.changes) {
          const entityKey = key(change.entity, change.record.id);
          if (change.sequence <= Number((await tx.getMeta(`seen:${entityKey}`)) ?? '0')) continue;
          const cascadeKey = `cascadeBase:${entityKey}`;
          if (await tx.getMeta(cascadeKey))
            await tx.putMeta(cascadeKey, JSON.stringify(change.record));
          let pending = (await tx.listOperations()).filter((op) =>
            sameEntity(op, change.entity, change.record.id),
          );
          const first = pending.sort((a, b) => a.sequence - b.sequence)[0];
          if (
            first &&
            !(await tx.getMeta(`sending:${first.operationId}`)) &&
            equivalentSeed(first, change)
          ) {
            await tx.deleteOperation(first.operationId);
            await tx.putMeta(
              `chain:${entityKey}`,
              JSON.stringify({
                bases: [null, change.record.revisionId],
                revision: change.record.revisionId,
                createdAt: change.record.createdAt,
              }),
            );
            pending = pending.filter((op) => op.operationId !== first.operationId);
            if (pending.length) {
              const current =
                change.entity === 'note'
                  ? await tx.getNote(change.record.id)
                  : await tx.getType(change.record.id);
              if (current)
                await put(tx, change.entity, {
                  ...current,
                  createdAt: change.record.createdAt,
                  revisionId: change.record.revisionId,
                });
            }
          }
          if (pending.length) {
            const result = { status: 'conflict' as const, current: change.record };
            const pendingFirst = pending[0];
            const issues = await readSyncIssues(tx);
            const sending = await tx.getMeta(`sending:${pendingFirst.operationId}`);
            const confirmed = issues.some(
              (issue) => issue.operation.operationId === pendingFirst.operationId,
            );
            // A pending request may already be accepted with its response lost.
            // Stage every observed variant with the cursor until its outcome is known.
            await retainIssue(
              tx,
              sending ? JSON.parse(sending) : pendingFirst,
              result,
              confirmed ? 'syncIssues' : `observed:${pendingFirst.operationId}`,
              confirmed ? undefined : change.sequence,
            );
            await tx.putMeta(`problem:${entityKey}`, JSON.stringify(result));
          } else {
            await put(tx, change.entity, change.record);
            if (!first) await tx.putMeta(`chain:${entityKey}`, '');
          }
          await tx.putMeta(`seen:${entityKey}`, String(change.sequence));
        }
        // The page, derived indexes and its cursor commit together.
        await tx.putMeta('syncCursor', page.cursor);
      });
      more = page.hasMore;
    }
  }
}

export function isOperation(value: unknown): value is ChangeOperation {
  if (!value || typeof value !== 'object') return false;
  const op = value as ChangeOperation;
  if (
    !['note', 'noteType'].includes(op.entity) ||
    typeof op.operationId !== 'string' ||
    !op.operationId ||
    typeof op.entityId !== 'string' ||
    !op.entityId ||
    !Number.isSafeInteger(op.sequence) ||
    op.sequence < 1 ||
    !(op.baseRevisionId === null || typeof op.baseRevisionId === 'string')
  )
    return false;
  return (
    isRecord(op.record, op.entity) &&
    op.record.id === op.entityId &&
    op.record.revisionId === op.baseRevisionId &&
    (op.clearTaskColor === undefined ||
      (op.clearTaskColor === true &&
        op.entity === 'note' &&
        'typeId' in op.record &&
        op.record.typeId === TYPE_TASK &&
        op.record.taskColor === undefined &&
        !op.record.deletedAt))
  );
}
export function isRecord(
  value: unknown,
  entity: ChangeOperation['entity'],
): value is Note | NoteType {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Note & NoteType;
  if (
    !['id', 'createdAt', 'updatedAt', 'updatedById', 'deviceId'].every(
      (k) =>
        typeof (value as Record<string, unknown>)[k] === 'string' &&
        !!(value as Record<string, unknown>)[k],
    ) ||
    ![r.createdAt, r.updatedAt].every((v) => Number.isFinite(Date.parse(v))) ||
    !(r.revisionId === null || typeof r.revisionId === 'string') ||
    !(
      r.deletedAt === null ||
      (typeof r.deletedAt === 'string' && Number.isFinite(Date.parse(r.deletedAt)))
    )
  )
    return false;
  if (entity === 'note')
    return (
      typeof r.typeId === 'string' &&
      validTaskColor(r.typeId, r.taskColor) &&
      typeof r.authorId === 'string' &&
      typeof r.timestamp === 'string' &&
      Number.isFinite(Date.parse(r.timestamp)) &&
      (r.startedAt === undefined ||
        (typeof r.startedAt === 'string' &&
          Number.isFinite(Date.parse(r.startedAt)) &&
          Date.parse(r.startedAt) <= Date.parse(r.timestamp))) &&
      typeof r.text === 'string' &&
      ['plain', 'markdown', 'html'].includes(r.textFormat) &&
      !!r.fieldValues &&
      typeof r.fieldValues === 'object' &&
      !Array.isArray(r.fieldValues) &&
      validCheck(r as unknown as Note) &&
      (r.title === undefined || typeof r.title === 'string') &&
      (r.parentId === undefined || r.parentId === null || typeof r.parentId === 'string')
    );
  return (
    typeof r.name === 'string' &&
    !!r.name.trim() &&
    typeof r.color === 'string' &&
    /^#[0-9a-f]{6}$/i.test(r.color) &&
    typeof r.icon === 'string' &&
    typeof r.referenceable === 'boolean' &&
    typeof r.hierarchical === 'boolean' &&
    typeof r.searchSymbol === 'string' &&
    Array.isArray(r.fields) &&
    r.fields.every(
      (f) =>
        f &&
        typeof f.id === 'string' &&
        typeof f.name === 'string' &&
        typeof f.required === 'boolean' &&
        ['string', 'number', 'boolean', 'date', 'datetime'].includes(f.valueType),
    )
  );
}
