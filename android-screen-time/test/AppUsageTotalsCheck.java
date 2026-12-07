package com.studydesk.personal.screentime;

import static com.studydesk.personal.screentime.AppUsageTotals.Kind.*;

import java.util.Arrays;
import java.util.Map;

public final class AppUsageTotalsCheck {
    private static final String FIRST = "com.example.first";
    private static final String SECOND = "com.example.second";

    public static void main(String[] args) {
        Map<String, Long> midnight = calculate(true,
                device(10, SCREEN_ON), activity(15, RESUMED, FIRST, "Main"), activity(24, PAUSED, FIRST, "Main"),
                activity(38, RESUMED, SECOND, "Main"), activity(47, STOPPED, SECOND, "Main"));
        equal(4000L, midnight.get(FIRST), "Session spanning the beginning of the day");
        equal(2000L, midnight.get(SECOND), "Session ending after the selected day");

        Map<String, Long> split = calculate(true,
                device(19, SCREEN_ON), activity(21, RESUMED, FIRST, "Main"), activity(22, RESUMED, SECOND, "Main"),
                activity(23, RESUMED, FIRST, "Detail"), activity(24, PAUSED, FIRST, "Main"),
                activity(25, STOPPED, FIRST, "Main"), activity(26, PAUSED, FIRST, "Detail"),
                activity(30, PAUSED, SECOND, "Main"));
        equal(5000L, split.get(FIRST), "Overlapping activities of one package count once");
        equal(8000L, split.get(SECOND), "Two packages can accumulate time simultaneously");

        Map<String, Long> sameClass = calculate(true,
                device(19, SCREEN_ON), activity(21, RESUMED, FIRST, "Main"), activity(23, RESUMED, FIRST, "Main"),
                activity(24, PAUSED, FIRST, "Main"), activity(25, STOPPED, FIRST, "Main"),
                activity(27, PAUSED, FIRST, "Main"));
        equal(6000L, sameClass.get(FIRST), "A late stop does not close another resumed instance of the same class");

        Map<String, Long> screenOff = calculate(true,
                device(19, SCREEN_ON), activity(21, RESUMED, FIRST, "Main"), device(24, SCREEN_OFF),
                device(34, SCREEN_ON), activity(37, PAUSED, FIRST, "Main"));
        equal(6000L, screenOff.get(FIRST), "Inactive screen time is excluded even when the activity stays resumed");

        Map<String, Long> reboot = calculate(true,
                device(19, SCREEN_ON), activity(21, RESUMED, FIRST, "Main"), device(25, SHUTDOWN), device(30, STARTUP),
                device(31, SCREEN_ON), activity(32, RESUMED, SECOND, "Main"));
        equal(4000L, reboot.get(FIRST), "Known shutdown boundary closes the old session");
        equal(8000L, reboot.get(SECOND), "A live session counts through the requested end");

        equal(null, calculate(true, device(19, SCREEN_ON), activity(21, RESUMED, FIRST, "Main"), device(30, STARTUP)),
                "An abrupt restart leaves the foreground cutoff unknown");
        equal(null, calculate(false, device(19, SCREEN_ON), activity(21, RESUMED, FIRST, "Main")),
                "A missing screen-off event leaves the open session unknown");
        equal(null, calculate(true, activity(21, RESUMED, FIRST, "Main"), activity(25, PAUSED, FIRST, "Main")),
                "Missing day boundary history is not a complete day");
        equal(0, calculate(false, device(19, SCREEN_OFF)).size(), "A known inactive period has an empty app list");
        equal(null, calculate(false), "No events are unavailable");
    }

    private static Map<String, Long> calculate(boolean interactive, AppUsageTotals.Event... events) {
        return AppUsageTotals.calculate(20_000, 40_000, Arrays.asList(events), interactive);
    }

    private static AppUsageTotals.Event device(long seconds, AppUsageTotals.Kind kind) {
        return activity(seconds, kind, null, null);
    }

    private static AppUsageTotals.Event activity(long seconds, AppUsageTotals.Kind kind, String pkg, String name) {
        return new AppUsageTotals.Event(seconds * 1000, kind, pkg, name);
    }

    private static void equal(Object expected, Object actual, String description) {
        if (!java.util.Objects.equals(expected, actual)) {
            throw new AssertionError(description + " expected " + expected + " but got " + actual);
        }
    }
}
