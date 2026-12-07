package com.studydesk.personal.screentime;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.InputFilter;
import android.text.InputType;
import android.text.method.PasswordTransformationMethod;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.IOException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

public final class MainActivity extends Activity {
    private static final int BACKGROUND = 0xfff4f7f4;
    private static final int TEXT = 0xff192d23;
    private static final int SUBTLE = 0xff4d6458;
    private static final int ACCENT = 0xff1d674a;
    private static final int BORDER = 0xffcad8ce;
    private static final int WHITE = 0xffffffff;
    private static final int WARNING = 0xff8d4516;
    private static final int FOCUS_NOTIFICATION_REQUEST = 1;
    private static final int APP_USAGE_PREVIEW_ROWS = 5;
    private final ExecutorService reader = Executors.newSingleThreadExecutor();
    private final ExecutorService campusReader = Executors.newSingleThreadExecutor();
    private final ExecutorService campusActions = Executors.newSingleThreadExecutor();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Runnable refreshFocus = this::showFocusTimer;
    private TextView reportDate;
    private TextView status;
    private Button today;
    private Button yesterday;
    private Button grant;
    private TextView appUsageStatus;
    private LinearLayout appUsageRows;
    private Button appUsageMore;
    private List<AppUsageReader.Row> appUsage = Collections.emptyList();
    private boolean showAllApps;
    private EditText focusMinutes;
    private TextView focusCountdown;
    private TextView focusToday;
    private TextView focusError;
    private Button focusStart;
    private Button focusPause;
    private Button focusFinish;
    private Button focusCancel;
    private Button focusNotify;
    private Button focusExact;
    private Button campusSettings;
    private TextView campusStatus;
    private CampusFocus.Poll campusPoll;
    private Future<?> campusWatch;
    private boolean campusOnline;
    private boolean campusBusy;
    private String campusConnectionError = "";
    private int dayOffset;
    private int requestId;
    private boolean resumed;
    private SharedPreferences preferences;
    private LinearLayout campusUsageControls;
    private CheckBox campusUsageUpload;
    private Button campusUsageRefresh;
    private TextView campusUsageStatus;
    private final SharedPreferences.OnSharedPreferenceChangeListener usageChanged =
            (saved, key) -> {
                if (resumed) showCampusUsage();
            };

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        preferences = getSharedPreferences("mail-profile", MODE_PRIVATE);
        if (state != null) {
            dayOffset = state.getInt("dayOffset");
            showAllApps = state.getBoolean("showAllApps");
        }
        buildView();
        if (state != null) focusMinutes.setText(state.getString("focusMinutes", focusMinutes.getText().toString()));
    }


    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        try {
            FocusTimer.restore(this);
            CampusFocus.restore(this);
            CampusFocusUploadJob.enqueue(this);
            showFocusTimer();
        } catch (IllegalStateException error) {
            focusError.setText(error.getMessage());
        }
        updateFocusControls();
        watchCampusFocus();
        CampusUsage.preferences(this).registerOnSharedPreferenceChangeListener(usageChanged);
        showCampusUsage();
        CampusUsageJob.request(this, false);
        loadReport();
    }

    @Override
    protected void onPause() {
        resumed = false;
        ui.removeCallbacks(refreshFocus);
        CampusUsage.preferences(this).unregisterOnSharedPreferenceChangeListener(usageChanged);
        stopWatchingCampusFocus();
        super.onPause();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putString("focusMinutes", focusMinutes.getText().toString());
        state.putInt("dayOffset", dayOffset);
        state.putBoolean("showAllApps", showAllApps);
    }


    @Override
    protected void onDestroy() {
        reader.shutdownNow();
        campusReader.shutdownNow();
        campusActions.shutdownNow();
        super.onDestroy();
    }

    private void buildView() {
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(BACKGROUND);
        scroll.setFillViewport(true);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setFocusableInTouchMode(true);
        root.setPadding(dp(20), dp(24), dp(20), dp(24));
        scroll.addView(root);

        add(root, label("学习桌面", 14, ACCENT, true), 0);
        add(root, label("屏幕使用时间", 29, TEXT, true), 6);
        buildUsageReport(root);
        buildFocusTimer(root);
        buildLocalArchive(root);
        setContentView(scroll);
    }

    private void buildUsageReport(LinearLayout root) {
        LinearLayout report = card(root);
        add(report, label("应用使用时长", 19, TEXT, true), 0);
        LinearLayout days = new LinearLayout(this);
        today = button("今天", false, () -> changeDay(0));
        yesterday = button("昨天", false, () -> changeDay(1));
        days.addView(today, new LinearLayout.LayoutParams(0, dp(44), 1));
        LinearLayout.LayoutParams yesterdayParams = new LinearLayout.LayoutParams(0, dp(44), 1);
        yesterdayParams.leftMargin = dp(8);
        days.addView(yesterday, yesterdayParams);
        add(report, days, 12);
        reportDate = label("", 14, SUBTLE, false);
        add(report, reportDate, 14);
        appUsageStatus = label("", 14, SUBTLE, false);
        appUsageStatus.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        add(report, appUsageStatus, 4);
        grant = button("授权使用情况访问", false, this::openUsageSettings);
        add(report, grant, 12);
        appUsageRows = new LinearLayout(this);
        appUsageRows.setOrientation(LinearLayout.VERTICAL);
        add(report, appUsageRows, 0);
        appUsageMore = button("", false, () -> {
            showAllApps = !showAllApps;
            renderAppUsageRows();
        });
        appUsageMore.setVisibility(View.GONE);
        add(report, appUsageMore, 10);

        add(report, label("总亮屏时长（分钟）", 15, TEXT, true), 16);
        status = label("", 14, SUBTLE, false);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        add(report, status, 4);
        add(report, button("重新读取系统", false, this::loadReport), 10);
        campusUsageControls = new LinearLayout(this);
        campusUsageControls.setOrientation(LinearLayout.VERTICAL);
        add(report, campusUsageControls, 12);
        campusUsageUpload = new CheckBox(this);
        campusUsageUpload.setText("通过校园网同步安卓用量");
        campusUsageUpload.setTextColor(TEXT);
        campusUsageUpload.setOnClickListener(view -> changeCampusUsage());
        add(campusUsageControls, campusUsageUpload, 0);
        add(campusUsageControls, label("上传亮屏总时长、应用名称和各应用前台时长。", 13, SUBTLE, false), 4);
        campusUsageStatus = label("", 13, SUBTLE, false);
        campusUsageStatus.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        add(campusUsageControls, campusUsageStatus, 6);
        campusUsageRefresh = button("立即同步今天和昨天", false, () -> requestCampusUsage(true));
        add(campusUsageControls, campusUsageRefresh, 6);
    }

    private void showCampusUsage() {
        campusUsageControls.setVisibility(CampusFocus.configured(this) ? View.VISIBLE : View.GONE);
        boolean enabled = CampusUsage.enabled(this);
        boolean access = UsageReader.hasUsageAccess(this);
        campusUsageUpload.setChecked(enabled);
        campusUsageUpload.setEnabled(access || enabled);
        campusUsageRefresh.setVisibility(enabled ? View.VISIBLE : View.GONE);
        campusUsageRefresh.setEnabled(access);
        String detail;
        if (!access) detail = "请先授权使用情况访问。";
        else if (!enabled) detail = "同步已关闭。";
        else {
            detail = CampusUsage.detail(this);
            if (detail.isEmpty()) detail = "等待校园网同步。";
            long lastSent = CampusUsage.lastSent(this);
            if (lastSent > 0) detail += "\n上次上传 " + DateTimeFormatter.ofPattern("MM-dd HH:mm")
                    .format(Instant.ofEpochMilli(lastSent).atZone(ZoneId.systemDefault()));
        }
        campusUsageStatus.setText(detail);
    }

    private void changeCampusUsage() {
        try {
            boolean enabled = campusUsageUpload.isChecked();
            CampusUsage.setEnabled(this, enabled);
            requestCampusUsage(enabled);
        } catch (IOException error) {
            showCampusUsage();
            campusUsageStatus.setText(error.getMessage());
        }
    }

    private void requestCampusUsage(boolean immediate) {
        boolean scheduled = CampusUsageJob.request(this, immediate);
        showCampusUsage();
        if (immediate) campusUsageStatus.setText(scheduled ? "等待校园网同步…" : "未能登记用量同步，请重试。");
    }


    private void buildFocusTimer(LinearLayout root) {
        LinearLayout focus = card(root);
        add(focus, label("专注计时", 19, TEXT, true), 0);
        campusStatus = label("", 14, SUBTLE, false);
        campusStatus.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        add(focus, campusStatus, 6);
        focusToday = label("", 14, SUBTLE, false);
        add(focus, focusToday, 5);
        focusMinutes = input("时长（分钟）", InputType.TYPE_CLASS_NUMBER);
        focusMinutes.setContentDescription("专注时长（分钟）");
        focusMinutes.setFilters(new InputFilter[] { new InputFilter.LengthFilter(3) });
        focusMinutes.setText(Integer.toString(FocusTimer.chosenMinutes(this)));
        add(focus, label("时长（分钟）", 15, TEXT, true), 12);
        add(focus, focusMinutes, 4);
        focusCountdown = label("", 27, TEXT, true);
        add(focus, focusCountdown, 8);
        focusStart = button("开始专注", true, this::startFocusTimer);
        focusPause = button("暂停", true, this::toggleCampusFocus);
        focusFinish = button("结束并记录", false, () -> sendCampusAction("complete", 0));
        focusCancel = button("取消专注", false, this::cancelFocusTimer);
        add(focus, focusStart, 10);
        add(focus, focusPause, 10);
        add(focus, focusFinish, 10);
        add(focus, focusCancel, 10);
        focusNotify = button("开启专注完成提醒", false, this::enableFocusNotification);
        focusExact = button("开启准点提醒（后台提醒可能延迟）", false, this::enableFocusExactAlarm);
        add(focus, focusNotify, 8);
        add(focus, focusExact, 8);
        campusSettings = button("设置校园同步", false, this::openCampusSettings);
        add(focus, campusSettings, 8);
        focusError = label("", 13, WARNING, false);
        focusError.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        add(focus, focusError, 4);
        FocusTimer.createNotificationChannel(this);
    }

    private void startFocusTimer() {
        focusError.setText("");
        String entered = focusMinutes.getText().toString().trim();
        if (!entered.matches("[0-9]{1,3}") || Integer.parseInt(entered) < 1
                || Integer.parseInt(entered) > FocusTimer.MAX_MINUTES) {
            focusMinutes.setError("请填写 1 至 120 的整数分钟。");
            return;
        }
        int minutes = Integer.parseInt(entered);
        if (CampusFocus.profile(this).configured()) {
            sendCampusAction("start", minutes);
            return;
        }
        try {
            FocusTimer.start(this, minutes);
            focusMinutes.clearFocus();
            showFocusTimer();
        } catch (IllegalArgumentException error) {
            focusMinutes.setError(error.getMessage());
        } catch (IllegalStateException error) {
            focusError.setText(error.getMessage());
        }
    }

    private void cancelFocusTimer() {
        focusError.setText("");
        if (CampusFocus.profile(this).configured()) {
            sendCampusAction("cancel", 0);
            return;
        }
        try {
            FocusTimer.cancel(this);
            showFocusTimer();
        } catch (IllegalStateException error) {
            focusError.setText(error.getMessage());
        }
    }

    private void showFocusTimer() {
        ui.removeCallbacks(refreshFocus);
        FocusTimer.Status status;
        CampusFocus.Status shared;
        try {
            status = FocusTimer.status(this);
            CampusFocus.checkDeadline(this);
            shared = CampusFocus.status(this);
        } catch (IllegalStateException error) {
            focusError.setText(error.getMessage());
            return;
        }
        FocusTimer.Day completed = status.today;
        focusToday.setText((shared.configured ? "本机独立：" : "")
                + (completed == null ? "今天完成 0 次 · 0 分钟"
                : "今天完成 " + completed.sessions + " 次 · " + completed.minutes + " 分钟"));
        boolean active = shared.configured ? shared.active() : status.remainingMillis > 0;
        boolean canControl = !campusBusy && (!shared.configured || campusOnline);
        focusMinutes.setEnabled(!active && !campusBusy);
        focusStart.setVisibility(active ? View.GONE : View.VISIBLE);
        focusStart.setEnabled(canControl);
        focusPause.setVisibility(shared.configured && active ? View.VISIBLE : View.GONE);
        focusPause.setText(shared.running() ? "暂停" : "继续");
        focusPause.setEnabled(canControl);
        focusFinish.setVisibility(shared.configured && active ? View.VISIBLE : View.GONE);
        focusFinish.setEnabled(canControl);
        focusCancel.setVisibility(active ? View.VISIBLE : View.GONE);
        focusCancel.setEnabled(canControl);
        focusCountdown.setVisibility(active ? View.VISIBLE : View.GONE);
        campusSettings.setEnabled(!campusBusy);
        campusSettings.setText(shared.configured ? "管理校园同步" : "设置校园同步");
        showCampusFocusStatus(shared);
        if (active) {
            long remaining = shared.configured ? shared.remainingMs : status.remainingMillis;
            long seconds = (remaining + 999) / 1000;
            focusCountdown.setText(String.format(Locale.ROOT, "剩余 %02d:%02d", seconds / 60, seconds % 60));
            if (resumed && (!shared.configured || shared.running())) {
                ui.postDelayed(refreshFocus, remaining == 0 ? 100 : (remaining - 1) % 1000 + 1);
            }
        }
    }

    private void showCampusFocusStatus(CampusFocus.Status shared) {
        if (!shared.configured) {
            campusStatus.setText("独立计时");
            return;
        }
        String label = campusOnline ? "校园同步已连接" : "校园同步等待连接";
        if (shared.session != null) {
            if (shared.active()) {
                label += " · " + shared.session.title + (shared.running() ? " · 进行中" : " · 已暂停");
            } else if (shared.locallyFinished || "completed".equals(shared.session.status)) {
                label += " · 本次共享专注已完成";
            }
        }
        if (CampusFocus.hasPending(this)) label += " · 完成记录待同步";
        if (!campusConnectionError.isEmpty()) label += "\n" + campusConnectionError;
        campusStatus.setText(label);
    }

    private void toggleCampusFocus() {
        CampusFocus.Status shared = CampusFocus.status(this);
        if (shared.active()) sendCampusAction(shared.running() ? "pause" : "resume", 0);
    }

    private void sendCampusAction(String action, int minutes) {
        if (campusBusy || !campusOnline) return;
        CampusFocus.Profile profile = CampusFocus.profile(this);
        runCampusAction(() -> CampusFocus.command(getApplicationContext(), profile, action, minutes), false);
    }

    private interface CampusAction {
        void run() throws IOException;
    }

    private void runCampusAction(CampusAction action, boolean refreshConnection) {
        campusBusy = true;
        focusError.setText("");
        showFocusTimer();
        campusActions.execute(() -> {
            String failure = "";
            try {
                action.run();
            } catch (IOException | IllegalStateException error) {
                failure = error.getMessage();
            }
            String result = failure;
            ui.post(() -> {
                if (isDestroyed()) return;
                campusBusy = false;
                focusError.setText(result);
                if (refreshConnection && result.isEmpty()) {
                    watchCampusFocus();
                    requestCampusUsage(false);
                }
                showFocusTimer();
            });
        });
    }

    private void openCampusSettings() {
        CampusFocus.Profile profile = CampusFocus.profile(this);
        LinearLayout fields = new LinearLayout(this);
        fields.setOrientation(LinearLayout.VERTICAL);
        fields.setPadding(dp(22), dp(8), dp(22), 0);
        EditText address = input("https://校内服务器/同步路径", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setContentDescription("校园同步服务器地址");
        address.setText(profile.url);
        EditText token = input(profile.configured() ? "访问令牌（留空沿用）" : "电脑设置中的共享访问令牌",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        token.setContentDescription("校园同步访问令牌");
        token.setSaveEnabled(false);
        token.setTransformationMethod(new PasswordTransformationMethod() {
            @Override
            public void onTextChanged(CharSequence text, int start, int before, int count) {
                // Keep the most recently typed character masked as well.
            }
        });
        add(fields, address, 0);
        add(fields, token, 8);
        AlertDialog.Builder dialog = new AlertDialog.Builder(this).setTitle("校园共享倒计时")
                .setView(fields).setNegativeButton("取消", null)
                .setPositiveButton("连接", (box, which) -> {
                    String url = address.getText().toString();
                    String secret = token.getText().toString().trim();
                    token.setText("");
                    runCampusAction(() -> CampusFocus.connect(getApplicationContext(), url, secret), true);
                });
        if (profile.configured()) {
            dialog.setNeutralButton("断开", (box, which) ->
                    runCampusAction(() -> CampusFocus.disconnect(getApplicationContext()), true));
        }
        dialog.show();
    }

    private void watchCampusFocus() {
        stopWatchingCampusFocus();
        CampusFocus.Profile profile = CampusFocus.profile(this);
        if (!resumed || !profile.configured()) return;
        CampusFocus.Poll poll = new CampusFocus.Poll();
        campusPoll = poll;
        Context application = getApplicationContext();
        campusWatch = campusReader.submit(() -> {
            long since = -1;
            while (!Thread.currentThread().isInterrupted() && !poll.isCanceled()) {
                try {
                    if (CampusFocus.hasPending(application)) CampusFocus.uploadPending(application, profile);
                    CampusFocus.poll(application, profile, since, poll);
                    since = CampusFocus.revision(application);
                    campusConnectionChanged(poll, true, "");
                } catch (IOException | IllegalStateException error) {
                    if (Thread.currentThread().isInterrupted() || poll.isCanceled()) break;
                    since = -1;
                    campusConnectionChanged(poll, false, error.getMessage());
                    try {
                        Thread.sleep(1_500);
                    } catch (InterruptedException stopped) {
                        Thread.currentThread().interrupt();
                    }
                }
            }
        });
    }

    private void stopWatchingCampusFocus() {
        if (campusPoll != null) campusPoll.cancel();
        if (campusWatch != null) campusWatch.cancel(true);
        campusPoll = null;
        campusWatch = null;
        campusOnline = false;
        campusConnectionError = "";
    }

    private void campusConnectionChanged(CampusFocus.Poll poll, boolean online, String failure) {
        ui.post(() -> {
            if (campusPoll != poll || !resumed || isDestroyed()) return;
            campusOnline = online;
            campusConnectionError = failure == null ? "" : failure;
            showFocusTimer();
        });
    }

    private void updateFocusControls() {
        boolean canNotify = FocusTimer.canNotify(this);
        focusNotify.setVisibility(canNotify ? View.GONE : View.VISIBLE);
        focusExact.setVisibility(canNotify && !FocusTimer.canScheduleExactly(this) ? View.VISIBLE : View.GONE);
    }

    private void enableFocusNotification() {
        String permission = Manifest.permission.POST_NOTIFICATIONS;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED
                && (!preferences.getBoolean("askedFocusNotifications", false)
                    || shouldShowRequestPermissionRationale(permission))) {
            preferences.edit().putBoolean("askedFocusNotifications", true).apply();
            requestPermissions(new String[] { permission }, FOCUS_NOTIFICATION_REQUEST);
            return;
        }
        try {
            boolean appEnabled = getSystemService(NotificationManager.class).areNotificationsEnabled();
            Intent settings = new Intent(appEnabled ? Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS
                    : Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
            if (appEnabled) settings.putExtra(Settings.EXTRA_CHANNEL_ID, FocusTimer.CHANNEL_ID);
            startActivity(settings);
        } catch (ActivityNotFoundException error) {
            focusError.setText("请在系统设置中打开「学习桌面」的应用通知。");
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == FOCUS_NOTIFICATION_REQUEST) updateFocusControls();
    }

    private void enableFocusExactAlarm() {
        try {
            startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                    Uri.fromParts("package", getPackageName(), null)));
        } catch (ActivityNotFoundException error) {
            focusError.setText("请在系统设置中打开「学习桌面」的闹钟和提醒权限。");
        }
    }

    private void buildLocalArchive(LinearLayout root) {
        LocalArchive archive = LocalArchive.read(this);
        if (archive.usage.isEmpty() && archive.tasks.isEmpty()) return;
        LinearLayout card = card(root);
        add(card, label("本机历史记录", 19, TEXT, true), 0);
        LinearLayout contents = new LinearLayout(this);
        contents.setOrientation(LinearLayout.VERTICAL);
        contents.setVisibility(View.GONE);
        Button toggle = button("展开本机历史", false, () -> {
            boolean show = contents.getVisibility() != View.VISIBLE;
            contents.setVisibility(show ? View.VISIBLE : View.GONE);
            ((Button) card.getChildAt(1)).setText(show ? "收起本机历史" : "展开本机历史");
        });
        add(card, toggle, 6);
        add(card, contents, 6);
        if (!archive.usage.isEmpty()) {
            add(contents, label("设备用量", 15, TEXT, true), 4);
            for (String usage : archive.usage) add(contents, label(usage, 14, SUBTLE, false), 4);
        }
        if (!archive.tasks.isEmpty()) {
            add(contents, label("已缓存任务（只读）", 15, TEXT, true), 12);
            for (String task : archive.tasks) add(contents, label(task, 14, SUBTLE, false), 4);
        }
    }


    private void openUsageSettings() {
        try {
            startActivity(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS));
        } catch (ActivityNotFoundException error) {
            appUsageStatus.setText("请在系统设置中搜索「使用情况访问权限」，然后允许学习桌面读取。");
            appUsageStatus.setTextColor(WARNING);
        }
    }

    private void changeDay(int offset) {
        if (dayOffset == offset) return;
        dayOffset = offset;
        showAllApps = false;
        loadReport();
    }

    private void loadReport() {
        int id = ++requestId;
        ZoneId zone = ZoneId.systemDefault();
        LocalDate date = LocalDate.now(zone).minusDays(dayOffset);
        styleButton(today, dayOffset == 0);
        styleButton(yesterday, dayOffset == 1);
        today.setSelected(dayOffset == 0);
        yesterday.setSelected(dayOffset == 1);
        reportDate.setText(date.toString());
        boolean access = UsageReader.hasUsageAccess(this);
        grant.setVisibility(access ? View.GONE : View.VISIBLE);
        appUsage = Collections.emptyList();
        renderAppUsageRows();
        appUsageStatus.setTextColor(SUBTLE);
        appUsageStatus.setText(access ? "正在读取系统应用事件…" : "允许使用情况访问后可查看各个应用的时长。");
        setStatus(access ? "正在读取系统屏幕事件…" : "授权后可读取系统亮屏时长。", SUBTLE);
        if (!access) return;
        reader.execute(() -> {
            long now = Instant.now().toEpochMilli();
            List<AppUsageReader.Row> apps = AppUsageReader.read(this, date, now);
            ScreenTotals.Result result = UsageReader.read(this, date, now);
            runOnUiThread(() -> {
                if (isDestroyed() || id != requestId) return;
                displayAppUsage(apps);
                if (result == null || !result.hasEvents) {
                    setStatus("系统没有提供这一天的屏幕事件。", WARNING);
                } else {
                    String minutes = result.minutes + " 分钟";
                    setStatus(result.complete ? minutes : minutes + " · 系统事件覆盖不完整",
                            result.complete ? SUBTLE : WARNING);
                }
            });
        });
    }

    private void displayAppUsage(List<AppUsageReader.Row> apps) {
        appUsage = apps == null ? Collections.emptyList() : apps;
        renderAppUsageRows();
        appUsageStatus.setTextColor(apps == null ? WARNING : SUBTLE);
        if (apps == null) {
            appUsageStatus.setText("系统未提供这一天的完整应用记录。");
        } else if (apps.isEmpty()) {
            appUsageStatus.setText("这一天暂无应用前台使用记录。");
        } else {
            appUsageStatus.setText("按前台使用时长排序，分屏时可同时计入多个应用。");
        }
    }

    private void renderAppUsageRows() {
        appUsageRows.removeAllViews();
        int visible = showAllApps ? appUsage.size() : Math.min(APP_USAGE_PREVIEW_ROWS, appUsage.size());
        for (AppUsageReader.Row usage : appUsage.subList(0, visible)) {
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setMinimumHeight(dp(32));
            TextView name = label(usage.label, 15, TEXT, false);
            row.addView(name, new LinearLayout.LayoutParams(0, -2, 1));
            TextView duration = label(formatAppUsage(usage.seconds), 14, ACCENT, false);
            duration.setPadding(dp(8), 0, 0, 0);
            row.addView(duration);
            add(appUsageRows, row, 4);
        }
        appUsageMore.setVisibility(appUsage.size() > APP_USAGE_PREVIEW_ROWS ? View.VISIBLE : View.GONE);
        appUsageMore.setText(showAllApps ? "收起应用列表" : "显示全部 " + appUsage.size() + " 个应用");
    }

    private static String formatAppUsage(int seconds) {
        int hours = seconds / 3600;
        int minutes = seconds / 60 % 60;
        int remaining = seconds % 60;
        if (hours > 0) return hours + " 小时 " + minutes + " 分 " + remaining + " 秒";
        if (minutes > 0) return minutes + " 分 " + remaining + " 秒";
        return remaining + " 秒";
    }

    private void setStatus(String message, int color) {
        status.setText(message);
        status.setTextColor(color);
    }

    private LinearLayout card(LinearLayout parent) {
        LinearLayout result = new LinearLayout(this);
        result.setOrientation(LinearLayout.VERTICAL);
        result.setPadding(dp(16), dp(16), dp(16), dp(16));
        result.setBackground(shape(WHITE, 18, BORDER));
        add(parent, result, 18);
        return result;
    }

    private TextView label(String text, float size, int color, boolean bold) {
        TextView result = new TextView(this);
        result.setText(text);
        result.setTextSize(size);
        result.setTextColor(color);
        result.setLineSpacing(dp(2), 1);
        if (bold) result.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return result;
    }

    private EditText input(String hint, int type) {
        EditText result = new EditText(this);
        result.setSingleLine(true);
        result.setInputType(type);
        result.setTextSize(16);
        result.setTextColor(TEXT);
        result.setHintTextColor(SUBTLE);
        result.setHint(hint);
        result.setMinHeight(dp(48));
        result.setPadding(dp(12), dp(8), dp(12), dp(8));
        result.setBackground(shape(WHITE, 10, BORDER));
        result.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        return result;
    }

    private Button button(String text, boolean primary, Runnable action) {
        Button result = new Button(this);
        result.setAllCaps(false);
        result.setText(text);
        result.setTextSize(15);
        result.setMinHeight(dp(46));
        result.setOnClickListener(view -> action.run());
        styleButton(result, primary);
        return result;
    }

    private void styleButton(Button button, boolean primary) {
        button.setTextColor(primary ? WHITE : ACCENT);
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x301d674a),
                shape(primary ? ACCENT : BACKGROUND, 10, primary ? ACCENT : BORDER), null));
    }

    private GradientDrawable shape(int fill, int radius, int stroke) {
        GradientDrawable result = new GradientDrawable();
        result.setColor(fill);
        result.setCornerRadius(dp(radius));
        result.setStroke(dp(1), stroke);
        return result;
    }

    private void add(LinearLayout parent, View child, int topMargin) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.topMargin = dp(topMargin);
        parent.addView(child, params);
    }

    private int dp(float value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
