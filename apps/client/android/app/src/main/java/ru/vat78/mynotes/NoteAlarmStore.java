package ru.vat78.mynotes;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationManagerCompat;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Native durable schedule; independent of the WebView and its timers. */
final class NoteAlarmStore {
    private static final String PREFS = "note_alarms";
    static final String FIRE = "ru.vat78.mynotes.NOTE_ALARM";
    static final long LEAD_MS = 5 * 60_000L;

    static JSONArray read(Context context) throws JSONException {
        return new JSONArray(context.getSharedPreferences(PREFS, 0).getString("notes", "[]"));
    }

    private static void write(Context context, JSONArray notes) {
        if (!context.getSharedPreferences(PREFS, 0).edit().putString("notes", notes.toString()).commit()) {
            throw new IllegalStateException("Не удалось сохранить расписание будильников");
        }
    }

    static synchronized void replace(Context context, JSONArray incoming) throws JSONException {
        String previousRinging = ringing(context).toString();
        JSONArray previous = read(context);
        JSONArray next = new JSONArray();
        for (int i = 0; i < incoming.length(); i++) {
            JSONObject note = incoming.getJSONObject(i);
            String id = note.getString("id");
            long startsAt = note.getLong("startsAt");
            JSONObject old = find(previous, id, startsAt);
            if (startsAt <= System.currentTimeMillis() && (old == null || !old.optBoolean("ringing"))) continue;
            JSONObject entry = new JSONObject();
            entry.put("id", id);
            entry.put("startsAt", startsAt);
            entry.put("title", note.getString("title"));
            entry.put("fired", old != null && old.optBoolean("fired"));
            entry.put("ringing", old != null && old.optBoolean("ringing"));
            if (old != null && old.optBoolean("ringing")) entry.put("rangAt", old.opt("rangAt"));
            next.put(entry);
        }
        write(context, next);
        schedule(context);
        JSONArray active = ringing(context);
        if (active.length() == 0) context.stopService(new Intent(context, NoteAlarmService.class));
        else if (!previousRinging.equals(active.toString())) {
            context.startService(new Intent(context, NoteAlarmService.class).setAction(NoteAlarmService.REFRESH));
        }
    }

    private static JSONObject find(JSONArray notes, String id, long startsAt) throws JSONException {
        for (int i = 0; i < notes.length(); i++) {
            JSONObject note = notes.getJSONObject(i);
            if (note.getString("id").equals(id) && note.getLong("startsAt") == startsAt) return note;
        }
        return null;
    }

    static boolean canSchedule(Context context) {
        return Build.VERSION.SDK_INT < 31 || context.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }

    static synchronized void schedule(Context context) throws JSONException {
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        Intent intent = new Intent(context, NoteAlarmReceiver.class).setAction(FIRE);
        PendingIntent alarm = PendingIntent.getBroadcast(context, 0, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        manager.cancel(alarm);
        if (!canSchedule(context) || !notificationsEnabled(context)) return;
        long now = System.currentTimeMillis();
        long nextAt = Long.MAX_VALUE;
        JSONArray notes = read(context);
        for (int i = 0; i < notes.length(); i++) {
            JSONObject note = notes.getJSONObject(i);
            if (!note.optBoolean("fired") && note.getLong("startsAt") > now) {
                nextAt = Math.min(nextAt, Math.max(now + 1000, note.getLong("startsAt") - LEAD_MS));
            }
        }
        if (nextAt == Long.MAX_VALUE) return;
        PendingIntent show = PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        manager.setAlarmClock(new AlarmManager.AlarmClockInfo(nextAt, show), alarm);
    }

    static boolean notificationsEnabled(Context context) {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT < 26) return true;
        android.app.NotificationChannel channel = context.getSystemService(NotificationManager.class)
            .getNotificationChannel(NoteAlarmService.CHANNEL);
        return channel != null && channel.getImportance() >= NotificationManager.IMPORTANCE_HIGH;
    }

    static synchronized void fire(Context context) throws JSONException {
        JSONArray notes = read(context);
        long now = System.currentTimeMillis();
        for (int i = 0; i < notes.length(); i++) {
            JSONObject note = notes.getJSONObject(i);
            long startsAt = note.getLong("startsAt");
            if (!note.optBoolean("fired") && startsAt > now && startsAt - LEAD_MS <= now) {
                note.put("rangAt", now);
                note.put("fired", true);
                note.put("ringing", true);
            }
        }
        write(context, notes);
        schedule(context);
    }

    static synchronized JSONArray ringing(Context context) throws JSONException {
        JSONArray result = new JSONArray();
        JSONArray notes = read(context);
        for (int i = 0; i < notes.length(); i++) {
            JSONObject note = notes.getJSONObject(i);
            if (note.optBoolean("ringing")) result.put(note);
        }
        return result;
    }

    static synchronized void dismiss(Context context, String id, long startsAt) throws JSONException {
        JSONArray notes = read(context);
        JSONObject note = find(notes, id, startsAt);
        if (note != null) note.put("ringing", false);
        write(context, notes);
    }

    static PendingIntent dismissIntent(Context context, JSONObject note) throws JSONException {
        String id = note.getString("id");
        long startsAt = note.getLong("startsAt");
        Intent intent = new Intent(context, NoteAlarmService.class).setAction(NoteAlarmService.DISMISS)
            .setData(Uri.parse("mynotes-alarm:" + Uri.encode(id) + "/" + startsAt))
            .putExtra("id", id).putExtra("startsAt", startsAt);
        return PendingIntent.getService(context, 0, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
