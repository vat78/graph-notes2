import { it } from 'node:test';
import assert from 'node:assert/strict';
import { TYPE_NOTE, defaultNoteStart } from '@my-notes/shared/local-notes';
import { isRecord, SyncClient } from '@my-notes/shared/sync';
import { syncFixture } from './sync-fixture.ts';
import { atMinute, calendarEntries, freeCalendarSlots } from '../src/calendar.ts';
import { localDate, localDateTime } from '../src/note-time.ts';

for (const kind of ['IndexedDB', 'SQLite'] as const) {
  it(`${kind}: note intervals default locally, validate atomically, survive reopen and sync`, async () => {
    const fixture = await syncFixture(kind);
    try {
      let service = await fixture.open(0);
      const today = new Date(2036, 11, 7, 12);
      fixture.clocks[0] = today.toISOString();
      const make = (text: string, timestamp?: string, startedAt?: string) =>
        service.saveNote({ typeId: TYPE_NOTE, textFormat: 'plain', text, timestamp, startedAt });
      const first = await make('First');
      assert.equal(first.startedAt, first.timestamp);
      const future = await make(
        'Planned',
        new Date(2036, 11, 7, 18).toISOString(),
        new Date(2036, 11, 7, 17).toISOString(),
      );
      fixture.clocks[0] = new Date(2036, 11, 7, 13).toISOString();
      const second = await service.createLinkedNote('task-demo', 'Second');
      assert.equal(second.startedAt, first.timestamp);
      const snapshot = await service.snapshot();
      const day = localDate(today);
      assert.equal(defaultNoteStart(snapshot.notes, second.timestamp), second.timestamp);
      assert.equal(defaultNoteStart([future], second.timestamp), second.timestamp);
      assert.equal(
        defaultNoteStart([{ ...second, deletedAt: second.timestamp }], fixture.clocks[0]),
        fixture.clocks[0],
      );
      const before = await service.snapshot();
      await assert.rejects(make('Invalid', first.timestamp, future.timestamp), /Начало/);
      await assert.rejects(
        service.createLinkedNote('task-demo', 'Invalid', { startedAt: 'bad' }),
        /Начало/,
      );
      await assert.rejects(
        service.saveNote(
          { ...second, timestamp: new Date(Date.parse(first.startedAt!) - 1000).toISOString() },
          second.id,
          second,
        ),
        /Начало/,
      );
      assert.deepEqual(await service.snapshot(), before);
      assert(!isRecord({ ...first, startedAt: 'bad' }, 'note'));
      assert(!isRecord({ ...first, startedAt: future.timestamp }, 'note'));
      assert(isRecord(first, 'note'));
      const changed = await service.saveNote(
        { ...second, startedAt: new Date(2036, 11, 7, 11, 30).toISOString() },
        second.id,
        second,
      );
      const old = (await service.snapshot()).notes.find((note) => note.id === 'note-demo')!;
      assert.equal(old.startedAt, undefined);
      await service.saveNote(
        { ...old, text: 'Old note edited without making up a start' },
        old.id,
        old,
      );
      service = await fixture.open(0);
      const reopened = await service.snapshot();
      assert.deepEqual(
        reopened.notes.find((note) => note.id === second.id),
        changed,
      );
      assert.equal(reopened.operations.at(-2)?.record.id, second.id);
      assert.equal(reopened.notes.find((note) => note.id === old.id)?.startedAt, undefined);
      const entries = calendarEntries(reopened.notes, reopened.types, day);
      assert(entries.some((entry) => entry.note.id === future.id));
      await new SyncClient(service.store, fixture.server).run();
      const peer = await fixture.open(1);
      await new SyncClient(peer.store, fixture.server).run();
      assert.deepEqual(
        (await peer.snapshot()).notes.find((note) => note.id === second.id),
        {
          ...changed,
          revisionId: fixture.server.changes.findLast((change) => change.record.id === second.id)!
            .record.revisionId,
        },
      );
    } finally {
      await fixture.close();
    }
  });
}

it('calendar clips midnight intervals, lays out overlaps, preserves partial free slots and legacy points', async () => {
  const fixture = await syncFixture('SQLite');
  try {
    const service = await fixture.open(0);
    const day = '2036-12-07';
    const save = (text: string, start: number, end: number) =>
      service.saveNote({
        typeId: TYPE_NOTE,
        text,
        textFormat: 'plain',
        startedAt: atMinute(day, start),
        timestamp: atMinute(day, end),
      });
    const crossing = await save('Midnight', -30, 15);
    const a = await save('A', 60, 100);
    const b = await save('B', 90, 120);
    const next = await save('Tomorrow', 1440, 1470);
    const snapshot = await service.snapshot();
    const legacy = { ...a, id: 'legacy', startedAt: undefined, timestamp: atMinute(day, 150) };
    const entries = calendarEntries([...snapshot.notes, legacy], snapshot.types, day);
    assert.equal(entries.find((entry) => entry.note.id === crossing.id)?.top, 0);
    assert.equal(entries.find((entry) => entry.note.id === a.id)?.columns, 2);
    assert.notEqual(
      entries.find((entry) => entry.note.id === a.id)?.column,
      entries.find((entry) => entry.note.id === b.id)?.column,
    );
    assert(!entries.some((entry) => entry.note.id === next.id));
    assert.equal(entries.find((entry) => entry.note.id === legacy.id)?.top, 150);
    const free = freeCalendarSlots(entries);
    assert.deepEqual(free[0], { start: 15, end: 30 });
    assert(!free.some((slot) => slot.start >= 60 && slot.start < 120));
    assert(free.some((slot) => slot.start === 120));
    assert.equal(localDateTime(atMinute(day, 90)), `${day}T01:30:00`);
  } finally {
    await fixture.close();
  }
});
