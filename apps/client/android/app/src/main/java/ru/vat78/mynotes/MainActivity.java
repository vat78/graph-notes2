package ru.vat78.mynotes;

import android.content.pm.ApplicationInfo;
import android.content.Intent;
import android.os.Bundle;
import android.webkit.WebSettings;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onResume() {
        super.onResume();
        try {
            if (NoteAlarmStore.ringing(this).length() > 0) {
                startActivity(new Intent(this, NoteAlarmActivity.class));
            }
        } catch (Exception error) {
            android.util.Log.e("NoteAlarms", "Unable to open active alarms", error);
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NoteAlarmsPlugin.class);
        registerPlugin(LocalNetworkPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // Local HTTP servers are useful for the prototype; release keeps HTTPS only.
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            bridge.getWebView().getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }
    }
}
