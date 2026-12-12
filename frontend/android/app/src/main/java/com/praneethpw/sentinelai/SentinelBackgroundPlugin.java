package com.praneethpw.sentinelai;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SentinelBackground")
public class SentinelBackgroundPlugin extends Plugin {

    @PluginMethod
    public void configureAndStart(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(SentinelGuardService.PREFS, Context.MODE_PRIVATE);
        boolean enabled = call.getBoolean("enabled", prefs.getBoolean(SentinelGuardService.KEY_ENABLED, true));
        boolean autoBoot = call.getBoolean("autoStartOnBoot", prefs.getBoolean(SentinelGuardService.KEY_AUTO_BOOT, true));
        boolean autoGpsIntruder = call.getBoolean("autoGpsOnIntruder", prefs.getBoolean(SentinelGuardService.KEY_AUTO_GPS_INTRUDER, true));
        boolean liveAppMonitor = call.getBoolean("liveAppMonitor", prefs.getBoolean(SentinelGuardService.KEY_LIVE_APP_MONITOR, true));
        boolean screenRecordEnabled = call.getBoolean("screenRecordEnabled", prefs.getBoolean(SentinelGuardService.KEY_SCREEN_RECORD_ENABLED, false));
        String monitorCamera = call.getString("monitorCamera", prefs.getString(SentinelGuardService.KEY_MONITOR_CAMERA, "front"));
        String apiBase = call.getString("apiBase", prefs.getString(SentinelGuardService.KEY_API_BASE, ""));
        String token = call.getString("token", prefs.getString(SentinelGuardService.KEY_TOKEN, ""));

        prefs.edit()
                .putBoolean(SentinelGuardService.KEY_ENABLED, enabled)
                .putBoolean(SentinelGuardService.KEY_AUTO_BOOT, autoBoot)
                .putBoolean(SentinelGuardService.KEY_AUTO_GPS_INTRUDER, autoGpsIntruder)
                .putBoolean(SentinelGuardService.KEY_LIVE_APP_MONITOR, liveAppMonitor)
                .putBoolean(SentinelGuardService.KEY_SCREEN_RECORD_ENABLED, screenRecordEnabled)
                .putString(SentinelGuardService.KEY_MONITOR_CAMERA, monitorCamera != null ? monitorCamera : "front")
                .putString(SentinelGuardService.KEY_API_BASE, apiBase != null ? apiBase : "")
                .putString(SentinelGuardService.KEY_TOKEN, token != null ? token : "")
                .apply();

        Intent svc = new Intent(ctx, SentinelGuardService.class);
        boolean hasLoc = SentinelGuardService.hasLocationPermission(ctx);
        boolean hasCam = ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        boolean started = false;
        if (enabled && (hasLoc || hasCam)) {
            try {
                ContextCompat.startForegroundService(ctx, svc);
                started = true;
            } catch (Exception ignored) {
                started = false;
            }
        } else if (!enabled) {
            try {
                ctx.stopService(svc);
            } catch (Exception ignored) {
            }
        }

        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        ret.put("autoStartOnBoot", autoBoot);
        ret.put("autoGpsOnIntruder", autoGpsIntruder);
        ret.put("liveAppMonitor", liveAppMonitor);
        ret.put("screenRecordEnabled", screenRecordEnabled);
        ret.put("monitorCamera", monitorCamera != null ? monitorCamera : "front");
        ret.put("screenCaptureActive", SentinelGuardService.activeProjection != null || SentinelGuardService.projectionResultData != null);
        ret.put("hasUsageAccess", SentinelGuardService.hasUsageStatsPermission(ctx));
        ret.put("usbDebugConnected", isUsbDebugConnected(ctx));
        ret.put("running", started);
        call.resolve(ret);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(SentinelGuardService.PREFS, Context.MODE_PRIVATE);
        boolean ignoringBattery = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                ignoringBattery = pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
            }
        }
        JSObject ret = new JSObject();
        ret.put("enabled", prefs.getBoolean(SentinelGuardService.KEY_ENABLED, false));
        ret.put("autoStartOnBoot", prefs.getBoolean(SentinelGuardService.KEY_AUTO_BOOT, true));
        ret.put("autoGpsOnIntruder", prefs.getBoolean(SentinelGuardService.KEY_AUTO_GPS_INTRUDER, true));
        ret.put("liveAppMonitor", prefs.getBoolean(SentinelGuardService.KEY_LIVE_APP_MONITOR, true));
        ret.put("screenRecordEnabled", prefs.getBoolean(SentinelGuardService.KEY_SCREEN_RECORD_ENABLED, false));
        ret.put("monitorCamera", prefs.getString(SentinelGuardService.KEY_MONITOR_CAMERA, "front"));
        ret.put("screenCaptureActive", SentinelGuardService.activeProjection != null || SentinelGuardService.projectionResultData != null);
        ret.put("hasUsageAccess", SentinelGuardService.hasUsageStatsPermission(ctx));
        ret.put("usbDebugConnected", isUsbDebugConnected(ctx));
        ret.put("running", SentinelGuardService.isRunning);
        ret.put("ignoringBatteryOptimizations", ignoringBattery);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestScreenRecording(PluginCall call) {
        try {
            MediaProjectionManager mpm = (MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            if (mpm == null) {
                call.resolve(new JSObject().put("granted", false));
                return;
            }
            Intent captureIntent = mpm.createScreenCaptureIntent();
            startActivityForResult(call, captureIntent, "handleScreenCaptureResult");
        } catch (Exception e) {
            call.resolve(new JSObject().put("granted", false));
        }
    }

    @ActivityCallback
    private void handleScreenCaptureResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result != null && result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            Context ctx = getContext();
            SentinelGuardService.projectionResultCode = result.getResultCode();
            SentinelGuardService.projectionResultData = result.getData();
            SharedPreferences prefs = ctx.getSharedPreferences(SentinelGuardService.PREFS, Context.MODE_PRIVATE);
            prefs.edit()
                    .putBoolean(SentinelGuardService.KEY_SCREEN_RECORD_ENABLED, true)
                    .putBoolean(SentinelGuardService.KEY_ENABLED, true)
                    .apply();
            try {
                ContextCompat.startForegroundService(ctx, new Intent(ctx, SentinelGuardService.class));
            } catch (Exception ignored) {
            }
            JSObject ret = new JSObject();
            ret.put("granted", true);
            ret.put("screenRecordEnabled", true);
            ret.put("screenCaptureActive", true);
            call.resolve(ret);
        } else {
            call.resolve(new JSObject().put("granted", false));
        }
    }

    @PluginMethod
    public void disableScreenRecording(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(SentinelGuardService.PREFS, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(SentinelGuardService.KEY_SCREEN_RECORD_ENABLED, false).apply();
        SentinelGuardService.stopProjectionToken();
        call.resolve(new JSObject().put("ok", true).put("screenRecordEnabled", false));
    }

    @PluginMethod
    public void shareAppLink(PluginCall call) {
        String title = call.getString("title", "SentinelAI Security App");
        String text = call.getString("text", "Download SentinelAI:");
        String url = call.getString("url", "");
        String body = (url != null && !url.isEmpty()) ? (text + "\n" + url) : text;
        try {
            Intent sendIntent = new Intent(Intent.ACTION_SEND);
            sendIntent.setType("text/plain");
            sendIntent.putExtra(Intent.EXTRA_SUBJECT, title);
            sendIntent.putExtra(Intent.EXTRA_TEXT, body);
            Intent chooser = Intent.createChooser(sendIntent, title);
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            Activity act = getActivity();
            if (act != null) {
                act.startActivity(chooser);
            } else {
                getContext().startActivity(chooser);
            }
            call.resolve(new JSObject().put("shared", true));
        } catch (Exception e) {
            call.resolve(new JSObject().put("shared", false));
        }
    }

    public static boolean isUsbDebugConnected(Context ctx) {
        try {
            int adb = Settings.Global.getInt(ctx.getContentResolver(), Settings.Global.ADB_ENABLED, 0);
            if (adb != 1) return false;
            Intent batteryStatus = ctx.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (batteryStatus == null) return false;
            int plugged = batteryStatus.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1);
            return (plugged & BatteryManager.BATTERY_PLUGGED_USB) != 0;
        } catch (Exception ignored) {
            return false;
        }
    }

    @PluginMethod
    public void getUsbDebugStatus(PluginCall call) {
        call.resolve(new JSObject().put("usbDebugConnected", isUsbDebugConnected(getContext())));
    }

    @PluginMethod
    public void requestUsageAccess(PluginCall call) {
        Context ctx = getContext();
        try {
            Intent intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
        } catch (Exception ignored) {
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void requestBatteryExemption(PluginCall call) {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            } catch (Exception ignored) {
                Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(fallback);
            }
        }
        call.resolve(new JSObject().put("ok", true));
    }
}
