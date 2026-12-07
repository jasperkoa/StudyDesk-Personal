package com.studydesk.personal.screentime;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

final class CampusUsage {
    private static final String CONSENT_SERVER = "consentServer";
    private static final String CONSENT_VERSION = "consentVersion";
    private static final String DEVICE_ID = "deviceId";
    private static final String TODAY = "lastLiveDay";
    private static final String YESTERDAY = "lastCompletedDay";
    private static final String LAST_SENT = "lastSent";
    private static final String DETAIL = "detail";
    private static final int MAX_BODY_BYTES = 192 * 1024;
    private static final long FOREGROUND_INTERVAL_MS = 15 * 60_000;

    private CampusUsage() {}

    static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("campus-android-usage", Context.MODE_PRIVATE);
    }

    static boolean enabled(Context context) {
        return enabled(preferences(context), CampusFocus.profile(context));
    }

    private static boolean enabled(SharedPreferences saved, CampusFocus.Profile profile) {
        return profile.configured() && profile.url.equals(saved.getString(CONSENT_SERVER, ""));
    }

    static synchronized void setEnabled(Context context, boolean enable) throws IOException {
        SharedPreferences saved = preferences(context);
        CampusFocus.Profile profile = CampusFocus.profile(context);
        if (enable && !profile.configured()) throw new IOException("请先连接校园同步。");
        if (enable && !UsageReader.hasUsageAccess(context)) throw new IOException("请先授权使用情况访问。");

        SharedPreferences.Editor edit = saved.edit()
                .putLong(CONSENT_VERSION, saved.getLong(CONSENT_VERSION, 0) + 1)
                .remove(TODAY).remove(YESTERDAY).remove(LAST_SENT).remove(DETAIL);
        if (enable) {
            edit.putString(CONSENT_SERVER, profile.url);
            if (!saved.contains(DEVICE_ID)) edit.putString(DEVICE_ID, UUID.randomUUID().toString());
        } else {
            edit.remove(CONSENT_SERVER);
        }
        if (!edit.commit()) throw new IOException("未能保存安卓用量同步设置。");
    }

    static long lastSent(Context context) {
        return preferences(context).getLong(LAST_SENT, 0);
    }

    static String detail(Context context) {
        return preferences(context).getString(DETAIL, "");
    }

    static boolean recentlySentToday(Context context, long now) {
        SharedPreferences saved = preferences(context);
        long elapsed = now - saved.getLong(LAST_SENT, 0);
        return saved.getString(TODAY, "").equals(LocalDate.now().toString())
                && elapsed >= 0 && elapsed < FOREGROUND_INTERVAL_MS;
    }

    static void upload(Context context, CampusFocus.Poll transfer) throws IOException {
        CampusFocus.Profile profile = CampusFocus.profile(context);
        SharedPreferences saved = preferences(context);
        long consent = saved.getLong(CONSENT_VERSION, 0);
        long now = System.currentTimeMillis();
        LocalDate today = Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault()).toLocalDate();
        try {
            if (!canUpload(context, profile, consent, transfer)) return;
            String device = saved.getString(DEVICE_ID, "");
            LocalDate yesterday = today.minusDays(1);
            boolean todaySent = uploadDay(context, profile, consent, transfer, device, today, now, true);
            boolean yesterdaySent = yesterday.toString().equals(saved.getString(YESTERDAY, ""))
                    || uploadDay(context, profile, consent, transfer, device, yesterday, now, false);
            String detail = todaySent && yesterdaySent ? "今天和昨天的安卓用量已同步。"
                    : todaySent ? "今天的用量已同步，系统尚未提供昨天的完整记录。"
                    : yesterdaySent ? "昨天的用量已同步，系统尚未提供今天的完整记录。"
                    : "系统尚未提供今天和昨天的完整用量记录。";
            saveDetail(context, profile, consent, transfer, detail);
        } catch (IOException error) {
            saveDetail(context, profile, consent, transfer, error.getMessage());
            throw error;
        }
    }

    private static boolean uploadDay(Context context, CampusFocus.Profile profile, long consent,
            CampusFocus.Poll transfer, String device, LocalDate day, long now, boolean live) throws IOException {
        if (!canUpload(context, profile, consent, transfer)) return false;
        ScreenTotals.Result screen = live ? UsageReader.read(context, day, now)
                : UsageReader.readCompleted(context, day, now);
        if (screen == null || !screen.complete || screen.minutes < 0 || screen.minutes > 1500) return false;
        List<AppUsageReader.Row> rows = AppUsageReader.read(context, day, now);
        if (rows == null) return false;
        String name = AppUsageReports.cleanLabel(Build.MANUFACTURER + " " + Build.MODEL);
        String report = encode(device, name.isEmpty() ? "Android" : name, now, screen.minutes, rows);
        if (report == null || !canUpload(context, profile, consent, transfer)) return false;
        CampusFocus.uploadUsage(profile, day, report, transfer);
        markSent(context, profile, consent, transfer, day, live);
        return true;
    }

    static String encode(String device, String name, long capturedAt, int minutes, List<AppUsageReader.Row> rows)
            throws IOException {
        String apps = AppUsageReports.encodeRows(rows, MAX_BODY_BYTES - 1024);
        if (apps == null) return null;
        try {
            String body = new JSONObject().put("deviceId", device).put("deviceName", name)
                    .put("capturedAt", capturedAt).put("totalMinutes", minutes)
                    .put("apps", new JSONArray(apps)).toString();
            if (body.getBytes(StandardCharsets.UTF_8).length > MAX_BODY_BYTES) {
                throw new IOException("安卓用量报告超过校园服务器的大小限制。");
            }
            return body;
        } catch (JSONException error) {
            throw new IOException("无法生成安卓用量报告。", error);
        }
    }

    private static boolean canUpload(Context context, CampusFocus.Profile profile, long consent, CampusFocus.Poll transfer) {
        SharedPreferences saved = preferences(context);
        return !transfer.isCanceled() && CampusFocus.profile(context).generation == profile.generation
                && enabled(saved, profile) && saved.getLong(CONSENT_VERSION, 0) == consent
                && UsageReader.hasUsageAccess(context);
    }

    private static synchronized void markSent(Context context, CampusFocus.Profile profile, long consent,
            CampusFocus.Poll transfer, LocalDate day, boolean live) {
        if (!canUpload(context, profile, consent, transfer)) return;
        preferences(context).edit().putString(live ? TODAY : YESTERDAY, day.toString())
                .putLong(LAST_SENT, System.currentTimeMillis()).apply();
    }

    private static synchronized void saveDetail(Context context, CampusFocus.Profile profile, long consent,
            CampusFocus.Poll transfer, String message) {
        if (canUpload(context, profile, consent, transfer)) {
            preferences(context).edit().putString(DETAIL, message).apply();
        }
    }
}
