import type {
  ChangeOperation,
  CheckOutcome,
  CheckSchedule,
  FieldDefinition,
  FieldValue,
  LocalStore,
  LocalTransaction,
  Note,
  NoteType,
  Versioned,
} from './notes.js';
import { TYPE_TASK, validTaskColor } from './notes.js';
import { readSyncIssues } from './sync.js';
import { parseReferences } from './references.js';
import { csvToNotes } from './csv.js';
import {
  TYPE_CHECK,
  checkDifferences,
  isCheckOutcome,
  isCheckedNote,
  mergeCheckResults,
  nextCheckAt,
  validCheck,
} from './checks.js';

export { TYPE_CHECK, checkDifferences, isCheckedNote, validCheck } from './checks.js';
export { TYPE_TASK } from './notes.js';

export const TYPE_NOTE = 'type-note';
export const TYPE_USER = 'type-user';
export const TYPE_PAGE = 'type-page';
export const TYPE_TECHNICAL = 'type-technical';
export const DEMO_USER = 'user-demo';
export type NoteInput = Pick<Note, 'typeId' | 'text' | 'textFormat'> &
  Partial<Pick<Note, 'title' | 'timestamp' | 'startedAt' | 'parentId' | 'fieldValues'>> & {
    taskColor?: string | null;
    checkSchedule?: Pick<CheckSchedule, 'recurrence' | 'timeZone'>;
    checkNotificationsEnabled?: boolean;
  };
export type TypeInput = Pick<
  NoteType,
  'name' | 'color' | 'icon' | 'referenceable' | 'hierarchical' | 'searchSymbol' | 'fields'
>;
export interface CsvImportResult {
  added: number;
  updated: number;
  unchanged: number;
}

const additionalTypes: (TypeInput & { id: string; sinceVersion: number })[] = [
  {
    sinceVersion: 2,
    id: 'type-person',
    name: 'person',
    color: '#e8f4fd',
    icon: '👤',
    referenceable: true,
    hierarchical: false,
    searchSymbol: '@',
    fields: [],
  },
  {
    sinceVersion: 2,
    id: 'type-tag',
    name: 'tag',
    color: '#e8f5e9',
    icon: '🏷',
    referenceable: true,
    hierarchical: true,
    searchSymbol: '#',
    fields: [],
  },
  {
    sinceVersion: 2,
    id: 'type-contact',
    name: 'contact',
    color: '#f3e5f5',
    icon: '📇',
    referenceable: true,
    hierarchical: false,
    searchSymbol: '@',
    fields: [],
  },
  {
    sinceVersion: 3,
    id: 'type-firm',
    name: 'firm',
    color: '#e3f2fd',
    icon: '🏢',
    referenceable: true,
    hierarchical: true,
    searchSymbol: '^',
    fields: [],
  },
  {
    sinceVersion: 4,
    id: TYPE_PAGE,
    name: 'page',
    color: '#e8eaf6',
    icon: '📄',
    referenceable: true,
    hierarchical: false,
    searchSymbol: '~',
    fields: [],
  },
  {
    sinceVersion: 5,
    id: TYPE_CHECK,
    name: 'check',
    color: '#dff4ed',
    icon: '✓',
    referenceable: true,
    hierarchical: false,
    searchSymbol: '%',
    fields: [],
  },
];

const fail = (message: string): never => {
  throw new Error(message);
};
function noteSnapshot(note: Note | undefined) {
  if (!note) return '';
  const byKey = ([a]: [string, unknown], [b]: [string, unknown]) => a.localeCompare(b);
  return JSON.stringify(
    Object.entries({
      ...note,
      fieldValues: Object.entries(note.fieldValues).sort(byKey),
    })
      .filter(([, value]) => value !== undefined)
      .sort(byKey),
  );
}

function sameNoteContent(a: Note, b: Note): boolean {
  const byKey = ([a]: [string, unknown], [b]: [string, unknown]) => a.localeCompare(b);
  const content = (note: Note) =>
    JSON.stringify(
      Object.entries({
        typeId: note.typeId,
        title: note.title ?? null,
        text: note.text,
        textFormat: note.textFormat,
        timestamp: note.timestamp,
        startedAt: note.startedAt ?? null,
        authorId: note.authorId,
        parentId: note.parentId ?? null,
        taskColor: note.taskColor ?? null,
        check: note.check ?? null,
        fieldValues: Object.entries(note.fieldValues).sort(byKey),
      }).sort(byKey),
    );
  return content(a) === content(b);
}

