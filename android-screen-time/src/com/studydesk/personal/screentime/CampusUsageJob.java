package com.studydesk.personal.screentime;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import java.io.IOException;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

public final class CampusUsageJob extends JobService {
    private static final String TAG = "StudyDeskCampusUsage";
    private static final int PERIODIC_JOB = 1205;
    private static final int REQUEST_JOB = 1206;

    private static final class Run {
        final CampusFocus.Poll transfer = new CampusFocus.Poll();
        Future<?> task;

        void cancel() {
            transfer.cancel();
            task.cancel(true);
        }
    }

    private final Handler callbacks = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Map<Integer, Run> runs = new HashMap<>();

    static boolean request(Context context, boolean immediate) {
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (!eligible(context)) {
            scheduler.cancel(REQUEST_JOB);
            scheduler.cancel(PERIODIC_JOB);
            return false;
        }
        if (scheduler.getPendingJob(PERIODIC_JOB) == null
                && scheduler.schedule(job(context, PERIODIC_JOB).setPeriodic(TimeUnit.HOURS.toMillis(3)).build())
                != JobScheduler.RESULT_SUCCESS) {
            Log.w(TAG, "Android rejected the periodic campus usage job");
        }
        if (!immediate && CampusUsage.recentlySentToday(context, System.currentTimeMillis())) return true;
        return scheduler.getPendingJob(REQUEST_JOB) != null
                || scheduler.schedule(job(context, REQUEST_JOB).build()) == JobScheduler.RESULT_SUCCESS;
    }

    private static boolean eligible(Context context) {
        return CampusUsage.enabled(context) && UsageReader.hasUsageAccess(context);
    }

    private static JobInfo.Builder job(Context context, int id) {
        return new JobInfo.Builder(id, new ComponentName(context, CampusUsageJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true)
                .setBackoffCriteria(60_000, JobInfo.BACKOFF_POLICY_EXPONENTIAL);
    }

    @Override
    public boolean onStartJob(JobParameters parameters) {
        if (!eligible(this)) return false;
        int id = parameters.getJobId();
        Run run = new Run();
        Run previous = runs.put(id, run);
        if (previous != null) previous.cancel();
        run.task = worker.submit(() -> {
            boolean retry = false;
            try {
                CampusUsage.upload(getApplicationContext(), run.transfer);
            } catch (IOException error) {
                retry = true;
                Log.i(TAG, "Campus usage upload will retry");
            }
            boolean needsRetry = retry;
            callbacks.post(() -> {
                if (runs.remove(id, run)) jobFinished(parameters, needsRetry && eligible(this));
            });
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters parameters) {
        Run run = runs.remove(parameters.getJobId());
        if (run == null) return false;
        run.cancel();
        return eligible(this);
    }

    @Override
    public void onDestroy() {
        for (Run run : runs.values()) run.cancel();
        runs.clear();
        worker.shutdownNow();
        super.onDestroy();
    }
}
