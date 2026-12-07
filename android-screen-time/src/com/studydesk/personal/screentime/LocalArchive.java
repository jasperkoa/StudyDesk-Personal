package com.studydesk.personal.screentime;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

final class LocalArchive {
    final List<String> usage = new ArrayList<>();
    final List<String> tasks = new ArrayList<>();

    private LocalArchive() {}

    static LocalArchive read(Context context) {
        LocalArchive archive = new LocalArchive();
        SharedPreferences profile = context.getSharedPreferences("automatic-mail", Context.MODE_PRIVATE);
        for (String day : profile.getStringSet("pendingUsage", Collections.emptySet())) {
            int split = day.indexOf(':');
            if (split > 0) archive.usage.add(day.substring(0, split) + " · 本机安卓 · " + day.substring(split + 1) + " 分钟");
        }

        String recipient = profile.getString("recipient", "").toLowerCase(Locale.ROOT);
        String pair = profile.getString("code", "");
        if (recipient.isEmpty() || pair.isEmpty()) return archive;
        archive.readUsage(context, cacheKey("reports:", recipient + "\n" + pair));
        archive.readTasks(context, cacheKey("tasks:", "imap.qq.com\n" + recipient + "\n" + pair));
        archive.usage.sort(Collections.reverseOrder());
        return archive;
    }

    private void readUsage(Context context, String key) {
        String raw = context.getSharedPreferences("shared-screen-summary", Context.MODE_PRIVATE).getString(key, "");
        if (raw.isEmpty()) return;
        try {
            JSONArray records = new JSONObject(raw).getJSONArray("reports");
            for (int index = 0; index < records.length(); index++) {
                JSONObject item = records.getJSONObject(index);
                String device = item.getString("device");
                if ("android".equals(device)) device = "Android";
                else if ("iphone".equals(device)) device = "iPhone";
                else if ("windows".equals(device)) device = "Windows";
                usage.add(item.getString("date") + " · " + device + " · " + item.getInt("minutes") + " 分钟");
            }
        } catch (JSONException error) {
            Log.w("StudyDeskArchive", "Unable to read locally cached usage history");
        }
    }

    private void readTasks(Context context, String key) {
        String raw = context.getSharedPreferences("shared-task-mailbox", Context.MODE_PRIVATE).getString(key, "");
        if (raw.isEmpty()) return;
        try {
            JSONArray records = new JSONObject(raw).getJSONArray("tasks");
            for (int index = 0; index < records.length(); index++) {
                JSONObject item = records.getJSONObject(index);
                tasks.add((item.getBoolean("done") ? "已完成 · " : "待完成 · ") + item.getString("title"));
            }
        } catch (JSONException error) {
            Log.w("StudyDeskArchive", "Unable to read locally cached tasks");
        }
    }

    private static String cacheKey(String prefix, String scope) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(scope.getBytes(StandardCharsets.UTF_8));
            return prefix + Base64.getUrlEncoder().withoutPadding().encodeToString(hash);
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException("SHA-256 unavailable", error);
        }
    }
}
