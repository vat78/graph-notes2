package ru.vat78.mynotes;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name = "NoteAlarms", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class NoteAlarmsPlugin extends Plugin {
    @PluginMethod
    public void replace(PluginCall call) {
        try {
            JSArray notes = call.getArray("notes");
            if (notes == null) throw new IllegalArgumentException("notes required");
            NoteAlarmService.createChannel(getContext());
            NoteAlarmStore.replace(getContext(), notes);
            JSObject status = new JSObject();
            NotificationManager manager = getContext().getSystemService(NotificationManager.class);
            status.put("notifications", NoteAlarmStore.notificationsEnabled(getContext()));
            status.put("exact", NoteAlarmStore.canSchedule(getContext()));
            status.put("fullScreen", Build.VERSION.SDK_INT < 34 || manager.canUseFullScreenIntent());
            call.resolve(status);
        } catch (Exception error) {
            call.reject("Не удалось обновить будильники", error);
        }
    }

    @PluginMethod
    public void requestAccess(PluginCall call) {
        String kind = call.getString("kind", "");
        if (kind.equals("notifications") && Build.VERSION.SDK_INT >= 33
            && getPermissionState("notifications") != PermissionState.GRANTED
            && getPermissionState("notifications") != PermissionState.DENIED) {
            requestPermissionForAlias("notifications", call, "notificationAccessResult");
            return;
        }
        Intent intent;
        if (kind.equals("exact") && Build.VERSION.SDK_INT >= 31) {
            intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
        } else if (kind.equals("fullScreen") && Build.VERSION.SDK_INT >= 34) {
            intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
        } else if (Build.VERSION.SDK_INT < 26) {
            intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        } else {
            if (NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) {
                intent = new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
                    .putExtra(Settings.EXTRA_CHANNEL_ID, NoteAlarmService.CHANNEL);
            } else {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            }
            getActivity().startActivity(intent);
            call.resolve();
            return;
        }
        intent.setData(Uri.parse("package:" + getContext().getPackageName()));
        getActivity().startActivity(intent);
        call.resolve();
    }

    @PermissionCallback
    private void notificationAccessResult(PluginCall call) {
        call.resolve();
    }
}
