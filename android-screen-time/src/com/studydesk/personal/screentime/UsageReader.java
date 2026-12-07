package com.studydesk.personal.screentime;

import android.app.AppOpsManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageEventsQuery;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.os.Build;
import android.os.PowerManager;
import android.os.Process;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

final class UsageReader {
    private static final int BASELINE_LOOKBACK_DAYS = 7;
    private static final int[] EVENT_TYPES = {
        UsageEvents.Event.SCREEN_INTERACTIVE,
        UsageEvents.Event.SCREEN_NON_INTERACTIVE,
        UsageEvents.Event.DEVICE_SHUTDOWN,
        UsageEvents.Event.DEVICE_STARTUP,
    };

    private UsageReader() {}

    @SuppressWarnings("deprecation") // Android 10–15 exposes the foreground check under this name.
    static boolean hasUsageAccess(Context context) {
        AppOpsManager manager = context.getSystemService(AppOpsManager.class);
        return manager.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.getPackageName())
                == AppOpsManager.MODE_ALLOWED;
    }

    static ScreenTotals.Result read(Context context, LocalDate day, long nowMillis) {
        return read(context, day, nowMillis, false);
    }

    static ScreenTotals.Result readCompleted(Context context, LocalDate day, long nowMillis) {
        return read(context, day, nowMillis, true);
    }

    private static ScreenTotals.Result read(Context context, LocalDate day, long nowMillis, boolean completedOnly) {
        ZoneId zone = ZoneId.systemDefault();
        long start = day.atStartOfDay(zone).toInstant().toEpochMilli();
        long nextDay = day.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli();
        long lookback = day.minusDays(1).atStartOfDay(zone).toInstant().toEpochMilli();
        if (nowMillis <= start || (completedOnly && nowMillis < nextDay)) return null;

        UsageStatsManager manager = context.getSystemService(UsageStatsManager.class);
        List<ScreenTotals.Transition> transitions = queryTransitions(manager, lookback, nowMillis);
        if (transitions == null) return null;
        if (transitions.stream().noneMatch(transition -> transition.at <= start)) {
            // An idle phone may have stayed off for several days before the requested midnight.
            long end = lookback;
            for (int days = 2; days <= BASELINE_LOOKBACK_DAYS; days++) {
                long begin = day.minusDays(days).atStartOfDay(zone).toInstant().toEpochMilli();
                List<ScreenTotals.Transition> previous = queryTransitions(manager, begin, end);
                if (previous == null) break;
                ScreenTotals.Transition baseline = previous.stream()
                        .max(Comparator.comparingLong(transition -> transition.at)).orElse(null);
                if (baseline != null) {
                    transitions.add(baseline);
                    break;
                }
                end = begin;
            }
        }
        transitions.sort(Comparator.comparingLong(transition -> transition.at));
        // An open historical interval needs a native closing event before we can save it permanently.
        boolean interactiveNow = !completedOnly && context.getSystemService(PowerManager.class).isInteractive();
        return ScreenTotals.calculate(start, Math.min(nowMillis, nextDay), transitions, nowMillis < nextDay, interactiveNow);
    }

    private static List<ScreenTotals.Transition> queryTransitions(UsageStatsManager manager, long begin, long end) {
        UsageEvents events;
        try {
            events = Build.VERSION.SDK_INT >= 35 ? UsageApi35.query(manager, begin, end)
                    : manager.queryEvents(begin, end);
        } catch (SecurityException error) {
            return null;
        }
        if (events == null) return null;
        List<ScreenTotals.Transition> transitions = new ArrayList<>();
        UsageEvents.Event event = new UsageEvents.Event();
        while (events.getNextEvent(event)) {
            ScreenTotals.Kind kind;
            switch (event.getEventType()) {
                case UsageEvents.Event.SCREEN_INTERACTIVE: kind = ScreenTotals.Kind.ON; break;
                case UsageEvents.Event.SCREEN_NON_INTERACTIVE: kind = ScreenTotals.Kind.OFF; break;
                case UsageEvents.Event.DEVICE_SHUTDOWN: kind = ScreenTotals.Kind.SHUTDOWN; break;
                case UsageEvents.Event.DEVICE_STARTUP: kind = ScreenTotals.Kind.STARTUP; break;
                default: continue;
            }
            transitions.add(new ScreenTotals.Transition(event.getTimeStamp(), kind));
        }
        return transitions;
    }

    private static final class UsageApi35 {
        static UsageEvents query(UsageStatsManager manager, long start, long end) {
            return manager.queryEvents(new UsageEventsQuery.Builder(start, end).setEventTypes(EVENT_TYPES).build());
        }
    }
}
