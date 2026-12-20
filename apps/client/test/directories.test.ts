import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Note } from '@my-notes/shared/notes';
import { directoryTree, type RecordBranch } from '../src/directories.ts';
import { recordFeed } from '../src/record-feed.ts';
import { LocalNotes } from '@my-notes/shared/local-notes';
import { SyncClient } from '@my-notes/shared/sync';
import { syncFixture } from './sync-fixture.ts';

function record(id: string, title: string, extra: Partial<Note> = {}): Note {
  return {
    id,
    title,
    typeId: 'type-firm',
    text: '',
    textFormat: 'plain',
    parentId: null,
    authorId: 'user-demo',
    deviceId: 'device',
    updatedById: 'user-demo',
    createdAt: '2026-12-08T00:00:00Z',
    updatedAt: '2026-12-08T00:00:00Z',
    timestamp: '2026-12-08T00:00:00Z',
    revisionId: null,
    deletedAt: null,
    fieldValues: {},
    ...extra,
  };
}
const structure = (branches: RecordBranch[]): unknown[] =>
  branches.map(({ note, children }) => [note.id, structure(children)]);

test('people sort alphabetically and filter names without modifying records', () => {
  const notes = [
    record('b', 'Борис', { typeId: 'type-person' }),
    record('a', 'Анна', { typeId: 'type-person' }),
    record('contact', 'Алексей', { typeId: 'type-contact' }),
    record('deleted', 'Аня', { typeId: 'type-person', deletedAt: '2026-12-08T01:00:00Z' }),
  ];
  const before = structuredClone(notes);
  assert.deepEqual(structure(directoryTree(notes, ['type-person'], false, '')), [
    ['a', []],
    ['b', []],
  ]);
  assert.deepEqual(structure(directoryTree(notes, ['type-person'], false, '  АНН ')), [['a', []]]);
  assert.deepEqual(directoryTree(notes, ['type-person'], false, 'Нет такого имени'), []);
  assert.deepEqual(notes, before);
});

test('firm and tag trees sort every level and retain only matching paths through ancestors', () => {
  for (const typeId of ['type-firm', 'type-tag']) {
    const notes = [
      record('z', 'Ясень', { typeId }),
      record('root', 'Бета', { typeId }),
      record('b', 'Борисов', { typeId, parentId: 'root' }),
      record('a', 'Альфа', { typeId, parentId: 'root' }),
      record('leaf', 'Целевое подразделение', { typeId, parentId: 'b' }),
      record('other', 'Альфа', { typeId: 'unrelated' }),
    ];
    const before = structuredClone(notes);
    assert.deepEqual(structure(directoryTree(notes, [typeId], true, '')), [
      [
        'root',
        [
          ['a', []],
          ['b', [['leaf', []]]],
        ],
      ],
      ['z', []],
    ]);
    assert.deepEqual(structure(directoryTree(notes, [typeId], true, 'ЦЕЛЕВОЕ')), [
      ['root', [['b', [['leaf', []]]]]],
    ]);
    assert.deepEqual(structure(directoryTree(notes, [typeId], true, 'альфа')), [
      ['root', [['a', []]]],
    ]);
    assert.deepEqual(directoryTree(notes, [typeId], true, 'missing'), []);
    assert.deepEqual(notes, before);
  }
});

test('partial sync leaves orphan and cyclic records reachable exactly once', () => {
  const notes = [
    record('orphan', 'А', { parentId: 'missing' }),
    record('deleted', 'Б', { deletedAt: '2026-12-08T01:00:00Z' }),
    record('child', 'В', { parentId: 'deleted' }),
    record('one', 'Г', { parentId: 'two' }),
    record('two', 'Д', { parentId: 'one' }),
    record('self', 'Е', { parentId: 'self' }),
  ];
  assert.deepEqual(structure(directoryTree(notes, ['type-firm'], true, '')), [
    ['orphan', []],
    ['child', []],
    ['one', [['two', []]]],
    ['self', []],
  ]);
});

const directoryTypes = [
  { typeId: 'type-person', hierarchical: false },
  { typeId: 'type-contact', hierarchical: false },
  { typeId: 'type-firm', hierarchical: true },
  { typeId: 'type-tag', hierarchical: true },
];

for (const kind of ['IndexedDB', 'SQLite'] as const) {
  test(`${kind}: linked directory notes are atomic and survive restart and sync`, async () => {
    const fixture = await syncFixture(kind);
    let service = await fixture.open(0);
    try {
      for (const { typeId, hierarchical } of directoryTypes) {
        const target = await service.saveNote({
          typeId,
          title: typeId,
          text: '',
          textFormat: 'plain',
          ...(hierarchical ? { parentId: null } : {}),
        });
        const before = await service.snapshot();
        const failing = new LocalNotes(service.store, () => before.operations[0].operationId);
        await assert.rejects(failing.createLinkedNote(target.id, 'Откатить'));
        assert.deepEqual(await service.snapshot(), before);
        const note = await service.createLinkedNote(target.id, 'Сохранить');
        assert.equal(note.text, `Сохранить\n[[${target.id}]]`);
        if (hierarchical) {
          const child = await service.saveNote({
            typeId,
            title: `${typeId}-child`,
            parentId: target.id,
            text: '',
            textFormat: 'plain',
          });
          const childNote = await service.createLinkedNote(child.id, 'К дочерней записи');
          const data = await service.snapshot();
          assert(
            recordFeed(target.id, data.notes, data.types, data.references).some(
              (n) => n.id === childNote.id,
            ),
          );
          assert(
            !recordFeed(child.id, data.notes, data.types, data.references).some(
              (n) => n.id === note.id,
            ),
          );
        }
        const saved = await service.snapshot();
        assert(saved.references.some((r) => r.sourceId === note.id && r.targetId === target.id));
        assert(
          recordFeed(target.id, saved.notes, saved.types, saved.references).some(
            (n) => n.id === note.id,
          ),
        );
        service = await fixture.open(0);
        assert.deepEqual(await service.snapshot(), saved);
      }
      await new SyncClient(service.store, fixture.server).run();
      const peer = await fixture.open(1);
      await new SyncClient(peer.store, fixture.server).run();
      const data = await peer.snapshot();
      for (const { typeId } of directoryTypes) {
        const target = data.notes.find((n) => n.title === typeId)!;
        assert(
          recordFeed(target.id, data.notes, data.types, data.references).some(
            (n) => n.text === `Сохранить\n[[${target.id}]]`,
          ),
        );
      }
      const before = await service.snapshot();
      await service.store.transaction(async (tx) => {
        const type = (await tx.getType('type-person'))!;
        await tx.putType({ ...type, deletedAt: type.updatedAt });
      });
      const person = before.notes.find((n) => n.typeId === 'type-person')!;
      await assert.rejects(service.createLinkedNote(person.id, 'Недоступный тип'), /недоступна/);
      const unavailable = await service.snapshot();
      assert.deepEqual(
        recordFeed(person.id, unavailable.notes, unavailable.types, unavailable.references),
        [],
      );
      assert.deepEqual(unavailable.operations, before.operations);
    } finally {
      await fixture.close();
    }
  });
}
