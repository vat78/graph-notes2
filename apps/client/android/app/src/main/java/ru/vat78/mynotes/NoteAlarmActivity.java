package ru.vat78.mynotes;

import android.app.Activity;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.text.DateFormat;
import java.util.Date;
import org.json.JSONArray;
import org.json.JSONObject;

/** A native dismissal screen works while locked and without starting the WebView. */
public class NoteAlarmActivity extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String lastState = "";
    private final Runnable refresh = new Runnable() {
        @Override public void run() {
            render();
            handler.postDelayed(this, 500);
        }
    };

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
    }

    @Override protected void onResume() {
        super.onResume();
        refresh.run();
    }

    @Override protected void onPause() {
        handler.removeCallbacks(refresh);
        super.onPause();
    }

    private void render() {
        try {
            JSONArray active = NoteAlarmStore.ringing(this);
            if (active.length() == 0) { finish(); return; }
            if (active.toString().equals(lastState)) return;
            lastState = active.toString();
            ScrollView scroll = new ScrollView(this);
            LinearLayout layout = new LinearLayout(this);
            layout.setOrientation(LinearLayout.VERTICAL);
            int padding = (int) (24 * getResources().getDisplayMetrics().density);
            layout.setPadding(padding, padding * 2, padding, padding);
            TextView heading = new TextView(this);
            heading.setText("Будильник заметки");
            heading.setTextSize(28);
            layout.addView(heading);
            for (int i = 0; i < active.length(); i++) {
                JSONObject note = active.getJSONObject(i);
                TextView text = new TextView(this);
                text.setText(note.getString("title") + "\nНачало: "
                    + DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(new Date(note.getLong("startsAt"))));
                text.setTextSize(22);
                text.setPadding(0, padding, 0, padding);
                layout.addView(text);
                Button dismiss = new Button(this);
                dismiss.setText("Отключить");
                dismiss.setOnClickListener(view -> {
                    try {
                        NoteAlarmStore.dismissIntent(this, note).send();
                    } catch (Exception error) {
                        dismiss.setText("Не удалось отключить. Повторить");
                    }
                });
                layout.addView(dismiss);
            }
            scroll.addView(layout);
            setContentView(scroll);
        } catch (Exception error) {
            android.util.Log.e("NoteAlarms", "Unable to show alarm screen", error);
            finish();
        }
    }
}
