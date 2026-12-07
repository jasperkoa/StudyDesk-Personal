package com.studydesk.personal.screentime;

import java.util.Arrays;

import static com.studydesk.personal.screentime.ScreenTotals.Kind.OFF;
import static com.studydesk.personal.screentime.ScreenTotals.Kind.ON;
import static com.studydesk.personal.screentime.ScreenTotals.Kind.SHUTDOWN;
import static com.studydesk.personal.screentime.ScreenTotals.Kind.STARTUP;

public final class ScreenTotalsCheck {
    public static void main(String[] args) {
        check("screen on across midnight", 25, true, true, false, false,
                at(-5, ON), at(10, OFF), at(45, ON), at(65, OFF));
        check("historical interval missing a closing event", 0, true, false, false, false,
                at(-10, OFF), at(45, ON));
        check("live interactive session", 15, true, true, true, true, at(-10, OFF), at(45, ON));
        check("uncovered start of day", 15, true, false, true, false, at(25, ON), at(40, OFF));
        check("no event coverage", 0, false, false, true, true);
        check("covered inactive day", 0, true, true, false, true, at(-30, OFF), at(65, ON));
        check("inactive day with an older native baseline", 0, true, true, false, false, at(-4300, OFF), at(90, ON));
        check("duplicate wake event", 30, true, true, false, false, at(-30, OFF), at(15, ON), at(20, ON), at(45, OFF));
        check("mismatch with current screen", 0, true, false, true, true, at(-30, OFF));
        check("restart without persisted closure", 5, true, false, true, false,
                at(-10, OFF), at(5, ON), at(25, STARTUP), at(45, ON), at(50, OFF));
        check("persisted shutdown gives a lower bound", 20, true, false, true, false,
                at(-10, OFF), at(5, ON), at(20, SHUTDOWN), at(25, STARTUP), at(45, ON), at(50, OFF));
        System.out.println("Verified eleven screen time coverage cases.");
    }

    private static ScreenTotals.Transition at(int minutes, ScreenTotals.Kind kind) {
        return new ScreenTotals.Transition(minutes * 60_000L, kind);
    }

    private static void check(String label, int minutes, boolean hasEvents, boolean complete,
            boolean liveDay, boolean interactiveNow, ScreenTotals.Transition... events) {
        ScreenTotals.Result actual = ScreenTotals.calculate(0, 60 * 60_000, Arrays.asList(events), liveDay, interactiveNow);
        if (actual.minutes != minutes || actual.hasEvents != hasEvents || actual.complete != complete) {
            throw new AssertionError(label + " returned " + actual.minutes + " minutes, hasEvents="
                    + actual.hasEvents + ", complete=" + actual.complete);
        }
    }
}
