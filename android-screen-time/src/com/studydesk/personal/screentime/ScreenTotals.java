package com.studydesk.personal.screentime;

import java.util.List;

final class ScreenTotals {
    enum Kind { ON, OFF, SHUTDOWN, STARTUP }

    static final class Transition {
        final long at;
        final Kind kind;

        Transition(long at, Kind kind) {
            this.at = at;
            this.kind = kind;
        }
    }

    static final class Result {
        final int minutes;
        final boolean hasEvents;
        final boolean complete;

        Result(int minutes, boolean hasEvents, boolean complete) {
            this.minutes = minutes;
            this.hasEvents = hasEvents;
            this.complete = complete;
        }
    }

    private ScreenTotals() {}

    static Result calculate(long start, long end, List<Transition> transitions, boolean liveDay, boolean interactiveNow) {
        Kind state = null;
        long activeSince = 0;
        long duration = 0;
        boolean knowsBeginning = false;
        boolean hasEvents = false;
        boolean uncertain = false;

        for (Transition event : transitions) {
            if (event.at <= start) knowsBeginning = true;
            if (event.at < end) hasEvents = true;
            if (event.at >= end && state != Kind.ON) break;

            if (event.kind == Kind.ON) {
                if (state != Kind.ON) activeSince = event.at;
                state = Kind.ON;
            } else {
                if (state == Kind.ON) {
                    long overlap = overlap(activeSince, event.at, start, end);
                    if (event.kind != Kind.STARTUP) duration += overlap;
                    // A reboot may hide the last screen-off transition. The persisted shutdown
                    // time is a lower bound; without it, leave the unmatched interval out.
                    if (overlap > 0 && event.kind != Kind.OFF) uncertain = true;
                }
                state = Kind.OFF;
            }
        }

        if (state == Kind.ON && activeSince < end) {
            if (interactiveNow) duration += overlap(activeSince, end, start, end);
            else uncertain = true;
        }
        if (liveDay && state == Kind.OFF && interactiveNow) uncertain = true;

        return new Result((int) (duration / 60_000), hasEvents, hasEvents && knowsBeginning && !uncertain);
    }

    private static long overlap(long from, long to, long start, long end) {
        return Math.max(0, Math.min(end, to) - Math.max(start, from));
    }
}
