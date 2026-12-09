package ru.vat78.mynotes;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import androidx.core.content.ContextCompat;

public class NoteAlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            if (NoteAlarmStore.FIRE.equals(intent.getAction())) {
                NoteAlarmStore.fire(context);
                if (NoteAlarmStore.ringing(context).length() > 0) {
                    ContextCompat.startForegroundService(context, new Intent(context, NoteAlarmService.class));
                }
            } else {
                // Reboot, app update, clock change or newly granted exact-alarm access.
                NoteAlarmStore.schedule(context);
            }
        } catch (Exception error) {
            Log.e("NoteAlarms", "Unable to restore or trigger note alarm", error);
        }
    }
}
