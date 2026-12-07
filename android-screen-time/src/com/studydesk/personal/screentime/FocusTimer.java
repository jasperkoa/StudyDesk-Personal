package com.studydesk.personal.screentime;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.Map;

final class FocusTimer {
    static final String CHANNEL_ID = "focus-completed";
    static final int MAX_MINUTES = 120;
    private static final int DEFAULT_MINUTES = 25;
    private static final String SESSIONS = "sessions@";
    private static final String MINUTES = "minutes@";
    private static final String COMPLETED_AT = "completedAt@";
    private static final int NOTIFICATION_ID = 1;
    private static Integer bootCount;

    static final class Day {
        final String day;
        final int minutes;
        final int sessions;
        final long completedAt;

        private Day(SharedPreferences saved, String day, int sessions) {
            this.day = day;
            this.minutes = saved.getInt(MINUTES + day, 0);
            this.sessions = sessions;
            this.completedAt = saved.getLong(COMPLETED_AT + day, 0);
        }
    }

    static final class Status {
        final long remainingMillis;
        final Day today;

        private Status(long remainingMillis, Day today) {
            this.remainingMillis = remainingMillis;
            this.today = today;
        }
    }

    private static final class Active {
        final int minutes;
        final long dueAt;
        final long dueElapsed;
        final boolean sameBoot;

        private Active(Context context, SharedPreferences saved, long dueAt) {
            this.minutes = saved.getInt("chosenMinutes", DEFAULT_MINUTES);
            this.dueAt = dueAt;
            this.dueElapsed = saved.getLong("dueElapsed", 0);
            int currentBoot = bootCount(context);
            this.sameBoot = currentBoot >= 0 && currentBoot == saved.getInt("bootCount", -1);
        }

        long remainingMillis() {
            return sameBoot ? dueElapsed - SystemClock.elapsedRealtime() : dueAt - System.currentTimeMillis();
        }
    }

    private FocusTimer() {}

    static int chosenMinutes(Context context) {
        return preferences(context).getInt("chosenMinutes", DEFAULT_MINUTES);
    }

    static Status status(Context context) {
        finishIfDue(context);
        synchronized (FocusTimer.class) {
            SharedPreferences saved = preferences(context);
            Active active = active(context, saved);
            String today = LocalDate.now().toString();
            int sessions = saved.getInt(SESSIONS + today, 0);
            return new Status(active == null ? 0 : Math.max(1, active.remainingMillis()),
                    sessions == 0 ? null : new Day(saved, today, sessions));
        }
    }

    static Map<String, Day> completedDays(Context context) {
        finishIfDue(context);
        synchronized (FocusTimer.class) {
            SharedPreferences saved = preferences(context);
            Map<String, Day> days = new HashMap<>();
            for (Map.Entry<String, ?> entry : saved.getAll().entrySet()) {
                if (entry.getKey().startsWith(SESSIONS)) {
                    String day = entry.getKey().substring(SESSIONS.length());
                    days.put(day, new Day(saved, day, (Integer) entry.getValue()));
                }
            }
            return days;
        }
    }

    static void start(Context context, int minutes) {
        if (minutes < 1 || minutes > MAX_MINUTES) {
            throw new IllegalArgumentException("请填写 1 至 120 的整数分钟。");
        }
        finishIfDue(context);
        synchronized (FocusTimer.class) {
            SharedPreferences saved = preferences(context);
            if (active(context, saved) != null) return;
            long duration = minutes * 60_000L;
            save(saved.edit()
                    .putInt("chosenMinutes", minutes)
                    .putLong("dueAt", System.currentTimeMillis() + duration)
                    .putLong("dueElapsed", SystemClock.elapsedRealtime() + duration)
                    .putInt("bootCount", bootCount(context)));
            schedule(context, active(context, saved));
        }
    }

    static void cancel(Context context) {
        int completed = 0;
        synchronized (FocusTimer.class) {
            SharedPreferences saved = preferences(context);
            Active active = active(context, saved);
            if (active == null) return;
            long remaining = active.remainingMillis();
            if (remaining <= 0) {
                completed = recordCompletion(context, saved, active, remaining);
            } else {
                save(clearActive(saved.edit()));
                cancelAlarm(context);
            }
        }
        if (completed > 0) notifyCompletion(context, completed);
    }

    static void restore(Context context) {
        finishIfDue(context);
        synchronized (FocusTimer.class) {
            Active active = active(context, preferences(context));
            if (active != null) schedule(context, active);
        }
    }

    static boolean canScheduleExactly(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                || alarms(context).canScheduleExactAlarms();
    }

