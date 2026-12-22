export type FieldValue = string | number | boolean;
export interface FieldDefinition {
  id: string;
  name: string;
  valueType: 'string' | 'number' | 'boolean' | 'date' | 'datetime';
  required: boolean;
  defaultValue?: FieldValue;
}
export interface Versioned {
  id: string;
  createdAt: string;
  updatedAt: string;
  updatedById: string;
  deviceId: string;
  revisionId: string | null;
  deletedAt: string | null;
}
export interface NoteType extends Versioned {
  name: string;
  color: string;
  icon: string;
  referenceable: boolean;
  hierarchical: boolean;
  searchSymbol: string;
  fields: FieldDefinition[];
}
export type CheckRecurrence = 'daily' | 'weekly' | 'monthly' | 'yearly';
export type CheckOutcome = 'success' | 'failure';
export interface CheckResult {
  scheduledAt: string;
  markedAt: string;
  outcome: CheckOutcome;
}
export interface CheckSchedule {
  recurrence: CheckRecurrence;
  timeZone: string;
  anchorAt: string;
}
export interface Check extends CheckSchedule {
  /** Older records without this setting have notifications enabled. */
  notificationsEnabled?: boolean;
  results: CheckResult[];
}
export const TYPE_TASK = 'type-task';

export interface Note extends Versioned {
  typeId: string;
  timestamp: string;
  /** Start of the described interval; absent on older notes. timestamp is its end. */
  startedAt?: string;
  authorId: string;
  text: string;
  textFormat: 'plain' | 'markdown' | 'html';
  title?: string;
  parentId?: string | null;
  /** A task's own color. When absent, the task inherits its parent's color. */
  taskColor?: string;
  fieldValues: Record<string, FieldValue>;
  check?: Check;
}

export function validTaskColor(typeId: string, color: unknown): boolean {
  return (
    color === undefined ||
    (typeId === TYPE_TASK && typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color))
  );
}
export interface ChangeOperation {
  operationId: string;
  sequence: number;
  entity: 'note' | 'noteType';
  entityId: string;
  baseRevisionId: string | null;
  record: Note | NoteType;
  /** Distinguishes an explicit reset from a client that omits taskColor. */
  clearTaskColor?: true;
}
export interface LocalMeta {
  id: string;
  value: string;
}
export interface NoteReference {
  sourceId: string;
  targetId: string;
}

// The callback may only await storage operations, never network or timers.
// Both adapters commit records, derived references and queue together.
export interface LocalTransaction {
  getNote(id: string): Promise<Note | undefined>;
  listNotes(): Promise<Note[]>;
  putNote(note: Note): Promise<void>;
  listReferences(): Promise<NoteReference[]>;
  getType(id: string): Promise<NoteType | undefined>;
  listTypes(): Promise<NoteType[]>;
  putType(type: NoteType): Promise<void>;
  listOperations(): Promise<ChangeOperation[]>;
  addOperation(operation: ChangeOperation): Promise<void>;
  deleteOperation(id: string): Promise<void>;
  getMeta(id: string): Promise<string | undefined>;
  putMeta(id: string, value: string): Promise<void>;
}
export interface LocalStore {
  readonly kind: 'IndexedDB' | 'SQLite';
  transaction<T>(work: (tx: LocalTransaction) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
