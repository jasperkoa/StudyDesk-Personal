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
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

public final class CampusFocusUploadJob extends JobService {
    private static final int JOB_ID = 1204;
    private static final String TAG = "StudyDeskCampusFocus";

    private final Handler callbacks = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private Future<?> task;
    private JobParameters current;

    static void enqueue(Context context) {
        if (!CampusFocus.hasPending(context)) return;
        JobScheduler scheduler = context.getSystemService(JobScheduler.class);
        if (scheduler.getPendingJob(JOB_ID) != null) return;
        JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(context, CampusFocusUploadJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true)
                .setBackoffCriteria(30_000, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .build();
        if (scheduler.schedule(job) != JobScheduler.RESULT_SUCCESS) {
            Log.w(TAG, "Android rejected the campus focus upload job");
        }
    }

    @Override
    public boolean onStartJob(JobParameters parameters) {
        CampusFocus.Profile profile = CampusFocus.profile(this);
        if (!profile.configured() || !CampusFocus.hasPending(this)) return false;
        current = parameters;
        task = worker.submit(() -> {
            try {
                CampusFocus.uploadPending(getApplicationContext(), profile);
            } catch (IOException error) {
                Log.i(TAG, "Campus focus upload will retry");
            }
            callbacks.post(() -> {
                if (current == parameters) {
                    current = null;
                    task = null;
                    jobFinished(parameters, CampusFocus.hasPending(this));
                }
            });
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters parameters) {
        if (current != parameters) return false;
        current = null;
        if (task != null) task.cancel(true);
        task = null;
        return CampusFocus.hasPending(this);
    }

    @Override
    public void onDestroy() {
        current = null;
        worker.shutdownNow();
        super.onDestroy();
    }
}
