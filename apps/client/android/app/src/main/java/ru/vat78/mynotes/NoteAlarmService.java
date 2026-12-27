package ru.vat78.mynotes;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.text.format.DateFormat;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import java.util.Date;
import org.json.JSONException;
import org.json.JSONArray;
import org.json.JSONObject;

public class NoteAlarmService extends Service {
    static final String CHANNEL = "note_alarm_v1";
    static final String DISMISS = "ru.vat78.mynotes.DISMISS_NOTE_ALARM";
    static final String REFRESH = "ru.vat78.mynotes.REFRESH_NOTE_ALARM";
    private MediaPlayer player;
    private Vibrator vibrator;
    private AudioFocusRequest focus;
    private final AudioManager.OnAudioFocusChangeListener focusListener = change -> {};

    static void createChannel(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Будильники заметок", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Сигнал за пять минут до начала заметки; отключается вручную");
        channel.setSound(null, null); // The service owns the looping alarm audio.
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        context.getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            String action = intent == null ? null : intent.getAction();
            if (DISMISS.equals(action)) {
                NoteAlarmStore.dismiss(this, intent.getStringExtra("id"), intent.getLongExtra("startsAt", 0));
            }
            JSONArray active = NoteAlarmStore.ringing(this);
            if (active.length() == 0) {
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
                return START_NOT_STICKY;
            }
            createChannel(this);
            boolean alert = !REFRESH.equals(action) && !DISMISS.equals(action);
            Notification notification = buildNotification(this, active, alert);
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(1001, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(1001, notification);
            }
            if (player == null) startSound();
            return START_STICKY;
        } catch (Exception error) {
            Log.e("NoteAlarms", "Unable to play note alarm", error);
            stopSelf();
            return START_NOT_STICKY;
        }
    }

    private static String startTime(Context context, JSONObject note) throws JSONException {
        return DateFormat.getTimeFormat(context).format(new Date(note.getLong("startsAt")));
    }

    static Notification buildNotification(Context context, JSONArray active, boolean alert) throws JSONException {
        JSONObject first = active.getJSONObject(0);
        PendingIntent screen = PendingIntent.getActivity(context, 1,
            new Intent(context, NoteAlarmActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String title = first.getString("title");
        String summary = "Начало в " + startTime(context, first);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_note_alarm)
            .setColor(0xff2365ed)
            .setContentTitle(title)
            .setContentText(summary)
            .setSubText(active.length() == 1 ? "Будильник" : "Будильники · " + active.length())
            .setWhen(first.optLong("rangAt", System.currentTimeMillis()))
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true).setAutoCancel(false)
            .setContentIntent(screen)
            .addAction(0, "Отключить", NoteAlarmStore.dismissIntent(context, first));
        if (active.length() == 1) {
            builder.setStyle(new NotificationCompat.BigTextStyle().setBigContentTitle(summary).bigText(title));
        } else {
            NotificationCompat.InboxStyle list = new NotificationCompat.InboxStyle()
                .setBigContentTitle("Сейчас звонят · " + active.length());
            for (int i = 0; i < Math.min(active.length(), 5); i++) {
                JSONObject note = active.getJSONObject(i);
                list.addLine(startTime(context, note) + "   " + note.getString("title"));
            }
            list.addLine("«Отключить» остановит первый сигнал");
            builder.setStyle(list);
        }
        if (alert) builder.setFullScreenIntent(screen, true);
        else builder.setOnlyAlertOnce(true);
        return builder.build();
    }

    private void startSound() {
        AudioAttributes attributes = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
        AudioManager audio = getSystemService(AudioManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(attributes).setOnAudioFocusChangeListener(focusListener).build();
            audio.requestAudioFocus(focus);
        } else {
            audio.requestAudioFocus(focusListener, AudioManager.STREAM_ALARM, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
        }
        try {
            Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (sound == null) sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            player = new MediaPlayer();
            player.setAudioAttributes(attributes);
            player.setDataSource(this, sound);
            player.setLooping(true);
            player.setWakeMode(this, PowerManager.PARTIAL_WAKE_LOCK);
            player.prepare();
            player.start();
        } catch (Exception error) {
            Log.e("NoteAlarms", "Unable to load system alarm sound", error);
            if (player != null) player.release();
            player = null;
        }
        vibrator = (Vibrator) getSystemService(VIBRATOR_SERVICE);
        if (vibrator != null && vibrator.hasVibrator()) {
            long[] pattern = { 0, 800, 500 };
            if (Build.VERSION.SDK_INT >= 26) vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
            else vibrator.vibrate(pattern, 0);
        }
    }

    @Override
    public void onDestroy() {
        if (player != null) player.release();
        if (vibrator != null) vibrator.cancel();
        AudioManager audio = getSystemService(AudioManager.class);
        if (Build.VERSION.SDK_INT >= 26 && focus != null) audio.abandonAudioFocusRequest(focus);
        else audio.abandonAudioFocus(focusListener);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