    static boolean canNotify(Context context) {
        NotificationManager manager = notificationManager(context);
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL_ID);
        return manager.areNotificationsEnabled() && channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    static void createNotificationChannel(Context context) {
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "专注完成提醒",
                NotificationManager.IMPORTANCE_HIGH);
        notificationManager(context).createNotificationChannel(channel);
    }

    private static void finishIfDue(Context context) {
        int completed;
        synchronized (FocusTimer.class) {
            SharedPreferences saved = preferences(context);
            Active active = active(context, saved);
            if (active == null) return;
            long remaining = active.remainingMillis();
            if (remaining > 0) return;
            completed = recordCompletion(context, saved, active, remaining);
        }
        notifyCompletion(context, completed);
    }

    private static int recordCompletion(Context context, SharedPreferences saved, Active active, long remaining) {
        long completedAt = active.sameBoot ? System.currentTimeMillis() + remaining : active.dueAt;
        String day = Instant.ofEpochMilli(completedAt).atZone(ZoneId.systemDefault()).toLocalDate().toString();
        save(clearActive(saved.edit())
                .putInt(SESSIONS + day, saved.getInt(SESSIONS + day, 0) + 1)
                .putInt(MINUTES + day, saved.getInt(MINUTES + day, 0) + active.minutes)
                .putLong(COMPLETED_AT + day, completedAt));
        cancelAlarm(context);
        return active.minutes;
    }

    private static void notifyCompletion(Context context, int minutes) {
        postCompletion(context, NOTIFICATION_ID, minutes + " 分钟已完成", false);
    }

    static void notifySharedCompletion(Context context) {
        postCompletion(context, 2, "校园共享专注计时已结束", true);
    }

    private static void postCompletion(Context context, int id, String detail, boolean visibleOnLockScreen) {
        createNotificationChannel(context);
        if (canNotify(context)) {
            Intent open = new Intent(context, MainActivity.class)
                    .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent tap = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder notice = new Notification.Builder(context, CHANNEL_ID)
                    .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                    .setCategory(Notification.CATEGORY_REMINDER)
                    .setContentTitle("专注完成")
                    .setContentText(detail)
                    .setAutoCancel(true)
                    .setContentIntent(tap);
            if (visibleOnLockScreen) notice.setVisibility(Notification.VISIBILITY_PUBLIC);
            notificationManager(context).notify(id, notice.build());
        }
    }

    private static void schedule(Context context, Active active) {
        int type = active.sameBoot ? AlarmManager.ELAPSED_REALTIME_WAKEUP : AlarmManager.RTC_WAKEUP;
        long deadline = active.sameBoot ? active.dueElapsed : active.dueAt;
        schedule(context, type, deadline, alarmIntent(context, 0));
    }

    static void scheduleSharedAlarm(Context context, boolean sameBoot, long dueAt, long dueElapsed) {
        schedule(context, sameBoot ? AlarmManager.ELAPSED_REALTIME_WAKEUP : AlarmManager.RTC_WAKEUP,
                sameBoot ? dueElapsed : dueAt, sharedAlarmIntent(context, 0));
    }

    private static void schedule(Context context, int type, long deadline, PendingIntent receiver) {
        AlarmManager manager = alarms(context);
        if (canScheduleExactly(context)) {
            try {
                manager.setExactAndAllowWhileIdle(type, deadline, receiver);
                return;
            } catch (SecurityException denial) {
                if (canScheduleExactly(context)) throw denial;
            }
        }
        manager.setAndAllowWhileIdle(type, deadline, receiver);
    }

    private static void cancelAlarm(Context context) {
        cancelAlarm(context, alarmIntent(context, PendingIntent.FLAG_NO_CREATE));
    }

    static void cancelSharedAlarm(Context context) {
        cancelAlarm(context, sharedAlarmIntent(context, PendingIntent.FLAG_NO_CREATE));
    }

    private static void cancelAlarm(Context context, PendingIntent receiver) {
        if (receiver != null) {
            alarms(context).cancel(receiver);
            receiver.cancel();
        }
    }

    private static PendingIntent alarmIntent(Context context, int flags) {
        return PendingIntent.getBroadcast(context, 0, new Intent(context, FocusAlarmReceiver.class),
                PendingIntent.FLAG_IMMUTABLE | flags);
    }

    private static PendingIntent sharedAlarmIntent(Context context, int flags) {
        Intent intent = new Intent(context, FocusAlarmReceiver.class).setAction(CampusFocus.ALARM);
        return PendingIntent.getBroadcast(context, 1, intent, PendingIntent.FLAG_IMMUTABLE | flags);
    }

    private static AlarmManager alarms(Context context) {
        return context.getSystemService(AlarmManager.class);
    }

    private static NotificationManager notificationManager(Context context) {
        return context.getSystemService(NotificationManager.class);
    }

    static synchronized int bootCount(Context context) {
        if (bootCount == null) {
            bootCount = Settings.Global.getInt(context.getContentResolver(), Settings.Global.BOOT_COUNT, -1);
        }
        return bootCount;
    }

    private static Active active(Context context, SharedPreferences saved) {
        long dueAt = saved.getLong("dueAt", 0);
        return dueAt == 0 ? null : new Active(context, saved, dueAt);
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("focus-timer", Context.MODE_PRIVATE);
    }

    private static SharedPreferences.Editor clearActive(SharedPreferences.Editor editor) {
        return editor.remove("dueAt").remove("dueElapsed").remove("bootCount");
    }

    private static void save(SharedPreferences.Editor editor) {
        if (!editor.commit()) throw new IllegalStateException("无法保存本地专注记录。");
    }
}
