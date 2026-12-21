import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCheckedNote, TYPE_CHECK, type LocalNotes } from '@my-notes/shared/local-notes';
import { notesToCsv } from '@my-notes/shared/csv';
import { resolveSyncConflict, SyncClient, type SyncTransport } from '@my-notes/shared/sync';
import type { CheckRecurrence, Note } from '@my-notes/shared/notes';
import { syncFixture } from './sync-fixture.ts';
import { calendarEntries } from '../src/calendar.ts';
import { noteAlarms } from '../src/note-alarms.ts';

const date = (day: number) => `2026-12-${String(day).padStart(2, '0')}T06:00:00.000Z`;

function create(
  service: LocalNotes,
  timestamp: string,
  recurrence: CheckRecurrence = 'daily',
  timeZone = 'Europe/Moscow',
) {
  return service.saveNote({
    typeId: TYPE_CHECK,
    title: 'Проверить копию',
    text: '',
    textFormat: 'plain',
    timestamp,
    checkSchedule: { recurrence, timeZone },
  });
}

async function onlyCheck(service: LocalNotes) {
  const note = (await service.snapshot()).notes.find(isCheckedNote);
  assert.ok(note);
  return note;
}

for (const kind of ['IndexedDB', 'SQLite'] as const) {
  test(`${kind}: check notifications follow the setting and the journal after reopening`, async () => {
    const fixture = await syncFixture(kind);
    try {
      let service = await fixture.open(0);
      fixture.clocks[0] = '2026-12-16T02:00:00Z';
      const check = await create(service, date(15));
      assert.ok(isCheckedNote(check));
      const legacy = structuredClone(check);
      delete legacy.check.notificationsEnabled;
      assert.deepEqual(noteAlarms([legacy]), noteAlarms([check]));
      assert.equal(noteAlarms([legacy]).length, 1);

      const disabled = await service.saveNote(
        { ...check, checkNotificationsEnabled: false },
        check.id,
        check,
      );
      const before = await service.snapshot();
      service = await fixture.open(0);
      const reopened = await onlyCheck(service);
      assert.equal(reopened.check.notificationsEnabled, false);
      assert.deepEqual(noteAlarms([reopened]), []);
      assert.deepEqual((await service.snapshot()).operations, before.operations);

      const enabled = await service.saveNote(
        { ...disabled, checkNotificationsEnabled: true },
        disabled.id,
        disabled,
      );
      assert.equal(enabled.check?.anchorAt, check.check.anchorAt);
      assert.equal(noteAlarms([enabled]).length, 1);
      const failure = await service.markCheck(enabled.id, enabled.timestamp, 'failure');
      assert.equal(failure.timestamp, date(16));
      assert.deepEqual(noteAlarms([failure]), []);

      const success = await service.markCheck(failure.id, failure.timestamp, 'success');
      assert.equal(noteAlarms([success])[0]?.startsAt, Date.parse(date(17)));
      // This instant is on the 17th in the schedule zone, even though the
      // recorded marks and the new deadline share the same UTC date.
      const moved = await service.saveNote(
        { ...success, timestamp: '2026-12-16T22:00:00Z' },
        success.id,
        success,
      );
      assert.equal(noteAlarms([moved])[0]?.startsAt, Date.parse(moved.timestamp));
    } finally {
      await fixture.close();
    }
  });

  test(`${kind}: overdue result, alarm, calendar, CSV and queue survive reopening`, async () => {
    const fixture = await syncFixture(kind);
    try {
      const a = await fixture.open(0);
      fixture.clocks[0] = '2026-12-18T08:00:00Z';
      const check = await create(a, date(15));
      const marked = await a.markCheck(check.id, check.timestamp, 'failure');
      assert.equal(marked.timestamp, date(19));
      assert.deepEqual(marked.check?.results, [
        { scheduledAt: date(15), outcome: 'failure', markedAt: '2026-12-18T08:00:00.000Z' },
      ]);
      await assert.rejects(
        a.markCheck(check.id, check.timestamp, 'success'),
        /Срок проверки изменился/,
      );
      const reopened = await fixture.open(0);
      const snapshot = await reopened.snapshot();
      assert.deepEqual(await onlyCheck(reopened), marked);
      const queued = snapshot.operations.filter((operation) => operation.entityId === check.id);
      assert.equal(queued.length, 2);
      assert.deepEqual(queued[1].record, marked);
      assert.deepEqual(noteAlarms([marked]), [
        { id: marked.id, startsAt: Date.parse(date(19)), title: marked.title },
      ]);
      const day = new Date(date(15));
      const localDay = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
      assert.equal(calendarEntries([marked], snapshot.types, localDay)[0]?.outcome, 'failure');
      const imported = await fixture.open(1);
      await imported.importCsv(notesToCsv([marked], snapshot.types));
      assert.deepEqual((await onlyCheck(imported)).check, marked.check);
    } finally {
      await fixture.close();
    }
  });

  test(`${kind}: sync deduplicates matching marks and combines results for distinct dates`, async () => {
    const fixture = await syncFixture(kind);
    try {
      const a = await fixture.open(0);
      const b = await fixture.open(1);
      const sync = (service: LocalNotes) => new SyncClient(service.store, fixture.server).run();
      const check = await create(a, date(15));
      await sync(a);
      await sync(b);
      fixture.clocks[0] = '2026-12-18T08:00:00Z';
      fixture.clocks[1] = '2026-12-15T06:30:00Z';
      const ahead = await a.markCheck(check.id, date(15), 'success');
      await a.markCheck(check.id, ahead.timestamp, 'failure');
      await b.markCheck(check.id, date(15), 'success');
      await b.markCheck(check.id, date(16), 'failure');
      await sync(a);
      await sync(b);
      await sync(a);
      const merged = await onlyCheck(a);
      assert.deepEqual(merged, await onlyCheck(b));
      assert.deepEqual(
        merged.check.results.map((result) => result.scheduledAt),
        [date(15), date(16), date(19)],
      );
      assert.equal(merged.timestamp, date(20));
      assert.equal((await b.snapshot()).operations.length, 0);
      assert.equal((await b.snapshot()).syncIssues.length, 0);
    } finally {
      await fixture.close();
    }
  });

  test(`${kind}: a conflicting outcome stays queued across restart and preserves both journals on resolution`, async () => {
    const fixture = await syncFixture(kind);
    try {
      const a = await fixture.open(0);
      let b = await fixture.open(1);
      const sync = (service: LocalNotes) => new SyncClient(service.store, fixture.server).run();
      const check = await create(a, date(15));
      await sync(a);
      await sync(b);
      fixture.clocks[0] = '2026-12-17T08:00:00Z';
      fixture.clocks[1] = '2026-12-15T08:00:00Z';
      await a.markCheck(check.id, date(15), 'success');
      await a.markCheck(check.id, date(18), 'failure');
      await b.markCheck(check.id, date(15), 'failure');
      await b.markCheck(check.id, date(16), 'success');
      await sync(a);
      await assert.rejects(sync(b), /Конфликт версий/);
      b = await fixture.open(1);
      const issue = (await b.snapshot()).syncIssues
        .filter((row) => row.pending && row.conflicted)
        .at(-1)!;
      const expectedLocal = await onlyCheck(b);
      await assert.rejects(
        resolveSyncConflict(b.store, issue.id, { settings: 'server', outcomes: {}, expectedLocal }),
        /каждого спорного срока/,
      );
      await resolveSyncConflict(b.store, issue.id, {
        settings: 'server',
        outcomes: { [date(15)]: 'failure' },
        expectedLocal,
      });
      await sync(b);
      await sync(a);
      const merged = await onlyCheck(a);
      assert.deepEqual(merged, await onlyCheck(b));
      assert.deepEqual(
        merged.check.results.map(({ scheduledAt, outcome }) => [scheduledAt, outcome]),
        [
          [date(15), 'failure'],
          [date(16), 'success'],
          [date(18), 'failure'],
        ],
      );
      assert.equal(merged.timestamp, date(19));
    } finally {
      await fixture.close();
    }
  });

  for (const scenario of ['concurrent change', 'replayed conflict'] as const) {
    test(`${kind}: resolves a check against the current revision after a ${scenario}`, async () => {
      const fixture = await syncFixture(kind);
      const { server } = fixture;
      const sync = (service: LocalNotes, transport: SyncTransport = server) =>
        new SyncClient(service.store, transport).run();
      try {
        const a = await fixture.open(0);
        let b = await fixture.open(1);
        const check = await create(a, date(15));
        await sync(a);
        await sync(b);
        fixture.clocks[0] = fixture.clocks[1] = '2026-12-15T06:30:00Z';
        await a.markCheck(check.id, check.timestamp, 'success');
        await sync(a);
        await b.markCheck(check.id, check.timestamp, 'success');
        const queued = (await b.snapshot()).operations;
        const before = await onlyCheck(a);
        const previousMark = server.requests.at(-1)!;
        // Simulate another device publishing a resolved outcome for the same date.
        async function publishDifferentOutcome() {
          const result = await server.push({
            ...previousMark,
            operationId: crypto.randomUUID(),
            baseRevisionId: before.revisionId,
            record: {
              ...before,
              check: {
                ...before.check,
                results: [{ ...before.check.results[0], outcome: 'failure' }],
              },
            },
          });
          assert.equal(result.status, 'accepted');
          return result.change.record.revisionId;
        }

        let latestRevision: string | null;
        if (scenario === 'concurrent change') {
          latestRevision = null;
          await assert.rejects(
            sync(b, {
              pull: (cursor) => server.pull(cursor),
              push: async (op) => {
                latestRevision = await publishDifferentOutcome();
                return server.push(op);
              },
            }),
            /Конфликт версий/,
          );
        } else {
          await assert.rejects(
            sync(b, {
              pull: (cursor) => server.pull(cursor),
              push: async (op) => {
                const receipt = await server.push(op);
                assert.equal(receipt.status, 'conflict');
                assert.equal(receipt.current?.revisionId, before.revisionId);
                throw new Error('Ответ потерян');
              },
            }),
            /Ответ потерян/,
          );
          latestRevision = await publishDifferentOutcome();
          b = await fixture.open(1);
          await assert.rejects(sync(b), /Конфликт версий/);
          assert.equal(server.requests.at(-1)?.operationId, queued[0].operationId);
        }

        assert.ok(latestRevision);
        b = await fixture.open(1);
        const saved = await b.snapshot();
        assert.deepEqual(saved.operations, queued);
        const local = await onlyCheck(b);
        assert.equal(local.check.results[0].outcome, 'success');
        const issue = saved.syncIssues.at(-1);
        assert.equal(issue?.result.status, 'conflict');
        assert.equal(issue.result.current?.revisionId, latestRevision);
        assert.ok(isCheckedNote(issue.result.current as Note));
        assert.equal((issue.result.current as typeof local).check.results[0].outcome, 'failure');
        await resolveSyncConflict(b.store, issue.id, {
          settings: 'server',
          outcomes: { [check.timestamp]: 'success' },
          expectedLocal: local,
        });
        await sync(b);
        await sync(a);
        assert.equal((await b.snapshot()).operations.length, 0);
        assert.equal((await onlyCheck(a)).check.results[0].outcome, 'success');
      } finally {
        await fixture.close();
      }
    });
  }
}

