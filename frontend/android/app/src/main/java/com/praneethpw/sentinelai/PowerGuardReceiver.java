package com.praneethpw.sentinelai;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import androidx.core.content.ContextCompat;

/**
 * Listens for Android power-off (ACTION_SHUTDOWN / QUICKBOOT_POWEROFF) and
 * reboot (BOOT_COMPLETED) broadcasts so SentinelAI preserves shutdown
 * timestamps and automatically restarts 24/7 SentinelGuardService on boot.
 */
public class PowerGuardReceiver extends BroadcastReceiver {
    public static final String PREFS_NAME = "sentinel_power_guard";
    public static final String KEY_LAST_SHUTDOWN_MS = "last_shutdown_ms";
    public static final String KEY_PENDING_ALERT = "pending_power_off_alert";
    public static final String KEY_LAST_EVENT = "last_power_event";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences.Editor ed = prefs.edit();
        long nowMs = System.currentTimeMillis();

        if (Intent.ACTION_SHUTDOWN.equals(action)
                || "android.intent.action.QUICKBOOT_POWEROFF".equals(action)) {
            ed.putLong(KEY_LAST_SHUTDOWN_MS, nowMs);
            ed.putBoolean(KEY_PENDING_ALERT, true);
            ed.putString(KEY_LAST_EVENT, "shutdown_attempt");
            ed.apply();
        } else if (Intent.ACTION_BOOT_COMPLETED.equals(action)
                || "android.intent.action.LOCKED_BOOT_COMPLETED".equals(action)) {
            ed.putBoolean(KEY_PENDING_ALERT, true);
            ed.putString(KEY_LAST_EVENT, "boot_resume");
            ed.apply();

            SharedPreferences bgPrefs = context.getSharedPreferences(SentinelGuardService.PREFS, Context.MODE_PRIVATE);
            boolean fine = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            boolean coarse = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            if (bgPrefs.getBoolean(SentinelGuardService.KEY_ENABLED, false)
                    && bgPrefs.getBoolean(SentinelGuardService.KEY_AUTO_BOOT, true)
                    && (fine || coarse)) {
                try {
                    ContextCompat.startForegroundService(context, new Intent(context, SentinelGuardService.class));
                } catch (Exception ignored) {
                }
            }
        }
    }
}
