package com.studydesk.personal.screentime;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

final class AppUsageTotals {
    enum Kind { RESUMED, PAUSED, STOPPED, SCREEN_ON, SCREEN_OFF, SHUTDOWN, STARTUP }

    static final class Event {
        final long at;
        final Kind kind;
        final String packageName;
        final String className;

        Event(long at, Kind kind, String packageName, String className) {
            this.at = at;
            this.kind = kind;
            this.packageName = packageName;
            this.className = className;
        }
    }

    private static final class ActivityState {
        int resumed;
        int paused;
    }

    private static final class Foreground {
        final Map<String, ActivityState> activities = new HashMap<>();
        int resumed;
        long since = -1;
        long duration;

        void update(Event event, boolean interactive, long start, long end) {
            ActivityState activity = activities.computeIfAbsent(event.className, name -> new ActivityState());
            if (event.kind == Kind.RESUMED) {
                activity.resumed++;
                if (resumed++ == 0 && interactive) since = event.at;
                return;
            }
            // Public usage events identify the activity class. A STOPPED following PAUSED
            // must not stop another instance of that class that is still in the foreground.
            if (event.kind == Kind.STOPPED && activity.paused > 0) {
                activity.paused--;
                return;
            }
            if (event.kind == Kind.PAUSED) activity.paused++;
            if (activity.resumed > 0) {
                activity.resumed--;
                if (--resumed == 0) close(event.at, start, end);
            }
        }

        long overlap(long until, long start, long end) {
            return since < 0 ? 0 : Math.max(0, Math.min(end, until) - Math.max(start, since));
        }

        void close(long at, long start, long end) {
            duration += overlap(at, start, end);
            since = -1;
        }

        void reset() {
            activities.clear();
            resumed = 0;
            since = -1;
        }
    }

    private AppUsageTotals() {}

    static Map<String, Long> calculate(long start, long end, List<Event> events, boolean interactiveNow) {
        boolean hasBaseline = false;
        boolean interactive = true;
        Map<String, Foreground> packages = new HashMap<>();
        for (Event event : events) {
            if (event.at <= start) hasBaseline = true;
            switch (event.kind) {
                case SCREEN_ON:
                    if (!interactive) {
                        for (Foreground app : packages.values()) {
                            if (app.resumed > 0) app.since = event.at;
                        }
                    }
                    interactive = true;
                    break;
                case SCREEN_OFF:
                case SHUTDOWN:
                    for (Foreground app : packages.values()) {
                        app.close(event.at, start, end);
                        if (event.kind == Kind.SHUTDOWN) app.reset();
                    }
                    interactive = false;
                    break;
                case STARTUP:
                    for (Foreground app : packages.values()) {
                        // An abrupt restart leaves the end of any open foreground interval unknown.
                        if (app.overlap(event.at, start, end) > 0) return null;
                        app.reset();
                    }
                    interactive = true;
                    break;
                case RESUMED:
                case PAUSED:
                case STOPPED:
                    Foreground app = packages.computeIfAbsent(event.packageName, name -> new Foreground());
                    app.update(event, interactive, start, end);
                    break;
            }
        }
        if (!hasBaseline) return null;
        Map<String, Long> durations = new HashMap<>();
        for (Map.Entry<String, Foreground> entry : packages.entrySet()) {
            Foreground app = entry.getValue();
            if (!interactiveNow && app.overlap(end, start, end) > 0) return null;
            app.close(end, start, end);
            if (app.duration >= 1000) durations.put(entry.getKey(), app.duration);
        }
        return durations;
    }
}