test('calendar periods keep the anchor day, clock time and time zone', async () => {
  const fixture = await syncFixture('IndexedDB');
  try {
    const service = await fixture.open(0);
    const mark = async (check: Note, now: string, expected: string) => {
      fixture.clocks[0] = now;
      const saved = await service.markCheck(check.id, check.timestamp, 'success');
      assert.equal(saved.timestamp, expected);
      return saved;
    };
    const monthly = await create(service, '2026-01-31T06:00:00Z', 'monthly');
    const feb = await mark(monthly, monthly.timestamp, '2026-02-28T06:00:00.000Z');
    await mark(feb, feb.timestamp, '2026-03-31T06:00:00.000Z');
    const yearly = await service.saveNote({
      ...monthly,
      title: 'Годовая',
      timestamp: '2024-02-29T06:00:00Z',
      checkSchedule: { recurrence: 'yearly', timeZone: 'Europe/Moscow' },
    });
    await mark(yearly, '2027-06-01T00:00:00Z', '2028-02-29T06:00:00.000Z');
    const weekly = await service.saveNote({
      ...monthly,
      title: 'Еженедельная',
      timestamp: '2026-03-01T14:00:00Z',
      checkSchedule: { recurrence: 'weekly', timeZone: 'America/New_York' },
    });
    await mark(weekly, '2026-03-08T13:00:00Z', '2026-03-15T13:00:00.000Z');
  } finally {
    await fixture.close();
  }
});
