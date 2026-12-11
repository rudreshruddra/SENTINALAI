package com.praneethpw.sentinelai;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SentinelBackground")
public class SentinelBackgroundPlugin extends Plugin {

    @PluginMethod
    public void configureAndStart(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(SentinelGuardService.PREFS, Context.MODE_PRIVATE);
        boolean enabled = call.getBoolean("enabled", true);
        boolean autoBoot = call.getBoolean("autoStartOnBoot", true);
        boolean autoGpsIntruder = call.getBoolean("autoGpsOnIntruder", true);
        boolean liveAppMonitor = call.getBoolean("liveAppMonitor", true);
        String apiBase = call.getString("apiBase", prefs.getString(SentinelGuardService.KEY_API_BASE, ""));
        String token = call.getString("token", prefs.getString(SentinelGuardService.KEY_TOKEN, ""));

        prefs.edit()
                .putBoolean(SentinelGuardService.KEY_ENABLED, enabled)
                .putBoolean(SentinelGuardService.KEY_AUTO_BOOT, autoBoot)
                .putBoolean(SentinelGuardService.KEY_AUTO_GPS_INTRUDER, autoGpsIntruder)
                .putBoolean(SentinelGuardService.KEY_LIVE_APP_MONITOR, liveAppMonitor)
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
        ret.put("hasUsageAccess", SentinelGuardService.hasUsageStatsPermission(ctx));
        ret.put("usbDebugConnected", isUsbDebugConnected(ctx));
        ret.put("running", SentinelGuardService.isRunning);
        ret.put("ignoringBatteryOptimizations", ignoringBattery);
        call.resolve(ret);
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
