package ru.vat78.mynotes;

import static org.junit.Assert.*;
import android.app.AlarmManager;
import android.content.Context;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

public class NoteAlarmStoreTest {
    private Context context;
    private JSONArray original;

    @Before public void prepare() throws Exception {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        original = NoteAlarmStore.read(context);
        NoteAlarmService.createChannel(context);
        assertTrue("Grant exact-alarm and notification access before running", NoteAlarmStore.canSchedule(context));
        assertTrue(NoteAlarmStore.notificationsEnabled(context));
    }

    @After public void restore() throws Exception {
        if (original != null) {
            // Restore delivery/dismissal flags too; replace() intentionally ignores
            // flags supplied by the WebView and would rearm the original schedule.
            assertTrue(context.getSharedPreferences("note_alarms", 0).edit()
                .putString("notes", original.toString()).commit());
            context.stopService(new android.content.Intent(context, NoteAlarmService.class));
            NoteAlarmStore.schedule(context);
        }
    }

    private JSONObject note(String id, long startsAt) throws Exception {
        return new JSONObject().put("id", id).put("startsAt", startsAt).put("title", "Test " + id);
    }

    @Test public void exactTimeRescheduleAndCancel() throws Exception {
        long startsAt = System.currentTimeMillis() + 600_000;
        NoteAlarmStore.replace(context, new JSONArray().put(note("a", startsAt)));
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        assertEquals(startsAt - 300_000, manager.getNextAlarmClock().getTriggerTime());
        NoteAlarmStore.replace(context, new JSONArray().put(note("a", startsAt + 60_000)));
        assertEquals(startsAt - 240_000, manager.getNextAlarmClock().getTriggerTime());
        NoteAlarmStore.replace(context, new JSONArray());
        assertEquals(0, NoteAlarmStore.read(context).length());
    }

    @Test public void simultaneousSignalsDismissalAndNoRearm() throws Exception {
        long startsAt = System.currentTimeMillis() + 60_000;
        JSONArray notes = new JSONArray().put(note("a", startsAt)).put(note("b", startsAt));
        NoteAlarmStore.replace(context, notes);
        NoteAlarmStore.fire(context);
        assertEquals(2, NoteAlarmStore.ringing(context).length());
        NoteAlarmStore.dismiss(context, "a", startsAt);
        NoteAlarmStore.replace(context, notes); // WebView reload / repeated snapshot.
        NoteAlarmStore.fire(context);
        assertEquals("b", NoteAlarmStore.ringing(context).getJSONObject(0).getString("id"));
        assertEquals(1, NoteAlarmStore.ringing(context).length());
        NoteAlarmStore.dismiss(context, "b", startsAt);
        NoteAlarmStore.replace(context, notes);
        NoteAlarmStore.fire(context);
        assertEquals(0, NoteAlarmStore.ringing(context).length());
        NoteAlarmStore.replace(context, new JSONArray().put(note("a", startsAt + 1000)));
        NoteAlarmStore.fire(context);
        assertEquals(1, NoteAlarmStore.ringing(context).length());
        NoteAlarmStore.replace(context, new JSONArray());
        assertEquals(0, NoteAlarmStore.ringing(context).length());
    }

    @Test public void pastStartsDoNotFireAndStartedSignalKeepsRinging() throws Exception {
        long startsAt = System.currentTimeMillis() + 600;
        JSONArray notes = new JSONArray().put(note("a", startsAt));
        NoteAlarmStore.replace(context, notes);
        NoteAlarmStore.fire(context);
        assertEquals(1, NoteAlarmStore.ringing(context).length());
        Thread.sleep(750);
        NoteAlarmStore.replace(context, notes);
        assertEquals(1, NoteAlarmStore.ringing(context).length());
        NoteAlarmStore.dismiss(context, "a", startsAt);
        NoteAlarmStore.replace(context, notes);
        NoteAlarmStore.fire(context);
        assertEquals(0, NoteAlarmStore.ringing(context).length());
        assertEquals(0, NoteAlarmStore.read(context).length());
    }

    @Test public void notificationHasOneActionForFirstAlarmAndRetainsTimeOnRefresh() throws Exception {
        long start = System.currentTimeMillis() + 60_000;
        JSONArray notes = new JSONArray().put(note("a", start)).put(note("b", start));
        NoteAlarmStore.replace(context, notes);
        NoteAlarmStore.fire(context);
        JSONArray active = NoteAlarmStore.ringing(context);
        long rangAt = active.getJSONObject(0).getLong("rangAt");
        android.app.Notification notification = NoteAlarmService.buildNotification(context, active, true);
        assertNotNull(notification.fullScreenIntent);
        assertEquals(rangAt, notification.when);
        assertEquals(1, notification.actions.length);
        assertEquals("Отключить", notification.actions[0].title.toString());
        assertEquals(NoteAlarmStore.dismissIntent(context, notes.getJSONObject(0)),
            notification.actions[0].actionIntent);
        NoteAlarmStore.dismiss(context, "a", start);
        NoteAlarmStore.replace(context, notes);
        android.app.Notification remaining = NoteAlarmService.buildNotification(context,
            NoteAlarmStore.ringing(context), false);
        assertNull(remaining.fullScreenIntent);
        assertEquals(rangAt, remaining.when);
        assertEquals(1, remaining.actions.length);
        assertEquals(NoteAlarmStore.dismissIntent(context, notes.getJSONObject(1)),
            remaining.actions[0].actionIntent);
    }

    @Test public void pastStartNeverCreatesOrRepeatsAnAlarm() throws Exception {
        JSONArray notes = new JSONArray().put(note("past", System.currentTimeMillis() - 1000));
        NoteAlarmStore.replace(context, notes);
        NoteAlarmStore.schedule(context);
        NoteAlarmStore.fire(context);
        assertEquals(0, NoteAlarmStore.ringing(context).length());
        assertEquals(0, NoteAlarmStore.read(context).length());
    }
}
