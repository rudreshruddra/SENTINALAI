package com.praneethpw.sentinelai;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 24/7 Always-On Android Foreground Protection Service.
 * Runs persistently even when the SentinelAI app UI is closed or swiped away,
 * keeping live GPS/geofence telemetry and security heartbeat active until the
 * owner explicitly disables it in settings.
 */
public class SentinelGuardService extends Service {
    public static final String PREFS = "sentinel_bg_guard";
    public static final String KEY_ENABLED = "always_on_enabled";
    public static final String KEY_AUTO_BOOT = "auto_start_boot";
    public static final String KEY_AUTO_GPS_INTRUDER = "auto_gps_intruder";
    public static final String KEY_API_BASE = "api_base";
    public static final String KEY_TOKEN = "auth_token";

    private static final String CHANNEL_ID = "sentinel_always_on_channel";
    private static final int NOTIFICATION_ID = 4041;
    private static final long INTERVAL_MS = 60_000L;

    public static volatile boolean isRunning = false;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Runnable heartbeatTask = new Runnable() {
        @Override
        public void run() {
            if (!isRunning) return;
            executor.execute(() -> sendBackgroundTelemetry());
            handler.postDelayed(this, INTERVAL_MS);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!prefs.getBoolean(KEY_ENABLED, false)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        boolean fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        if (!fine && !coarse) {
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            startForeground(NOTIFICATION_ID, buildNotification());
        } catch (SecurityException | RuntimeException e) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!isRunning) {
            isRunning = true;
            handler.removeCallbacks(heartbeatTask);
            handler.post(heartbeatTask);
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        isRunning = false;
        handler.removeCallbacks(heartbeatTask);
        executor.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID,
                    "SentinelAI 24/7 Device Protection",
                    NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("Keeps SentinelAI live GPS and intrusion monitoring active even when the app is closed.");
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
                this,
                0,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("SentinelAI 24/7 Shield Active")
                .setContentText("Monitoring device security & live GPS even while app is closed.")
                .setSmallIcon(android.R.drawable.ic_lock_lock)
                .setOngoing(true)
                .setContentIntent(pi)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();
    }

    private void sendBackgroundTelemetry() {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String apiBase = prefs.getString(KEY_API_BASE, "");
            String token = prefs.getString(KEY_TOKEN, "");
            if (apiBase == null || apiBase.isEmpty() || token == null || token.isEmpty()) return;

            boolean fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            boolean coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            if (!fine && !coarse) return;

            LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
            if (lm == null) return;
            Location loc = null;
            if (fine) loc = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER);
            if (loc == null) loc = lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
            if (loc == null) return;

            URL url = new URL(apiBase.replaceAll("/$", "") + "/location/update");
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("Authorization", "Bearer " + token);

            String payload = "{\"latitude\":" + loc.getLatitude()
                    + ",\"longitude\":" + loc.getLongitude()
                    + ",\"accuracy_meters\":" + Math.round(loc.getAccuracy()) + "}";
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload.getBytes(StandardCharsets.UTF_8));
            }
            conn.getResponseCode();
            conn.disconnect();
        } catch (Exception ignored) {
            // Silently retry on next 60s cycle when network is available
        }
    }
}
