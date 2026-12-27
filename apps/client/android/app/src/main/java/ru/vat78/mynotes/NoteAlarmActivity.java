package ru.vat78.mynotes;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.format.DateFormat;
import java.text.SimpleDateFormat;
import java.util.Locale;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import java.util.Date;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import static android.view.ViewGroup.LayoutParams.MATCH_PARENT;
import static android.view.ViewGroup.LayoutParams.WRAP_CONTENT;

/** A native dismissal screen works while locked and without starting the WebView. */
public class NoteAlarmActivity extends Activity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String lastState = "";
    private LinearLayout signals;
    private ValueAnimator pulse;
    private final Runnable refresh = new Runnable() {
        @Override public void run() {
            render();
            handler.postDelayed(this, 500);
        }
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        FrameLayout root = new FrameLayout(this);
        root.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
            new int[] { 0xff0b1e56, 0xff1642a9, 0xff3486f8 }));
        ImageView landscape = new ImageView(this);
        landscape.setImageResource(R.drawable.alarm_landscape);
        landscape.setScaleType(ImageView.ScaleType.FIT_XY);
        root.addView(landscape, new FrameLayout.LayoutParams(MATCH_PARENT, dp(178), Gravity.BOTTOM));

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setVerticalScrollBarEnabled(false);
        ViewCompat.setOnApplyWindowInsetsListener(scroll, (view, insets) -> {
            Insets safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            return insets;
        });
        LinearLayout body = column();
        body.setGravity(Gravity.CENTER);
        body.setPadding(dp(20), dp(24), dp(20), dp(122));
        TextView brand = text("МОИ ЗАМЕТКИ", 12, 0xffcedfff);
        brand.setLetterSpacing(0.18f);
        body.addView(brand);
        body.addView(bell(), new LinearLayout.LayoutParams(dp(144), dp(144)));
        signals = column();
        body.addView(signals, new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT));
        scroll.addView(body);
        root.addView(scroll, new FrameLayout.LayoutParams(Math.min(getResources().getDisplayMetrics().widthPixels,
            dp(544)), MATCH_PARENT, Gravity.CENTER_HORIZONTAL));
        setContentView(root);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private LinearLayout column() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    private GradientDrawable shape(int color, int radius) {
        GradientDrawable background = new GradientDrawable();
        background.setCornerRadius(dp(radius));
        background.setColor(color);
        return background;
    }

    private TextView text(String value, int size, int color) {
        TextView label = new TextView(this);
        label.setGravity(Gravity.CENTER);
        label.setText(value);
        label.setTextSize(size);
        label.setTextColor(color);
        label.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        return label;
    }

    private View bell() {
        FrameLayout frame = new FrameLayout(this);
        View[] rings = {new View(this), new View(this)};
        for (View ring : rings) {
            GradientDrawable glow = shape(0x1a90ddff, 72);
            glow.setStroke(dp(1), 0x885cdcff);
            ring.setBackground(glow);
            frame.addView(ring);
        }
        ImageView icon = new ImageView(this);
        icon.setBackground(shape(0xff347cff, 40));
        icon.setPadding(dp(18), dp(18), dp(18), dp(18));
        icon.setImageResource(R.drawable.ic_note_alarm);
        frame.addView(icon, new FrameLayout.LayoutParams(dp(76), dp(76), Gravity.CENTER));
        pulse = ValueAnimator.ofFloat(0, 1);
        pulse.setDuration(2400);
        pulse.setRepeatCount(ValueAnimator.INFINITE);
        pulse.setInterpolator(null);
        pulse.addUpdateListener(animation -> {
            float fraction = animation.getAnimatedFraction();
            for (int i = 0; i < rings.length; i++) {
                float phase = (fraction + i * 0.5f) % 1;
                rings[i].setScaleX(0.53f + phase * 0.47f);
                rings[i].setScaleY(0.53f + phase * 0.47f);
                rings[i].setAlpha(1 - phase);
            }
            icon.setRotation((float) (Math.sin(fraction * Math.PI * 6) * 10 * Math.max(0, 1 - fraction * 2)));
        });
        return frame;
    }

    @Override protected void onResume() {
        super.onResume();
        if (ValueAnimator.areAnimatorsEnabled()) pulse.start();
        refresh.run();
    }

    @Override protected void onPause() {
        pulse.cancel();
        handler.removeCallbacks(refresh);
        super.onPause();
    }

    private Button dismissButton(JSONObject note) throws JSONException {
        Button button = new Button(this);
        button.setAllCaps(false);
        String label = "Отключить";
        button.setText(label);
        button.setContentDescription(label + ", " + note.getString("title"));
        button.setTextSize(16);
        button.setTextColor(Color.WHITE);
        button.setPadding(dp(8), dp(14), dp(8), dp(14));
        button.setMinHeight(dp(52));
        button.setStateListAnimator(null);
        button.setElevation(0);
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x335aafff),
            shape(0xff175ee5, 16), null));
        button.setOnClickListener(view -> {
            try {
                NoteAlarmStore.dismissIntent(this, note).send();
            } catch (Exception error) {
                button.setText("Повторить: " + label);
            }
        });
        return button;
    }

    private void render() {
        try {
            JSONArray active = NoteAlarmStore.ringing(this);
            if (active.length() == 0) { finish(); return; }
            String snapshot = active.toString();
            if (snapshot.equals(lastState)) return;
            lastState = snapshot;
            signals.removeAllViews();
            if (active.length() == 1) {
                long rangAt = active.getJSONObject(0).optLong("rangAt", System.currentTimeMillis());
                TextView time = text(DateFormat.getTimeFormat(this).format(new Date(rangAt)), 60, Color.WHITE);
                time.setTypeface(Typeface.create("sans-serif-light", Typeface.NORMAL));
                signals.addView(time);
            } else {
                signals.addView(text("Активные сигналы · " + active.length(), 22, Color.WHITE));
            }
            for (int i = 0; i < active.length(); i++) {
                JSONObject note = active.getJSONObject(i);
                LinearLayout card = column();
                card.setBackground(shape(0xfff9fbff, 26));
                card.setPadding(dp(18), dp(22), dp(18), dp(18));
                Date start = new Date(note.getLong("startsAt"));
                String date = new SimpleDateFormat("d MMMM", Locale.forLanguageTag("ru")).format(start);
                card.addView(text("Начало · " + date + " · " + DateFormat.getTimeFormat(this).format(start),
                    14, 0xff395e9e));
                TextView title = text(note.getString("title"), 23, 0xff122955);
                title.setPadding(0, dp(10), 0, dp(22));
                card.addView(title);
                card.addView(dismissButton(note));
                LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT);
                params.topMargin = dp(18);
                signals.addView(card, params);
            }
        } catch (Exception error) {
            android.util.Log.e("NoteAlarms", "Unable to show alarm screen", error);
            finish();
        }
    }
}
