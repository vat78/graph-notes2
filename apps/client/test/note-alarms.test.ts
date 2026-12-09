import { it } from 'node:test';
import assert from 'node:assert/strict';
import { TYPE_NOTE } from '@my-notes/shared/local-notes';
import { noteAlarms } from '../src/note-alarms.ts';
import { syncFixture } from './sync-fixture.ts';

for (const kind of ['IndexedDB', 'SQLite'] as const) {
  it(`${kind}: alarm snapshots follow note edits, deletion and restart without changing the queue`, async () => {
    const fixture = await syncFixture(kind);
    try {
      let service = await fixture.open(0);
      const start = '2036-12-07T12:00:00Z';
      const note = await service.saveNote({
        typeId: TYPE_NOTE,
        text: 'Planned note',
        textFormat: 'plain',
        startedAt: start,
        timestamp: '2036-12-07T13:00:00Z',
      });
      const before = await service.snapshot();
      assert.deepEqual(noteAlarms(before.notes), [
        { id: note.id, startsAt: Date.parse(start), title: note.text },
      ]);
      service = await fixture.open(0);
      const reopened = await service.snapshot();
      assert.deepEqual(noteAlarms(reopened.notes), noteAlarms(before.notes));
      assert.deepEqual(reopened.operations, before.operations);
      const updated = await service.saveNote(
        { ...note, startedAt: '2036-12-07T12:30:00Z' },
        note.id,
        note,
      );
      assert.equal(
        noteAlarms((await service.snapshot()).notes)[0]?.startsAt,
        Date.parse(updated.startedAt!),
      );
      assert.deepEqual(noteAlarms([{ ...updated, deletedAt: start }]), []);
      assert.deepEqual(noteAlarms([{ ...updated, typeId: 'type-task' }]), []);
      assert.deepEqual(noteAlarms([{ ...updated, startedAt: undefined }]), []);
      assert.deepEqual(noteAlarms([{ ...updated, startedAt: 'invalid' }]), []);
      // Past entries remain visible to native reconciliation so an already ringing
      // alarm does not stop on its own when the note's start time passes.
      assert.equal(noteAlarms([{ ...updated, startedAt: '2000-01-01T00:00:00Z' }]).length, 1);
    } finally {
      await fixture.close();
    }
  });
}
