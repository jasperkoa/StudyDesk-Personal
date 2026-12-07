package com.studydesk.personal.screentime;

import android.app.usage.UsageEvents;
import android.app.usage.UsageEventsQuery;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.PowerManager;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;

final class AppUsageReader {
    private static final int BASELINE_LOOKBACK_DAYS = 7;
    private static final int[] EVENT_TYPES = {
        UsageEvents.Event.ACTIVITY_RESUMED,
        UsageEvents.Event.ACTIVITY_PAUSED,
        UsageEvents.Event.ACTIVITY_STOPPED,
        UsageEvents.Event.SCREEN_INTERACTIVE,
        UsageEvents.Event.SCREEN_NON_INTERACTIVE,
        UsageEvents.Event.DEVICE_SHUTDOWN,
        UsageEvents.Event.DEVICE_STARTUP,
    };

    static final class Row {
        final String packageName;
        final String label;
        final int seconds;

        Row(String packageName, String label, int seconds) {
            this.packageName = packageName;
            this.label = label;
            this.seconds = seconds;
        }
    }

    private AppUsageReader() {}

    static List<Row> read(Context context, LocalDate day, long nowMillis) {
        ZoneId zone = ZoneId.systemDefault();
        long start = midnight(day, zone);
        long end = Math.min(midnight(day.plusDays(1), zone), nowMillis);
        if (end <= start || !UsageReader.hasUsageAccess(context)) return null;

        UsageStatsManager manager = context.getSystemService(UsageStatsManager.class);
        long lookback = midnight(day.minusDays(1), zone);
        // Read through now so a pause after midnight can close yesterday's foreground interval.
        List<AppUsageTotals.Event> events = queryEvents(manager, lookback, nowMillis);
        if (events == null) return null;
        for (int days = 2; days <= BASELINE_LOOKBACK_DAYS && events.stream().noneMatch(event -> event.at <= start); days++) {
            long begin = midnight(day.minusDays(days), zone);
            List<AppUsageTotals.Event> previous = queryEvents(manager, begin, lookback);
            if (previous == null) return null;
            events.addAll(previous);
            lookback = begin;
        }
        events.sort(Comparator.comparingLong(event -> event.at));
        boolean interactive = context.getSystemService(PowerManager.class).isInteractive();
        Map<String, Long> durations = AppUsageTotals.calculate(start, end, events, interactive);
        if (durations == null) return null;

        PackageManager packages = context.getPackageManager();
        List<Row> rows = new ArrayList<>();
        for (Map.Entry<String, Long> entry : durations.entrySet()) {
            String packageName = entry.getKey();
            rows.add(new Row(packageName, label(packages, packageName), (int) (entry.getValue() / 1000L)));
        }
        rows.sort(Comparator.comparingInt((Row row) -> row.seconds).reversed().thenComparing(row -> row.packageName));
        return rows;
    }

    private static long midnight(LocalDate day, ZoneId zone) {
        return day.atStartOfDay(zone).toInstant().toEpochMilli();
    }

    private static String label(PackageManager packages, String packageName) {
        try {
            ApplicationInfo application = packages.getApplicationInfo(packageName, 0);
            String label = packages.getApplicationLabel(application).toString().trim();
            return label.isEmpty() ? packageName : label;
        } catch (PackageManager.NameNotFoundException error) {
            return packageName;
        }
    }

    private static List<AppUsageTotals.Event> queryEvents(UsageStatsManager manager, long begin, long end) {
        UsageEvents events;
        try {
            events = Build.VERSION.SDK_INT >= 35 ? UsageApi35.query(manager, begin, end) : manager.queryEvents(begin, end);
        } catch (SecurityException error) {
            return null;
        }
        if (events == null) return null;

        List<AppUsageTotals.Event> result = new ArrayList<>();
        UsageEvents.Event event = new UsageEvents.Event();
        while (events.getNextEvent(event)) {
            AppUsageTotals.Kind kind;
            switch (event.getEventType()) {
                case UsageEvents.Event.ACTIVITY_RESUMED: kind = AppUsageTotals.Kind.RESUMED; break;
                case UsageEvents.Event.ACTIVITY_PAUSED: kind = AppUsageTotals.Kind.PAUSED; break;
                case UsageEvents.Event.ACTIVITY_STOPPED: kind = AppUsageTotals.Kind.STOPPED; break;
                case UsageEvents.Event.SCREEN_INTERACTIVE: kind = AppUsageTotals.Kind.SCREEN_ON; break;
                case UsageEvents.Event.SCREEN_NON_INTERACTIVE: kind = AppUsageTotals.Kind.SCREEN_OFF; break;
                case UsageEvents.Event.DEVICE_SHUTDOWN: kind = AppUsageTotals.Kind.SHUTDOWN; break;
                case UsageEvents.Event.DEVICE_STARTUP: kind = AppUsageTotals.Kind.STARTUP; break;
                default: continue;
            }
            String packageName = event.getPackageName();
            if (packageName == null && (kind == AppUsageTotals.Kind.RESUMED
                    || kind == AppUsageTotals.Kind.PAUSED || kind == AppUsageTotals.Kind.STOPPED)) continue;
            result.add(new AppUsageTotals.Event(event.getTimeStamp(), kind, packageName, event.getClassName()));
        }
        return result;
    }

    private static final class UsageApi35 {
        static UsageEvents query(UsageStatsManager manager, long start, long end) {
            return manager.queryEvents(new UsageEventsQuery.Builder(start, end).setEventTypes(EVENT_TYPES).build());
        }
    }
}
