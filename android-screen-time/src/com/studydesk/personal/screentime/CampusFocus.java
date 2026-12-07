package com.studydesk.personal.screentime;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.ProviderException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import javax.net.ssl.SSLException;

final class CampusFocus {
    static final String ALARM = "com.studydesk.personal.screentime.CAMPUS_FOCUS_ALARM";
    static final int WAIT_MS = 15_000;

    private static final String SNAPSHOT = "snapshot";
    private static final String PENDING = "completion:";
    private static final String FINISHED = "locallyFinished";

    static final class Profile {
        final String url;
        final String sealedToken;
        final long generation;

        Profile(String url, String sealedToken, long generation) {
            this.url = url;
            this.sealedToken = sealedToken;
            this.generation = generation;
        }

        boolean configured() {
            return !url.isEmpty();
        }
    }

    static final class Session {
        final String id;
        final String title;
        final String status;
        final long plannedMs;
        final long deadlineAt;
        final long remainingMs;
        final long completedAt;

        Session(JSONObject json) throws JSONException {
            id = json.getString("id");
            title = json.getString("title");
            status = json.getString("status");
            plannedMs = json.getLong("plannedMs");
            deadlineAt = json.isNull("deadlineAt") ? 0 : json.getLong("deadlineAt");
            remainingMs = json.getLong("remainingMs");
            completedAt = json.isNull("completedAt") ? 0 : json.getLong("completedAt");
            if (id.isEmpty() || plannedMs < 1_000 || plannedMs > 86_400_000
                    || remainingMs < 0 || remainingMs > plannedMs
                    || !("running".equals(status) || "paused".equals(status)
                    || "completed".equals(status) || "canceled".equals(status))
                    || ("running".equals(status) && deadlineAt <= 0)) {
                throw new JSONException("Invalid focus session");
            }
        }

        JSONObject encode() throws JSONException {
            return new JSONObject().put("id", id).put("title", title).put("status", status)
                    .put("plannedMs", plannedMs).put("remainingMs", remainingMs)
                    .put("deadlineAt", deadlineAt == 0 ? JSONObject.NULL : deadlineAt)
                    .put("completedAt", completedAt == 0 ? JSONObject.NULL : completedAt);
        }

        boolean running() {
            return "running".equals(status);
        }

        boolean paused() {
            return "paused".equals(status);
        }

        String deadlineKey() {
            return id + "@" + deadlineAt;
        }
    }

    static final class Snapshot {
        final long revision;
        final long serverNow;
        final Session session;

        Snapshot(JSONObject json) throws JSONException {
            revision = json.getLong("revision");
            serverNow = json.getLong("serverNow");
            session = json.isNull("session") ? null : new Session(json.getJSONObject("session"));
            if (revision < 0 || serverNow <= 0) throw new JSONException("Invalid focus revision");
        }

        String encode() throws JSONException {
            return new JSONObject().put("revision", revision).put("serverNow", serverNow)
                    .put("session", session == null ? JSONObject.NULL : session.encode()).toString();
        }
    }

    static final class Status {
        final boolean configured;
        final Session session;
        final long remainingMs;
        final boolean locallyFinished;

        Status(boolean configured, Session session, long remainingMs, boolean locallyFinished) {
            this.configured = configured;
            this.session = session;
            this.remainingMs = remainingMs;
            this.locallyFinished = locallyFinished;
        }

        boolean active() {
            return session != null && !locallyFinished && (session.running() || session.paused());
        }

        boolean running() {
            return active() && session.running();
        }
    }

    static final class Poll {
        private HttpURLConnection current;
        private boolean canceled;

        synchronized void open(HttpURLConnection connection) throws InterruptedIOException {
            if (canceled) throw new InterruptedIOException("Focus poll canceled");
            current = connection;
        }

        synchronized void close() {
            current = null;
        }

        synchronized void cancel() {
            canceled = true;
            if (current != null) current.disconnect();
        }

        synchronized boolean isCanceled() {
            return canceled;
        }
    }

    private static final class Reply {
        final Snapshot snapshot;
        final boolean conflict;

        Reply(Snapshot snapshot, boolean conflict) {
            this.snapshot = snapshot;
            this.conflict = conflict;
        }
    }

    private static final class Response {
        final JSONObject json;
        final boolean conflict;

        Response(JSONObject json, boolean conflict) {
            this.json = json;
            this.conflict = conflict;
        }
    }

    private CampusFocus() {}

    static boolean configured(Context context) {
        return !saved(context).getString("url", "").isEmpty();
    }