// Dependencies must also hold for each intermediate state sent to the server.
function orderForImport(imported: Note[], previousById: ReadonlyMap<string, Note>): Note[] {
  const pending = new Map(imported.map((note) => [note.id, note]));
  const titleOwners = new Map(
    [...previousById.values()]
      .filter((note) => !note.deletedAt && note.title)
      .map((note) => [note.title!, note.id]),
  );
  const visiting = new Set<string>();
  const ordered: Note[] = [];
  const visit = (note: Note) => {
    if (!pending.has(note.id)) return;
    if (visiting.has(note.id))
      fail(
        'Импорт содержит циклические зависимости. Переименуйте записи поэтапно и повторите импорт.',
      );
    visiting.add(note.id);
    const titleOwner = note.title ? titleOwners.get(note.title) : undefined;
    for (const depId of [
      previousById.has(note.authorId) ? undefined : note.authorId,
      previousById.get(note.id)?.parentId === note.parentId ? undefined : note.parentId,
      titleOwner !== note.id ? titleOwner : undefined,
    ]) {
      const dependency = depId ? pending.get(depId) : undefined;
      if (dependency) visit(dependency);
    }
    visiting.delete(note.id);
    pending.delete(note.id);
    ordered.push(note);
  };
  for (const note of imported) visit(note);
  return ordered;
}
function validDate(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
function validTime(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    validDate(value.slice(0, 10)) &&
    !Number.isNaN(Date.parse(value))
  );
}
function matches(field: FieldDefinition, value: FieldValue) {
  switch (field.valueType) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'date':
      return typeof value === 'string' && validDate(value);
    case 'datetime':
      return typeof value === 'string' && validTime(value);
    default:
      return false;
  }
}
function localNow(now: Date, dateOnly = false) {
  const offset = -now.getTimezoneOffset();
  const pad = (n: number) => String(n).padStart(2, '0');
  const local = new Date(now.getTime() + offset * 60_000).toISOString();
  return dateOnly
    ? local.slice(0, 10)
    : `${local.slice(0, -1)}${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
}

function hasIsoDateSuffix(title: string) {
  const match = / (\d{4}-\d{2}-\d{2})$/.exec(title);
  return match !== null && validDate(match[1]);
}

function createUuid(): string {
  // getRandomValues is also available on HTTP LAN origins, unlike randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Latest completed note on the end's local day; planned notes never move the start forward. */
export function defaultNoteStart(notes: Note[], end: string): string {
  const finish = new Date(end);
  const day = new Date(finish.getFullYear(), finish.getMonth(), finish.getDate()).getTime();
  const latest = notes
    .filter((note) => !note.deletedAt && note.typeId === TYPE_NOTE)
    .map((note) => Date.parse(note.timestamp))
    .filter((time) => time >= day && time <= finish.getTime())
    .sort((a, b) => b - a)[0];
  return latest === undefined ? end : new Date(latest).toISOString();
}

export class LocalNotes {
  constructor(
    readonly store: LocalStore,
    private readonly uuid = createUuid,
    private readonly clock = () => new Date(),
  ) {}

  private async stamp(tx: LocalTransaction, previous?: Versioned): Promise<Omit<Versioned, 'id'>> {
    const deviceId = (await tx.getMeta('deviceId')) ?? fail('Хранилище не инициализировано.');
    const now = this.clock().toISOString();
    return {
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
      updatedById: DEMO_USER,
      deviceId,
      revisionId: previous?.revisionId ?? null,
      deletedAt: null,
    };
  }

  private async queue(
    tx: LocalTransaction,
    entity: ChangeOperation['entity'],
    record: Note | NoteType,
    clearTaskColor = false,
  ) {
    const sequence = Number((await tx.getMeta('sequence')) ?? '0') + 1;
    await tx.putMeta('sequence', String(sequence));
    await tx.addOperation({
      operationId: this.uuid(),
      sequence,
      entity,
      entityId: record.id,
      baseRevisionId: record.revisionId,
      record: structuredClone(record),
      ...(clearTaskColor ? { clearTaskColor: true } : {}),
    });
  }

  async initialize() {
    await this.store.transaction(async (tx) => {
      if (await tx.getMeta('initialized')) {
        await this.upgradeDefaultTypes(tx);
        return;
      }
      await tx.putMeta('deviceId', this.uuid());
      const stamp = await this.stamp(tx);
      const definitions: (TypeInput & { id: string })[] = [
        {
          id: TYPE_NOTE,
          name: 'Note',
          color: '#ffffff',
          icon: '📝',
          referenceable: false,
          hierarchical: false,
          searchSymbol: '#',
          fields: [],
        },
        {
          id: TYPE_USER,
          name: 'user',
          color: '#e8f4fd',
          icon: '👤',
          referenceable: true,
          hierarchical: false,
          searchSymbol: '@',
          fields: [],
        },
        {
          id: TYPE_TASK,
          name: 'task',
          color: '#fff3cd',
          icon: '☑',
          referenceable: true,
          hierarchical: true,
          searchSymbol: '&',
          fields: [
            { id: 'field-start-date', name: 'Дата начала', valueType: 'date', required: false },
            { id: 'field-due-date', name: 'Срок', valueType: 'date', required: false },
            {
              id: 'field-closed',
              name: 'Закрыта',
              valueType: 'boolean',
              required: true,
              defaultValue: false,
            },
          ],
        },
        {
          id: TYPE_TECHNICAL,
          name: 'technical',
          color: '#eef0f3',
          icon: '⚙',
          referenceable: false,
          hierarchical: false,
          searchSymbol: '#',
          fields: [],
        },
      ];
      for (const definition of definitions) {
        const type: NoteType = { ...definition, ...stamp };
        await tx.putType(type);
        await this.queue(tx, 'noteType', type);
      }
      const notes: Note[] = [
        {
          ...stamp,
          id: DEMO_USER,
          typeId: TYPE_USER,
          title: 'Пользователь прототипа',
          authorId: DEMO_USER,
          timestamp: stamp.createdAt,
          text: 'Тестовый пользователь, без авторизации.',
          textFormat: 'plain',
          fieldValues: {},
        },
        {
          ...stamp,
          id: 'task-demo',
          typeId: TYPE_TASK,
          title: 'Проверить локальное хранение',
          parentId: null,
          authorId: DEMO_USER,
          timestamp: stamp.createdAt,
          text: 'Создайте запись без сети и откройте приложение повторно.',
          textFormat: 'plain',
          fieldValues: { 'field-closed': false },
        },
        {
          ...stamp,
          id: 'note-demo',
          typeId: TYPE_NOTE,
          authorId: DEMO_USER,
          timestamp: stamp.createdAt,
          text: 'Тестовая заметка к [[task-demo]].',
          textFormat: 'plain',
          fieldValues: {},
        },
      ];
      for (const note of notes) {
        await tx.putNote(note);
        await this.queue(tx, 'note', note);
      }
      await this.upgradeDefaultTypes(tx);
      await tx.putMeta('initialized', '1');
    });
  }

  private async upgradeDefaultTypes(tx: LocalTransaction) {
    const version = Number((await tx.getMeta('defaultTypesVersion')) ?? '1');
    if (version >= 5) return;
    const types = await tx.listTypes();
    for (const { sinceVersion, ...definition } of additionalTypes) {
      if (sinceVersion <= version) continue;
      // Keep existing user-defined types with the same name and their records.
      if (types.some((type) => type.id === definition.id || type.name === definition.name))
        continue;
      const type: NoteType = { ...structuredClone(definition), ...(await this.stamp(tx)) };
      await tx.putType(type);
      await this.queue(tx, 'noteType', type);
    }
    const task = await tx.getType(TYPE_TASK);
    if (version < 2 && task && !task.deletedAt && task.searchSymbol !== '&') {
      const updated = { ...task, ...(await this.stamp(tx, task)), searchSymbol: '&' };
      await tx.putType(updated);
      await this.queue(tx, 'noteType', updated);
    }
    await tx.putMeta('defaultTypesVersion', '5');
  }

  snapshot() {
    return this.store.transaction(async (tx) => {
      const operations = (await tx.listOperations()).sort((a, b) => a.sequence - b.sequence);
      const syncIssues = [];
      for (const issue of await readSyncIssues(tx)) {
        const problem = await tx.getMeta(
          `problem:${issue.operation.entity}:${issue.operation.entityId}`,
        );
        syncIssues.push({
          ...issue,
          currentLocal:
            issue.operation.entity === 'note'
              ? await tx.getNote(issue.operation.entityId)
              : await tx.getType(issue.operation.entityId),
          pending: operations.some((op) => op.operationId === issue.operation.operationId),
          conflicted: !!problem && JSON.parse(problem).status === 'conflict',
        });
      }
      return {
        notes: (await tx.listNotes()).filter((n) => !n.deletedAt),
        types: (await tx.listTypes()).filter((t) => !t.deletedAt),
        references: (await tx.listReferences()).sort(
          (a, b) => a.sourceId.localeCompare(b.sourceId) || a.targetId.localeCompare(b.targetId),
        ),
        operations,
        syncIssues,
        cursor: (await tx.getMeta('syncCursor')) ?? '0',
        lastSync: await tx.getMeta('lastSync'),
        deviceId: await tx.getMeta('deviceId'),
      };
    });
  }

  async saveType(input: TypeInput, id?: string): Promise<NoteType> {
    return this.store.transaction(async (tx) => {
      const previous = id ? ((await tx.getType(id)) ?? fail('Тип не найден.')) : undefined;
      if (previous?.deletedAt) fail('Тип удалён.');
      if (!input.name.trim() || !input.icon.trim() || !/^#[0-9a-f]{6}$/i.test(input.color))
        fail('Заполните название, значок и цвет типа.');
      if (input.referenceable && !input.searchSymbol.trim()) fail('Нужен символ поиска.');
      if (
        (await tx.listTypes()).some(
          (t) => !t.deletedAt && t.id !== id && t.name === input.name.trim(),
        )
      )
        fail('Название типа уже занято.');
      const ids = new Set<string>(),
        names = new Set<string>();
      for (const field of input.fields) {
        if (!field.id.trim() || !field.name.trim() || ids.has(field.id) || names.has(field.name))
          fail('ID и названия полей должны быть заполнены и уникальны.');
        if (!['string', 'number', 'boolean', 'date', 'datetime'].includes(field.valueType))
          fail('Неизвестный вид поля.');
        ids.add(field.id);
        names.add(field.name);
        if (
          field.defaultValue !== undefined &&
          !(field.defaultValue === 'now' && ['date', 'datetime'].includes(field.valueType)) &&
          !matches(field, field.defaultValue)
        )
          fail(`Неверное значение по умолчанию: ${field.name}.`);
      }
      if (previous) {
        const structuralChange =
          previous.referenceable !== input.referenceable ||
          previous.hierarchical !== input.hierarchical ||
          JSON.stringify(previous.fields) !== JSON.stringify(input.fields);
        if (structuralChange && (await tx.listNotes()).some((n) => n.typeId === id))
          fail('Изменение структуры используемого типа пока не поддерживается.');
        if (
          [TYPE_NOTE, TYPE_USER, TYPE_TECHNICAL, TYPE_PAGE, TYPE_CHECK].includes(previous.id) &&
          (structuralChange || previous.name !== input.name.trim())
        )
          fail('Структура и название встроенного типа фиксированы.');
      }
      const type: NoteType = {
        ...structuredClone(input),
        name: input.name.trim(),
        id: id ?? this.uuid(),
        ...(await this.stamp(tx, previous)),
      };
      await tx.putType(type);
      await this.queue(tx, 'noteType', type);
      return type;
    });
  }

  async saveNote(input: NoteInput, id?: string, expected?: Note): Promise<Note> {
    return this.store.transaction(async (tx) => {
      const previous = id ? ((await tx.getNote(id)) ?? fail('Запись не найдена.')) : undefined;
      if (expected && noteSnapshot(previous) !== noteSnapshot(expected))
        fail('Запись изменилась. Откройте редактирование заново.');
      if (previous?.deletedAt) fail('Запись удалена.');
      if (previous && previous.typeId !== input.typeId)
        fail('Смена типа записи пока не поддерживается.');
      const type = (await tx.getType(input.typeId)) ?? fail('Тип не найден.');
      if (type.deletedAt || type.id === TYPE_TECHNICAL)
        fail('Этот тип недоступен для ручного создания и изменения.');
      const author = await tx.getNote(DEMO_USER);
      if (!author || author.deletedAt || author.typeId !== TYPE_USER)
        fail('Тестовый пользователь недоступен.');
      if (!['plain', 'markdown', 'html'].includes(input.textFormat))
        fail('Неизвестный формат текста.');
      const noteId = id ?? this.uuid();
      const inputTitle = input.title?.trim();
      if (type.referenceable) {
        if (!inputTitle) fail('Нужен заголовок.');
      } else if (input.title !== undefined) fail('У этого типа нет заголовка.');
      if (!type.hierarchical && input.parentId !== undefined) fail('У этого типа нет родителя.');
      let parentId = input.parentId ?? null;
      const seen = new Set([noteId]);
      while (parentId) {
        if (seen.has(parentId)) fail('Цикл в дереве запрещён.');
        seen.add(parentId);
        const parent = await tx.getNote(parentId);
        if (!parent || parent.deletedAt || parent.typeId !== type.id)
          fail('Родитель должен существовать и иметь тот же тип.');
        parentId = parent!.parentId ?? null;
      }
      const fieldValues = structuredClone(input.fieldValues ?? {});
      const taskColor = input.taskColor === undefined ? previous?.taskColor : input.taskColor;
      if (!validTaskColor(type.id, taskColor ?? undefined))
        fail('Цвет проекта должен быть в формате #RRGGBB.');
      if (Object.keys(fieldValues).some((key) => !type.fields.some((f) => f.id === key)))
        fail('Неизвестное дополнительное поле.');
      for (const field of type.fields) {
        if (!previous && fieldValues[field.id] === undefined && field.defaultValue !== undefined) {
          fieldValues[field.id] =
            field.defaultValue === 'now' && ['date', 'datetime'].includes(field.valueType)
              ? localNow(this.clock(), field.valueType === 'date')
              : field.defaultValue;
        }
        const value = fieldValues[field.id];
        if (value === undefined) {
          if (field.required) fail(`Заполните поле «${field.name}».`);
        } else if (!matches(field, value) || (field.required && value === ''))
          fail(`Неверное значение поля «${field.name}».`);
      }
      const completedNow =
        type.id === TYPE_TASK &&
        fieldValues['field-closed'] === true &&
        previous?.fieldValues['field-closed'] !== true;
      const title =
        completedNow && inputTitle && !hasIsoDateSuffix(inputTitle)
          ? `${inputTitle} ${localNow(this.clock(), true)}`
          : inputTitle;
      if (type.referenceable) {
        if ((await tx.listNotes()).some((n) => !n.deletedAt && n.id !== id && n.title === title))
          fail('Заголовок уже занят.');
      }
      const stamp = await this.stamp(tx, previous);
      let timestamp = input.timestamp ?? previous?.timestamp ?? stamp.createdAt;
      if (!validTime(timestamp)) fail('Неверное время записи.');
      let check = previous?.check;
      if (type.id === TYPE_CHECK) {
        timestamp = new Date(timestamp).toISOString();
        const schedule = input.checkSchedule ?? check ?? fail('Задайте периодичность проверки.');
        check = {
          recurrence: schedule.recurrence,
          timeZone: schedule.timeZone,
          anchorAt:
            check &&
            timestamp === previous?.timestamp &&
            schedule.timeZone === check.timeZone &&
            schedule.recurrence === check.recurrence
              ? check.anchorAt
              : timestamp,
          notificationsEnabled:
            input.checkNotificationsEnabled ?? check?.notificationsEnabled ?? true,
          results: check?.results ?? [],
        };
      }
      const startedAt =
        input.startedAt ??
        previous?.startedAt ??
        (!previous && type.id === TYPE_NOTE
          ? defaultNoteStart(await tx.listNotes(), timestamp)
          : undefined);
      if (
        startedAt !== undefined &&
        (!validTime(startedAt) || Date.parse(startedAt) > Date.parse(timestamp))
      )
        fail('Начало заметки должно быть корректным временем не позже завершения.');
      const note: Note = {
        ...stamp,
        ...(startedAt === undefined ? {} : { startedAt }),
        id: noteId,
        typeId: type.id,
        authorId: previous?.authorId ?? DEMO_USER,
        timestamp,
        text: input.text,
        textFormat: input.textFormat,
        fieldValues,
        ...(taskColor ? { taskColor } : {}),
        ...(check ? { check } : {}),
        ...(type.referenceable ? { title: title! } : {}),
        ...(type.hierarchical ? { parentId: input.parentId ?? null } : {}),
      };
      if (!validCheck(note)) fail('Проверьте расписание и выберите срок без отметки.');
      await tx.putNote(note);
      await this.queue(tx, 'note', note, type.id === TYPE_TASK && input.taskColor === null);
      // Minimal history for the prototype, in the same transaction as the edit.
      if (previous && type.referenceable) {
        const changes = [
          'title',
          'text',
          'textFormat',
          'timestamp',
          'startedAt',
          'taskColor',
          'fieldValues',
        ].filter(
          (key) =>
            JSON.stringify(previous[key as keyof Note]) !== JSON.stringify(note[key as keyof Note]),
        );
        if (changes.length)
          await this.technical(
            tx,
            stamp,
            `Изменена запись [[${note.id}]]: ${changes.map((key) => `${key}: ${JSON.stringify(previous[key as keyof Note])} → ${JSON.stringify(note[key as keyof Note])}`).join('; ')}`,
          );
      }
      const oldParent = previous?.parentId ?? null,
        newParent = note.parentId ?? null;
      if (oldParent !== newParent) {
        if (oldParent)
          await this.technical(tx, stamp, `У [[${oldParent}]] удалена подзадача [[${note.id}]].`);
        if (newParent)
          await this.technical(tx, stamp, `У [[${newParent}]] добавлена подзадача [[${note.id}]].`);
      }
      return note;
    });
  }

  async markCheck(id: string, scheduledAt: string, outcome: CheckOutcome): Promise<Note> {
    return this.store.transaction(async (tx) => {
      const note = await tx.getNote(id);
      if (!isCheckedNote(note) || note.deletedAt || !isCheckOutcome(outcome))
        throw new Error('Проверка недоступна.');
      if (note.timestamp !== scheduledAt)
        fail('Срок проверки изменился. Откройте актуальную карточку.');
      const stamp = await this.stamp(tx, note);
      const results = [
        ...note.check.results,
        { scheduledAt, markedAt: stamp.updatedAt, outcome },
      ].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
      let timestamp = nextCheckAt(
        note.check,
        Math.max(Date.parse(scheduledAt), Date.parse(stamp.updatedAt)),
      );
      const marked = new Set(results.map((result) => result.scheduledAt));
      while (marked.has(timestamp)) timestamp = nextCheckAt(note.check, Date.parse(timestamp));
      const updated: Note = { ...note, ...stamp, timestamp, check: { ...note.check, results } };
      if (!validCheck(updated)) fail('Следующий срок выходит за допустимый диапазон дат.');
      await tx.putNote(updated);
      await this.queue(tx, 'note', updated);
      return updated;
    });
  }

  async createLinkedNote(
    targetId: string,
    text: string,
    period: Pick<NoteInput, 'startedAt' | 'timestamp'> = {},
  ): Promise<Note> {
    return this.store.transaction(async (tx) => {
      const target = await tx.getNote(targetId);
      const targetType = target ? await tx.getType(target.typeId) : undefined;
      if (!target || target.deletedAt || !targetType?.referenceable || targetType.deletedAt)
        fail('Запись недоступна.');
      if (!text.trim()) fail('Введите текст заметки.');
      const type = await tx.getType(TYPE_NOTE);
      if (!type || type.deletedAt || type.referenceable) fail('Тип заметки недоступен.');
      const author = await tx.getNote(DEMO_USER);
      if (!author || author.deletedAt || author.typeId !== TYPE_USER)
        fail('Тестовый пользователь недоступен.');
      const stamp = await this.stamp(tx);
      const timestamp = period.timestamp ?? stamp.createdAt;
      const startedAt = period.startedAt ?? defaultNoteStart(await tx.listNotes(), timestamp);
      if (
        !validTime(timestamp) ||
        !validTime(startedAt) ||
        Date.parse(startedAt) > Date.parse(timestamp)
      )
        fail('Начало заметки должно быть корректным временем не позже завершения.');
      const note: Note = {
        ...stamp,
        id: this.uuid(),
        typeId: TYPE_NOTE,
        startedAt,
        authorId: DEMO_USER,
        timestamp,
        text: parseReferences(text, 'plain').some(
          (part) => part.kind === 'reference' && part.targetId === targetId,
        )
          ? text
          : `${text.trimEnd()}\n[[${targetId}]]`,
        textFormat: 'plain',
        fieldValues: {},
      };
      await tx.putNote(note);
      await this.queue(tx, 'note', note);
      return note;
    });
  }

  /**
   * Imports a notesToCsv file in one transaction. New records get `revisionId = null` and
   * `baseRevisionId = null`; existing records keep their local `revisionId` and `createdAt`.
   * Unchanged records are skipped so re-importing an export does not touch the sync queue.
   */
  async importCsv(csv: string): Promise<CsvImportResult> {
    return this.store.transaction(async (tx) => {
      const types = await tx.listTypes();
      const imported = csvToNotes(csv, types);
      if (!imported.length) fail('В CSV-файле нет записей для импорта.');
      const deviceId = (await tx.getMeta('deviceId')) ?? fail('Хранилище не инициализировано.');
      const now = this.clock().toISOString();
      const existing = await tx.listNotes();
      const previousById = new Map(existing.map((note) => [note.id, note]));
      const byId = new Map(previousById);
      const typesById = new Map(types.map((type) => [type.id, type]));
      const seenIds = new Set<string>();
      for (const note of imported) {
        if (seenIds.has(note.id)) fail(`Повторяющийся ID записи в CSV: ${note.id}.`);
        seenIds.add(note.id);
        const previous = previousById.get(note.id);
        if (!validCheck(note)) fail(`Неверное расписание или журнал проверки ${note.id}.`);
        if (previous?.deletedAt)
          fail(
            `Запись ${note.id} удалена локально; восстановление через импорт не поддерживается.`,
          );
        if (previous && (previous.typeId !== note.typeId || previous.authorId !== note.authorId))
          fail(`Тип и автор записи ${note.id} неизменны.`);
        const type = typesById.get(note.typeId)!;
        if (!validTime(note.timestamp)) fail(`Неверное время записи ${note.id}.`);
        if (
          note.startedAt !== undefined &&
          (!validTime(note.startedAt) || Date.parse(note.startedAt) > Date.parse(note.timestamp))
        )
          fail(`Неверный интервал заметки ${note.id}.`);
        if (
          !Number.isFinite(Date.parse(note.createdAt)) ||
          !Number.isFinite(Date.parse(note.updatedAt))
        )
          fail(`Неверные даты создания или изменения записи ${note.id}.`);
        if (type.referenceable) {
          if (!note.title) fail(`У записи ${note.id} должен быть заголовок.`);
        } else if (note.title !== undefined) {
          fail(`У типа «${type.name}» нет заголовка (запись ${note.id}).`);
        }
        if (!type.hierarchical && note.parentId !== undefined)
          fail(`Тип «${type.name}» не поддерживает родителя (запись ${note.id}).`);
        if (Object.keys(note.fieldValues).some((key) => !type.fields.some((f) => f.id === key)))
          fail(`Неизвестное дополнительное поле у записи ${note.id}.`);
        for (const field of type.fields) {
          const value = note.fieldValues[field.id];
          if (value === undefined) {
            if (field.required) fail(`Заполните поле «${field.name}» у записи ${note.id}.`);
          } else if (!matches(field, value) || (field.required && value === '')) {
            fail(`Неверное значение поля «${field.name}» у записи ${note.id}.`);
          }
        }
        byId.set(note.id, note);
      }
      const titles = new Set<string>();
      for (const note of byId.values()) {
        if (note.deletedAt || !note.title) continue;
        if (titles.has(note.title)) fail(`Заголовок уже занят: ${note.title}.`);
        titles.add(note.title);
      }
      for (const note of imported) {
        const author = byId.get(note.authorId);
        if (
          !(note.id === DEMO_USER && note.typeId === TYPE_USER) &&
          (!author || author.deletedAt || author.typeId !== TYPE_USER)
        )
          fail(`Автор ${note.authorId} записи ${note.id} недоступен.`);
        const seen = new Set([note.id]);
        let parentId = note.parentId ?? null;
        while (parentId) {
          if (seen.has(parentId)) fail(`Цикл в дереве запрещён (запись ${note.id}).`);
          seen.add(parentId);
          const parent = byId.get(parentId);
          if (!parent || parent.deletedAt || parent.typeId !== note.typeId)
            fail(`Родитель ${parentId} записи ${note.id} должен существовать и иметь тот же тип.`);
          parentId = parent!.parentId ?? null;
        }
      }
      const result: CsvImportResult = { added: 0, updated: 0, unchanged: 0 };
      for (const candidate of orderForImport(imported, previousById)) {
        const previous = previousById.get(candidate.id);
        let importedNote = candidate;
        if (isCheckedNote(candidate) && isCheckedNote(previous)) {
          if (checkDifferences(candidate, previous).results.length)
            fail(`В CSV и на устройстве разные результаты проверки ${candidate.id} за один срок.`);
          importedNote = mergeCheckResults(candidate, candidate, previous, {});
        }
        if (previous && sameNoteContent(previous, importedNote)) {
          result.unchanged++;
          continue;
        }
        const note: Note = previous
          ? {
              ...importedNote,
              createdAt: previous.createdAt,
              updatedAt: now,
              updatedById: DEMO_USER,
              deviceId,
              revisionId: previous.revisionId,
              deletedAt: null,
            }
          : {
              ...importedNote,
              updatedById: candidate.updatedById || DEMO_USER,
              deviceId: candidate.deviceId || deviceId,
              revisionId: null,
              deletedAt: null,
            };
        await tx.putNote(note);
        await this.queue(tx, 'note', note, !!previous?.taskColor && note.taskColor === undefined);
        if (previous) result.updated++;
        else result.added++;
      }
      return result;
    });
  }

  private async noteDeletion(tx: LocalTransaction, id: string) {
    const note = (await tx.getNote(id)) ?? fail('Запись не найдена.');
    if (note.deletedAt) fail('Запись уже удалена.');
    if (id === DEMO_USER) fail('Тестовый пользователь нужен для работы прототипа.');
    const notes = (await tx.listNotes()).filter((n) => !n.deletedAt);
    if (notes.some((n) => n.parentId === id)) fail('У записи есть дочерние записи.');
    if (notes.some((n) => n.id !== id && n.authorId === id))
      fail('У записи есть авторские записи.');
    const sources = new Set(
      (await tx.listReferences()).filter((r) => r.targetId === id).map((r) => r.sourceId),
    );
    if (notes.some((n) => n.id !== id && sources.has(n.id) && n.typeId !== TYPE_TECHNICAL))
      fail('На запись есть входящие ссылки.');
    return { note, notes, sources };
  }

  async checkNoteDeletion(id: string) {
    await this.store.transaction(async (tx) => {
      await this.noteDeletion(tx, id);
    });
  }

  async mergeNotes(
    id: string,
    targetId: string,
    expected?: Note,
    expectedTarget?: Note,
  ): Promise<Note> {
    return this.store.transaction(async (tx) => {
      const source = (await tx.getNote(id)) ?? fail('Запись не найдена.');
      const target = (await tx.getNote(targetId)) ?? fail('Запись для замены не найдена.');
      if (source.deletedAt || target.deletedAt) fail('Запись удалена.');
      if (id === targetId) fail('Нельзя объединить запись с самой собой.');
      if (id === DEMO_USER) fail('Тестовый пользователь нужен для работы прототипа.');
      if (
        (expected && noteSnapshot(source) !== noteSnapshot(expected)) ||
        (expectedTarget && noteSnapshot(target) !== noteSnapshot(expectedTarget))
      )
        fail('Запись изменилась. Выберите записи для объединения заново.');
      const type = await tx.getType(source.typeId);
      if (!type || type.deletedAt || [TYPE_NOTE, TYPE_TECHNICAL, TYPE_CHECK].includes(type.id))
        fail('Этот тип недоступен для объединения.');
      if (source.typeId !== target.typeId) fail('Записи должны иметь одинаковый тип.');
      const notes = (await tx.listNotes()).filter((note) => !note.deletedAt);
      const byId = new Map(notes.map((note) => [note.id, note]));
      const seen = new Set<string>([id]);
      let ancestor: Note | undefined = target;
      while (ancestor) {
        if (seen.has(ancestor.id)) fail('Нельзя заменить запись её потомком: возникнет цикл.');
        seen.add(ancestor.id);
        ancestor = ancestor.parentId ? byId.get(ancestor.parentId) : undefined;
      }
      // Rewrite only parsed references; examples in code, escaped tokens and URLs stay literal.
      for (const note of notes) {
        if (note.id === id) continue;
        let text = note.text;
        const links = parseReferences(text, note.textFormat).filter(
          (part) => part.kind === 'reference' && part.targetId === id,
        );
        for (const part of links.reverse())
          text = `${text.slice(0, part.start)}[[${targetId}]]${text.slice(part.end)}`;
        const parentId = note.parentId === id ? targetId : note.parentId;
        const authorId = note.authorId === id ? targetId : note.authorId;
        if (text === note.text && parentId === note.parentId && authorId === note.authorId)
          continue;
        const updated: Note = {
          ...note,
          ...(await this.stamp(tx, note)),
          text,
          authorId,
          ...(parentId === undefined ? {} : { parentId }),
        };
        await tx.putNote(updated);
        await this.queue(tx, 'note', updated);
      }
      // Dependents must reach the server before the source tombstone.
      const stamp = await this.stamp(tx, source);
      const deleted = { ...source, ...stamp, deletedAt: stamp.updatedAt };
      await tx.putNote(deleted);
      await this.queue(tx, 'note', deleted);
      return (await tx.getNote(targetId))!;
    });
  }

  async deleteNote(id: string) {
    return this.store.transaction(async (tx) => {
      const { note, notes, sources } = await this.noteDeletion(tx, id);
      const stamp = await this.stamp(tx, note);
      for (const target of [
        note,
        ...notes.filter((n) => n.id !== id && n.typeId === TYPE_TECHNICAL && sources.has(n.id)),
      ]) {
        if (target.id !== id && target.typeId === TYPE_TECHNICAL)
          await tx.putMeta(`cascadeBase:note:${target.id}`, JSON.stringify(target));
        const deleted = {
          ...target,
          updatedAt: stamp.updatedAt,
          updatedById: stamp.updatedById,
          deviceId: stamp.deviceId,
          deletedAt: stamp.updatedAt,
        };
        await tx.putNote(deleted);
        await this.queue(tx, 'note', deleted);
      }
    });
  }

  private async technical(tx: LocalTransaction, stamp: Omit<Versioned, 'id'>, text: string) {
    const note: Note = {
      ...stamp,
      createdAt: stamp.updatedAt,
      revisionId: null,
      id: this.uuid(),
      typeId: TYPE_TECHNICAL,
      authorId: DEMO_USER,
      timestamp: stamp.updatedAt,
      text,
      textFormat: 'plain',
      fieldValues: {},
    };
    await tx.putNote(note);
    await this.queue(tx, 'note', note);
  }
}
