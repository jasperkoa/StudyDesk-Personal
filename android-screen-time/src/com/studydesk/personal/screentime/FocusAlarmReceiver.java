package com.studydesk.personal.screentime;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class FocusAlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (!CampusFocus.ALARM.equals(action)) FocusTimer.restore(context);
        if (action != null) {
            CampusFocus.restore(context);
            CampusFocusUploadJob.enqueue(context);
        }
    }
}