    static synchronized Profile profile(Context context) {
        SharedPreferences saved = saved(context);
        return new Profile(saved.getString("url", ""), saved.getString("token", ""),
                saved.getLong("generation", 0));
    }

    static void connect(Context context, String address, String token) throws IOException {
        String url = endpoint(address);
        Profile before = profile(context);
        String sealed = before.url.equals(url) ? before.sealedToken : "";
        if (!token.isEmpty()) {
            if (!token.matches("[A-Za-z0-9._~+/=-]{16,256}")) {
                throw new IOException("请填写有效的校园同步访问令牌。");
            }
            try {
                sealed = CampusToken.encrypt(keyIdentity(url), token);
            } catch (GeneralSecurityException | IOException | ProviderException error) {
                throw new IOException("无法保存校园同步安全凭据。");
            }
        }
        if (sealed.isEmpty()) throw new IOException("请填写校园同步访问令牌。");
        Profile candidate = new Profile(url, sealed, before.generation + 1);
        Snapshot verified = request(candidate, "/v1/focus", null, null).snapshot;
        synchronized (CampusFocus.class) {
            if (!isCurrent(context, before)) throw new IOException("校园同步设置已更改，请重试。");
            if (FocusTimer.status(context).remainingMillis > 0) {
                throw new IOException("请先结束本机独立专注，再连接校园同步。");
            }
            requireIdle(context);
            SharedPreferences.Editor update = saved(context).edit().clear()
                    .putString("url", url).putString("token", sealed)
                    .putLong("generation", candidate.generation);
            persist(context, update, verified);
            restore(context);
        }
    }

    static synchronized void disconnect(Context context) throws IOException {
        requireIdle(context);
        SharedPreferences store = saved(context);
        if (!store.edit().clear().putLong("generation", store.getLong("generation", 0) + 1).commit()) {
            throw new IOException("无法保存校园同步设置。");
        }
        FocusTimer.cancelSharedAlarm(context);
    }

    private static void requireIdle(Context context) throws IOException {
        if (status(context).active() || hasPending(context)) {
            throw new IOException("请先结束当前共享专注，并等待记录同步，再更改连接。");
        }
    }

    static synchronized Status status(Context context) {
        SharedPreferences store = saved(context);
        Snapshot snapshot = readSnapshot(store);
        Session session = snapshot == null ? null : snapshot.session;
        boolean finished = session != null && session.running() && wasFinished(store, session);
        long remaining = 0;
        if (session != null) {
            if (session.paused()) remaining = session.remainingMs;
            else if (session.running() && !finished) remaining = Math.max(0, timeLeft(context, store));
        }
        return new Status(profile(context).configured(), session, remaining, finished);
    }

    static synchronized long revision(Context context) {
        Snapshot snapshot = readSnapshot(saved(context));
        return snapshot == null ? -1 : snapshot.revision;
    }

    static void poll(Context context, Profile profile, long since, Poll poll) throws IOException {
        String path = since < 0 ? "/v1/focus"
                : "/v1/focus?afterRevision=" + since + "&waitMs=" + WAIT_MS;
        apply(context, profile, request(profile, path, null, poll).snapshot);
    }

    static void command(Context context, Profile profile, String action, int minutes) throws IOException {
        JSONObject body;
        synchronized (CampusFocus.class) {
            Snapshot snapshot = readSnapshot(saved(context));
            if (!isCurrent(context, profile) || snapshot == null) {
                throw new IOException("正在同步倒计时，请稍后再试。");
            }
            try {
                body = baseCommand(snapshot, action);
                if ("start".equals(action)) {
                    body.put("title", "校园专注").put("plannedMs", minutes * 60_000L);
                } else if (snapshot.session != null) {
                    body.put("sessionId", snapshot.session.id);
                }
            } catch (JSONException error) {
                throw new IOException("无法创建校园专注操作。", error);
            }
        }
        Reply reply = request(profile, "/v1/focus/commands", body.toString(), null);
        apply(context, profile, reply.snapshot);
        if (reply.conflict) throw new IOException("另一台设备已经更新计时，已刷新为最新状态。");
    }

    static synchronized void restore(Context context) {
        SharedPreferences store = saved(context);
        Snapshot snapshot = readSnapshot(store);
        if (snapshot == null || snapshot.session == null || !snapshot.session.running()
                || wasFinished(store, snapshot.session)) return;
        if (timeLeft(context, store) <= 0) finishLocal(context, store, snapshot);
        else schedule(context, store);
    }

    // Rendering may observe zero slightly before AlarmManager delivers its broadcast.
    static synchronized void checkDeadline(Context context) {
        SharedPreferences store = saved(context);
        Snapshot snapshot = readSnapshot(store);
        if (snapshot != null && snapshot.session != null && snapshot.session.running()
                && !wasFinished(store, snapshot.session) && timeLeft(context, store) <= 0) {
            finishLocal(context, store, snapshot);
        }
    }

    private static synchronized void apply(Context context, Profile profile, Snapshot next) throws IOException {
        if (!isCurrent(context, profile)) return;
        SharedPreferences store = saved(context);
        Snapshot before = readSnapshot(store);
        if (before != null && before.revision >= next.revision) return;
        Session previous = before == null ? null : before.session;
        boolean dueByServer = previous != null && previous.running() && next.session != null
                && previous.id.equals(next.session.id) && "completed".equals(next.session.status)
                && previous.deadlineAt == next.session.completedAt && !wasFinished(store, previous);
        SharedPreferences.Editor update = store.edit();
        if (dueByServer) update.putString(FINISHED, previous.deadlineKey());
        persist(context, update, next);
        if (next.session != null && next.session.running() && !wasFinished(store, next.session)) {
            restore(context);
        } else {
            FocusTimer.cancelSharedAlarm(context);
        }
        if (dueByServer) FocusTimer.notifySharedCompletion(context);
    }

    private static void persist(Context context, SharedPreferences.Editor update, Snapshot snapshot) throws IOException {
        try {
            update.putString(SNAPSHOT, snapshot.encode());
        } catch (JSONException error) {
            throw new IOException("无法保存校园专注状态。", error);
        }
        if (snapshot.session != null && snapshot.session.running()) {
            long remaining = Math.max(0, Math.min(snapshot.session.plannedMs,
                    snapshot.session.deadlineAt - snapshot.serverNow));
            update.putLong("elapsedDeadline", SystemClock.elapsedRealtime() + remaining)
                    .putLong("wallDeadline", System.currentTimeMillis() + remaining)
                    .putInt("bootCount", FocusTimer.bootCount(context));
        } else {
            update.remove("elapsedDeadline").remove("wallDeadline").remove("bootCount");
        }
        if (!update.commit()) throw new IOException("无法保存校园专注状态。");
    }

    private static void finishLocal(Context context, SharedPreferences store, Snapshot snapshot) {
        Session session = snapshot.session;
        try {
            String body = baseCommand(snapshot, "complete").put("sessionId", session.id).toString();
            if (!store.edit().putString(FINISHED, session.deadlineKey())
                    .putString(PENDING + session.id, body).commit()) {
                throw new IllegalStateException("无法保存共享专注完成记录。");
            }
        } catch (JSONException error) {
            throw new IllegalStateException("无法保存共享专注完成记录。", error);
        }
        FocusTimer.cancelSharedAlarm(context);
        FocusTimer.notifySharedCompletion(context);
        CampusFocusUploadJob.enqueue(context);
    }

    private static JSONObject baseCommand(Snapshot snapshot, String action) throws JSONException {
        return new JSONObject().put("id", UUID.randomUUID().toString())
                .put("revision", snapshot.revision).put("action", action);
    }

    static synchronized boolean hasPending(Context context) {
        for (String key : saved(context).getAll().keySet()) {
            if (key.startsWith(PENDING)) return true;
        }
        return false;
    }

    static void uploadPending(Context context, Profile profile) throws IOException {
        List<String> keys = new ArrayList<>();
        SharedPreferences store = saved(context);
        for (String key : store.getAll().keySet()) {
            if (key.startsWith(PENDING)) keys.add(key);
        }
        for (String key : keys) {
            String body;
            synchronized (CampusFocus.class) {
                if (!isCurrent(context, profile) || Thread.currentThread().isInterrupted()) return;
                body = store.getString(key, null);
            }
            if (body == null) continue;
            Reply reply = request(profile, "/v1/focus/commands", body, null);
            apply(context, profile, reply.snapshot);
            // A 409 means the same completion already happened or a newer command won.
            synchronized (CampusFocus.class) {
                if (isCurrent(context, profile) && body.equals(store.getString(key, null))
                        && !store.edit().remove(key).commit()) {
                    throw new IOException("无法记录共享专注的同步进度。");
                }
            }
        }
    }

    private static boolean sameBoot(Context context, SharedPreferences store) {
        int boot = FocusTimer.bootCount(context);
        return boot >= 0 && boot == store.getInt("bootCount", -1);
    }

    private static long timeLeft(Context context, SharedPreferences store) {
        return sameBoot(context, store)
                ? store.getLong("elapsedDeadline", 0) - SystemClock.elapsedRealtime()
                : store.getLong("wallDeadline", 0) - System.currentTimeMillis();
    }

    private static void schedule(Context context, SharedPreferences store) {
        FocusTimer.scheduleSharedAlarm(context, sameBoot(context, store),
                store.getLong("wallDeadline", 0), store.getLong("elapsedDeadline", 0));
    }

    private static boolean wasFinished(SharedPreferences store, Session session) {
        return session.deadlineKey().equals(store.getString(FINISHED, ""));
    }

    private static boolean isCurrent(Context context, Profile profile) {
        return saved(context).getLong("generation", 0) == profile.generation;
    }

    private static SharedPreferences saved(Context context) {
        return context.getSharedPreferences("campus-focus", Context.MODE_PRIVATE);
    }

    private static Snapshot readSnapshot(SharedPreferences store) {
        String raw = store.getString(SNAPSHOT, "");
        if (raw.isEmpty()) return null;
        try {
            return new Snapshot(new JSONObject(raw));
        } catch (JSONException error) {
            throw new IllegalStateException("无法读取本机保存的校园专注状态。", error);
        }
    }

    private static String endpoint(String address) throws IOException {
        try {
            URI url = new URI(address.trim());
            if (!"https".equals(url.getScheme()) || url.getHost() == null || url.getUserInfo() != null
                    || url.getRawQuery() != null || url.getRawFragment() != null) {
                throw new URISyntaxException("", "HTTPS address required");
            }
            return url.toASCIIString().replaceFirst("/+$", "");
        } catch (URISyntaxException error) {
            throw new IOException("请输入完整的校园 HTTPS 服务器地址。");
        }
    }

    private static String keyIdentity(String url) {
        return "studydesk-campus-focus:" + url;
    }

    private static Reply request(Profile profile, String path, String body, Poll poll) throws IOException {
        Response response = exchange(profile, path, body == null ? "GET" : "POST", body, poll,
                poll == null ? 5_000 : WAIT_MS + 5_000, 64 * 1024);
        try {
            return new Reply(new Snapshot(response.json), response.conflict);
        } catch (JSONException error) {
            throw new IOException("校园同步服务器返回了无效状态。");
        }
    }

    static void uploadUsage(Profile profile, LocalDate day, String body, Poll transfer) throws IOException {
        Response response = exchange(profile, "/v1/android-usage/" + day, "PUT", body, transfer,
                5_000, 192 * 1024);
        if (response.json.optJSONObject("report") == null) {
            throw new IOException("校园同步服务器未确认安卓用量记录。");
        }
    }

    private static Response exchange(Profile profile, String path, String method, String body, Poll poll,
            int readTimeout, int responseLimit) throws IOException {
        String token;
        try {
            token = CampusToken.decrypt(keyIdentity(profile.url), profile.sealedToken);
        } catch (GeneralSecurityException | IOException | ProviderException error) {
            throw new IOException("无法打开本机访问令牌，请重新配置校园同步。");
        }

        HttpURLConnection connection = (HttpURLConnection) URI.create(profile.url + path).toURL().openConnection();
        try {
            if (poll != null) poll.open(connection);
            connection.setConnectTimeout(4_000);
            connection.setReadTimeout(readTimeout);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestMethod(method);
            if (body != null) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(bytes);
                }
            }
            int status = connection.getResponseCode();
            if (status == 401 || status == 403) throw new IOException("校园同步授权失败，请检查令牌或设备的校园网地址。");
            if (status != 200 && !("POST".equals(method) && status == 409)) {
                throw new IOException("校园同步服务器未能处理请求（HTTP " + status + "）。");
            }
            try (InputStream input = status == 409 ? connection.getErrorStream() : connection.getInputStream()) {
                if (input == null) throw new IOException("校园同步服务器未返回状态。");
                return new Response(new JSONObject(readBody(input, responseLimit)), status == 409);
            } catch (JSONException error) {
                throw new IOException("校园同步服务器返回了无效状态。");
            }
        } catch (SSLException error) {
            throw new IOException("无法验证校园 HTTPS 连接。");
        } catch (java.net.ConnectException | java.net.SocketTimeoutException | java.net.UnknownHostException error) {
            throw new IOException("暂时无法连到校园同步服务器，请检查校园网。");
        } finally {
            connection.disconnect();
            if (poll != null) poll.close();
        }
    }

    private static String readBody(InputStream input, int limit) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[2048];
        for (int length; (length = input.read(buffer)) != -1;) {
            if (output.size() + length > limit) throw new IOException("校园同步返回内容过大。");
            output.write(buffer, 0, length);
        }
        return output.toString(StandardCharsets.UTF_8.name());
    }
}
