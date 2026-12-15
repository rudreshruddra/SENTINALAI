package com.rudresh.sentinelai;

import android.Manifest;
import android.app.AlarmManager;
import android.app.AppOpsManager;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStats;
import android.app.usage.UsageStatsManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageFormat;
import android.graphics.Matrix;
import android.graphics.PixelFormat;
import android.graphics.PointF;
import android.graphics.Rect;
import android.graphics.SurfaceTexture;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.face.Face;
import com.google.mlkit.vision.face.FaceDetection;
import com.google.mlkit.vision.face.FaceDetector;
import com.google.mlkit.vision.face.FaceDetectorOptions;
import com.google.mlkit.vision.face.FaceLandmark;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.Image;
import android.media.ImageReader;
import android.media.MediaRecorder;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.util.Log;
import android.util.Size;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.Process;
import android.os.SystemClock;
import android.view.Surface;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 24/7 Always-On Android Live Device Monitor Foreground Service.
 * - Continuously checks front camera every ~45 seconds while unlocked (even inside the same app
 *   and even if Usage Access is not granted yet) and logs non-owners into Unknown User 1..N folders.
 * - Monitors foreground apps via UsageStatsManager when granted.
 * - Records 10-second screen activity video (MediaProjection) ONLY when a non-owner is detected
 *   and the Owner has permanently enabled Screen Recording.
 */
public class SentinelGuardService extends Service {
    public static final String PREFS = "sentinel_bg_guard";
    public static final String KEY_ENABLED = "always_on_enabled";
    public static final String KEY_AUTO_BOOT = "auto_start_boot";
    public static final String KEY_AUTO_GPS_INTRUDER = "auto_gps_intruder";
    public static final String KEY_LIVE_APP_MONITOR = "live_app_monitor";
    public static final String KEY_SCREEN_RECORD_ENABLED = "screen_record_enabled";
    public static final String KEY_SCREEN_RECORD_SECONDS = "screen_record_seconds";
    public static final String KEY_AUTO_SCREENSHOT = "auto_screenshot";
    public static final String KEY_MONITOR_CAMERA = "monitor_camera";
    public static final String KEY_API_BASE = "api_base";
    public static final String KEY_TOKEN = "auth_token";

    public static final String ACTION_TRIGGER_FACE_CHECK = "com.rudresh.sentinelai.ACTION_TRIGGER_FACE_CHECK";
    public static final String ACTION_TEST_SCREEN_RECORD = "com.rudresh.sentinelai.ACTION_TEST_SCREEN_RECORD";

    private static final String CHANNEL_ID = "sentinel_always_on_channel";
    private static final int NOTIFICATION_ID = 4041;
    private static final long GPS_INTERVAL_MS = 30_000L;
    private static final long APP_POLL_INTERVAL_MS = 15_000L;
    private static final long MIN_FACE_CAPTURE_GAP_MS = 35_000L;
    private static final long MIN_LOCKSCREEN_CAPTURE_GAP_MS = 18_000L;
    private static final long MIN_SCREEN_RECORD_GAP_MS = 8_000L;

    public static volatile boolean isRunning = false;
    public static volatile int projectionResultCode = 0;
    public static volatile Intent projectionResultData = null;
    public static volatile MediaProjection activeProjection = null;
    public static volatile VirtualDisplay persistentDisplay = null;
    private static SurfaceTexture dummySurfaceTexture = null;
    private static Surface dummyIdleSurface = null;
    public static volatile String lastScreenRecordStatus = "";
    public static volatile String lastFaceCheckStatus = "";
    private static final String TAG = "ZolGuardService";

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final ExecutorService mediaExecutor = Executors.newSingleThreadExecutor();
    private HandlerThread cameraThread;
    private Handler cameraHandler;
    private String lastReportedPackage = "";
    private String currentAppLabel = "Active Screen";
    private String currentAppPkg = "android.screen";
    private long lastFaceCaptureMs = 0L;
    private long lastScreenRecordMs = 0L;
    private long lastNonOwnerMs = 0L;
    private String lastCapturedAppName = "";
    private volatile boolean isScreenRecording = false;
    private final AtomicBoolean cameraBusy = new AtomicBoolean(false);
    private boolean useBackNext = false;
    private final LinkedHashMap<String, Long> recentApps = new LinkedHashMap<>();
    private volatile FaceDetector mlFaceDetector = null;
    private volatile Location lastAccurateLocation = null;
    private boolean locationUpdatesRegistered = false;

    private final LocationListener continuousLocationListener = new LocationListener() {
        @Override
        public void onLocationChanged(@NonNull Location location) {
            if (isBetterLocation(location, lastAccurateLocation)) {
                lastAccurateLocation = location;
            }
        }

        @Override
        public void onProviderEnabled(@NonNull String provider) {}

        @Override
        public void onProviderDisabled(@NonNull String provider) {}
    };

    private final BroadcastReceiver unlockReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null || intent.getAction() == null) return;
            String act = intent.getAction();
            if (Intent.ACTION_USER_PRESENT.equals(act) || Intent.ACTION_SCREEN_ON.equals(act)) {
                acquireBriefWakeLock(24_000L);
                executor.execute(() -> {
                    if (Intent.ACTION_USER_PRESENT.equals(act)) {
                        sendAppActivity("Device Screen Unlocked", "android.lockscreen", "device_unlocked");
                        lastFaceCaptureMs = 0L; // Force immediate face check on unlock
                        tryBackgroundFaceCapture("Device Unlock", "android.lockscreen");
                    } else {
                        try { Thread.sleep(250L); } catch (InterruptedException ignored) {}
                        boolean lockedNow = isKeyguardLocked();
                        String lbl = lockedNow ? "Lock Screen (Screen Wake)" : "Screen Wake";
                        Log.i(TAG, "Screen woke up (locked=" + lockedNow + ") — triggering face check");
                        lastFaceCaptureMs = 0L;
                        tryBackgroundFaceCapture(lbl, "android.lockscreen");
                    }
                });
            }
        }
    };

    private void acquireBriefWakeLock(long timeoutMs) {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                PowerManager.WakeLock wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ZolGuard::CaptureWakeLock");
                wl.setReferenceCounted(false);
                wl.acquire(timeoutMs);
            }
        } catch (Exception ignored) {
        }
    }

    private final Runnable gpsHeartbeatTask = new Runnable() {
        @Override
        public void run() {
            if (!isRunning) return;
            executor.execute(() -> sendBackgroundTelemetry());
            handler.postDelayed(this, GPS_INTERVAL_MS);
        }
    };

    private final Runnable appMonitorTask = new Runnable() {
        @Override
        public void run() {
            if (!isRunning) return;
            executor.execute(() -> pollForegroundAndFace());
            handler.postDelayed(this, APP_POLL_INTERVAL_MS);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
        cameraThread = new HandlerThread("SentinelBgCamera");
        cameraThread.start();
        cameraHandler = new Handler(cameraThread.getLooper());
        try {
            IntentFilter filter = new IntentFilter();
            filter.addAction(Intent.ACTION_USER_PRESENT);
            filter.addAction(Intent.ACTION_SCREEN_ON);
            ContextCompat.registerReceiver(this, unlockReceiver, filter, ContextCompat.RECEIVER_EXPORTED);
        } catch (Exception ignored) {
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!prefs.getBoolean(KEY_ENABLED, false)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        boolean hasLoc = hasLocationPermission(this);
        boolean hasCam = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        if (!hasLoc && !hasCam) {
            stopSelf();
            return START_NOT_STICKY;
        }
        Notification notif = buildNotification();
        boolean fgsStarted = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            boolean wantProj = projectionResultData != null || activeProjection != null;
            int fullTypes = 0;
            if (hasLoc) fullTypes |= ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
            if (hasCam && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                fullTypes |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
            }
            if (wantProj) {
                fullTypes |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
            }
            int noCamTypes = (hasLoc ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0)
                    | (wantProj ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION : 0);
            int projOnly = wantProj ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION : 0;
            int camLocOnly = (hasLoc ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0)
                    | (hasCam && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R ? ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA : 0);
            int locOnly = hasLoc ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0;
            for (int candidate : new int[]{fullTypes, noCamTypes, projOnly, camLocOnly, locOnly}) {
                if (candidate == 0) continue;
                try {
                    startForeground(NOTIFICATION_ID, notif, candidate);
                    fgsStarted = true;
                    Log.i(TAG, "startForeground succeeded with types=0x" + Integer.toHexString(candidate));
                    break;
                } catch (RuntimeException ex) {
                    Log.w(TAG, "startForeground failed for types=0x" + Integer.toHexString(candidate) + ": " + ex.getMessage());
                }
            }
        } else {
            startForeground(NOTIFICATION_ID, notif);
            fgsStarted = true;
        }
        if (!fgsStarted) {
            stopSelf();
            return START_NOT_STICKY;
        }

        initMediaProjectionIfAvailable();

        if (!isRunning) {
            isRunning = true;
            registerContinuousLocationUpdates();
            handler.removeCallbacks(gpsHeartbeatTask);
            handler.removeCallbacks(appMonitorTask);
            handler.post(gpsHeartbeatTask);
            handler.postDelayed(appMonitorTask, 4000L);
        } else {
            registerContinuousLocationUpdates();
        }
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_TRIGGER_FACE_CHECK.equals(action)) {
            executor.execute(() -> {
                lastFaceCaptureMs = 0L;
                tryBackgroundFaceCapture("Manual Check (" + currentAppLabel + ")", currentAppPkg);
            });
        } else if (ACTION_TEST_SCREEN_RECORD.equals(action)) {
            mediaExecutor.execute(() -> {
                acquireBriefWakeLock(25_000L);
                try { Thread.sleep(2000L); } catch (InterruptedException ignored) {}
                lastScreenRecordMs = 0L;
                String lbl = (currentAppPkg != null && !currentAppPkg.equals(getPackageName())) ? currentAppLabel : "Mobile Screen";
                String pkg = currentAppPkg != null ? currentAppPkg : getPackageName();
                tryRecordNonOwnerScreenClip(0, 0, lbl, pkg, 6000L);
            });
        }
        return START_STICKY;
    }

    private synchronized void initMediaProjectionIfAvailable() {
        try {
            if (activeProjection == null && projectionResultData != null) {
                MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
                if (mpm == null) return;
                MediaProjection mp = mpm.getMediaProjection(projectionResultCode, projectionResultData);
                if (mp != null) {
                    mp.registerCallback(new MediaProjection.Callback() {
                        @Override
                        public void onStop() {
                            Log.w(TAG, "MediaProjection stopped by system (screen lock or user stop)");
                            releasePersistentDisplay();
                            activeProjection = null;
                            projectionResultData = null;
                            projectionResultCode = 0;
                            lastScreenRecordStatus = "Paused by Android screen lock — tap Activate Screen Recording in Guard to re-arm.";
                        }
                    }, handler);
                    activeProjection = mp;
                    lastScreenRecordStatus = "Armed (Entire Screen ready for unauthorized activity)";
                    Log.i(TAG, "MediaProjection initialized cleanly");
                }
            }
            // Keep a single persistent VirtualDisplay alive across clips with an idle SurfaceTexture so SurfaceFlinger stays ON
            if (activeProjection != null && persistentDisplay == null) {
                int[] dim = computeSafeVideoSize();
                int dpi = getResources().getDisplayMetrics().densityDpi;
                dummySurfaceTexture = new SurfaceTexture(10);
                dummySurfaceTexture.setDefaultBufferSize(dim[0], dim[1]);
                dummyIdleSurface = new Surface(dummySurfaceTexture);
                persistentDisplay = activeProjection.createVirtualDisplay(
                        "ZolGuardPersistentScreen",
                        dim[0],
                        dim[1],
                        dpi,
                        DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                        dummyIdleSurface,
                        null,
                        cameraHandler
                );
                Log.i(TAG, "Persistent VirtualDisplay created (" + dim[0] + "x" + dim[1] + ") with idle surface");
            }
        } catch (Exception ex) {
            Log.e(TAG, "initMediaProjectionIfAvailable error: " + ex.getClass().getSimpleName() + ": " + ex.getMessage());
            lastScreenRecordStatus = "MediaProjection init error: " + ex.getMessage();
            releasePersistentDisplay();
            activeProjection = null;
            projectionResultData = null;
            projectionResultCode = 0;
        }
    }

    private int[] computeSafeVideoSize() {
        int rawW = getResources().getDisplayMetrics().widthPixels;
        int rawH = getResources().getDisplayMetrics().heightPixels;
        float scale = Math.min(
                1.0f,
                Math.min(
                        720.0f / Math.max(1, Math.min(rawW, rawH)),
                        1280.0f / Math.max(1, Math.max(rawW, rawH))
                )
        );
        int prefW = Math.max(320, (Math.round(rawW * scale) / 16) * 16);
        int prefH = Math.max(480, (Math.round(rawH * scale) / 16) * 16);
        return new int[]{prefW, prefH};
    }

    private static void releasePersistentDisplay() {
        try {
            if (persistentDisplay != null) {
                persistentDisplay.setSurface(null);
                persistentDisplay.release();
            }
        } catch (Exception ignored) {
        }
        persistentDisplay = null;
        try {
            if (dummyIdleSurface != null) {
                dummyIdleSurface.release();
            }
        } catch (Exception ignored) {
        }
        dummyIdleSurface = null;
        try {
            if (dummySurfaceTexture != null) {
                dummySurfaceTexture.release();
            }
        } catch (Exception ignored) {
        }
        dummySurfaceTexture = null;
    }

    public static void stopProjectionToken() {
        releasePersistentDisplay();
        try {
            if (activeProjection != null) {
                activeProjection.stop();
            }
        } catch (Exception ignored) {
        }
        activeProjection = null;
        projectionResultData = null;
        projectionResultCode = 0;
    }

    @Override
    public void onDestroy() {
        isRunning = false;
        unregisterContinuousLocationUpdates();
        handler.removeCallbacks(gpsHeartbeatTask);
        handler.removeCallbacks(appMonitorTask);
        try {
            unregisterReceiver(unlockReceiver);
        } catch (Exception ignored) {
        }
        stopProjectionToken();
        if (mlFaceDetector != null) {
            try { mlFaceDetector.close(); } catch (Exception ignored) {}
            mlFaceDetector = null;
        }
        if (cameraThread != null) {
            cameraThread.quitSafely();
        }
        executor.shutdownNow();
        mediaExecutor.shutdownNow();
        super.onDestroy();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (prefs.getBoolean(KEY_ENABLED, false)) {
            try {
                Intent restart = new Intent(getApplicationContext(), SentinelGuardService.class);
                PendingIntent pi = PendingIntent.getService(
                        getApplicationContext(),
                        9091,
                        restart,
                        PendingIntent.FLAG_ONE_SHOT | PendingIntent.FLAG_IMMUTABLE
                );
                AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
                if (am != null) {
                    am.set(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + 1200L, pi);
                }
            } catch (Exception ignored) {
            }
        }
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    public static boolean hasLocationPermission(Context ctx) {
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean hasUsageStatsPermission(Context ctx) {
        try {
            AppOpsManager appOps = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
            if (appOps == null) return false;
            int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.getPackageName())
                    : appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.getPackageName());
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (Exception e) {
            return false;
        }
    }

    private boolean isScreenInteractive() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            return pm == null || pm.isInteractive();
        } catch (Exception e) {
            return true;
        }
    }

    private boolean isKeyguardLocked() {
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            return km != null && km.isKeyguardLocked();
        } catch (Exception e) {
            return false;
        }
    }

    private boolean isScreenUnlocked() {
        return isScreenInteractive() && !isKeyguardLocked();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID,
                    "ZolGuard 24/7 Live Device Monitor",
                    NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("Monitors live GPS, app activity, and unrecognized subject checks 24/7.");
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
                .setContentTitle("ZolGuard 24/7 Live Device Monitor")
                .setContentText("Monitoring active screen, app activity & biometric security.")
                .setSmallIcon(android.R.drawable.ic_lock_lock)
                .setOngoing(true)
                .setContentIntent(pi)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();
    }

    private synchronized void registerContinuousLocationUpdates() {
        if (locationUpdatesRegistered || !hasLocationPermission(this)) return;
        try {
            LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
            if (lm == null) return;
            boolean registeredAny = false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && lm.isProviderEnabled(LocationManager.FUSED_PROVIDER)) {
                try {
                    lm.requestLocationUpdates(LocationManager.FUSED_PROVIDER, 15_000L, 5.0f, continuousLocationListener, Looper.getMainLooper());
                    registeredAny = true;
                } catch (Exception ignored) {
                }
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                    && lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                try {
                    lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 15_000L, 5.0f, continuousLocationListener, Looper.getMainLooper());
                    registeredAny = true;
                } catch (Exception ignored) {
                }
            }
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                try {
                    lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 25_000L, 15.0f, continuousLocationListener, Looper.getMainLooper());
                    registeredAny = true;
                } catch (Exception ignored) {
                }
            }
            locationUpdatesRegistered = registeredAny;
        } catch (Exception ignored) {
        }
    }

    private synchronized void unregisterContinuousLocationUpdates() {
        if (!locationUpdatesRegistered) return;
        try {
            LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
            if (lm != null) {
                lm.removeUpdates(continuousLocationListener);
            }
        } catch (Exception ignored) {
        }
        locationUpdatesRegistered = false;
    }

    private static boolean isBetterLocation(Location candidate, Location currentBest) {
        if (candidate == null) return false;
        if (Math.abs(candidate.getLatitude()) < 1e-6 && Math.abs(candidate.getLongitude()) < 1e-6) return false;
        if (currentBest == null) return true;
        long timeDelta = candidate.getTime() - currentBest.getTime();
        boolean isSignificantlyNewer = timeDelta > 120_000L;
        boolean isSignificantlyOlder = timeDelta < -120_000L;
        if (isSignificantlyNewer) return true;
        if (isSignificantlyOlder) return false;

        float accDelta = candidate.getAccuracy() - currentBest.getAccuracy();
        boolean isMoreAccurate = accDelta < 0;
        boolean isSignificantlyLessAccurate = accDelta > 80.0f;
        if (isMoreAccurate) return true;
        if (timeDelta > 0 && !isSignificantlyLessAccurate) return true;
        return false;
    }

    private Location getBestLocation() {
        if (!hasLocationPermission(this)) return null;
        try {
            LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
            if (lm == null) return null;
            Location best = lastAccurateLocation;
            boolean hasFine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                try {
                    Location fused = lm.getLastKnownLocation(LocationManager.FUSED_PROVIDER);
                    if (isBetterLocation(fused, best)) best = fused;
                } catch (Exception ignored) {
                }
            }
            String[] providers = new String[]{
                LocationManager.GPS_PROVIDER,
                LocationManager.NETWORK_PROVIDER,
                LocationManager.PASSIVE_PROVIDER
            };
            for (String p : providers) {
                try {
                    if (LocationManager.GPS_PROVIDER.equals(p) && !hasFine) continue;
                    Location cand = lm.getLastKnownLocation(p);
                    if (isBetterLocation(cand, best)) {
                        best = cand;
                    }
                } catch (Exception ignored) {
                }
            }

            // Request a fresh high-accuracy fix if missing, older than 25s, or coarser than 60m
            long nowMs = System.currentTimeMillis();
            boolean needFresh = best == null
                    || (nowMs - best.getTime() > 25_000L)
                    || (best.hasAccuracy() && best.getAccuracy() > 60.0f);
            if (needFresh && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                String[] activeOrder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                        ? new String[]{LocationManager.FUSED_PROVIDER, LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}
                        : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER};
                for (String activeProvider : activeOrder) {
                    if (LocationManager.GPS_PROVIDER.equals(activeProvider) && !hasFine) continue;
                    try {
                        if (!lm.isProviderEnabled(activeProvider)) continue;
                    } catch (Exception ignored) {
                        continue;
                    }
                    final Location[] fresh = new Location[1];
                    CountDownLatch latch = new CountDownLatch(1);
                    CancellationSignal cs = new CancellationSignal();
                    try {
                        lm.getCurrentLocation(activeProvider, cs, getMainExecutor(), loc -> {
                            fresh[0] = loc;
                            latch.countDown();
                        });
                        if (!latch.await(3200L, TimeUnit.MILLISECONDS)) {
                            cs.cancel();
                        }
                    } catch (Exception ignored) {
                        cs.cancel();
                    }
                    if (fresh[0] != null && isBetterLocation(fresh[0], best)) {
                        best = fresh[0];
                        lastAccurateLocation = fresh[0];
                    }
                    if (best != null && (System.currentTimeMillis() - best.getTime() <= 25_000L)
                            && (!best.hasAccuracy() || best.getAccuracy() <= 50.0f)) {
                        break;
                    }
                }
            }
            if (best != null) {
                lastAccurateLocation = best;
            }
            return best;
        } catch (Exception e) {
            return null;
        }
    }

    private void sendBackgroundTelemetry() {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String apiBase = prefs.getString(KEY_API_BASE, "");
            String token = prefs.getString(KEY_TOKEN, "");
            if (apiBase == null || apiBase.isEmpty() || token == null || token.isEmpty()) return;

            Location loc = getBestLocation();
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
        }
    }

    private void pollForegroundAndFace() {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            if (!prefs.getBoolean(KEY_LIVE_APP_MONITOR, true)) return;
            if (!isScreenInteractive()) return;

            // Even when screen lock is NOT opened, capture and check the Lock Screen viewer!
            if (isKeyguardLocked()) {
                tryBackgroundFaceCapture("Lock Screen (Phone Locked)", "android.lockscreen");
                return;
            }

            if (hasUsageStatsPermission(this)) {
                UsageStatsManager usm = (UsageStatsManager) getSystemService(Context.USAGE_STATS_SERVICE);
                if (usm != null) {
                    long end = System.currentTimeMillis();
                    long begin = end - 600_000L; // 10-minute lookback catches apps kept open longer than 25s
                    String latestPkg = null;
                    UsageEvents events = usm.queryEvents(begin, end);
                    if (events != null) {
                        UsageEvents.Event ev = new UsageEvents.Event();
                        while (events.hasNextEvent()) {
                            events.getNextEvent(ev);
                            int et = ev.getEventType();
                            if (et == UsageEvents.Event.MOVE_TO_FOREGROUND
                                    || et == UsageEvents.Event.ACTIVITY_RESUMED) {
                                String cand = ev.getPackageName();
                                if (!isIgnoredSystemPackage(cand)) {
                                    latestPkg = cand;
                                    if (!cand.equals(getPackageName())) {
                                        recordRecentAppLabel(resolveAppLabel(cand), ev.getTimeStamp());
                                    }
                                }
                            }
                        }
                    }
                    if (latestPkg == null) {
                        List<UsageStats> stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, end - 3_600_000L, end);
                        long newestUsed = 0L;
                        if (stats != null) {
                            for (UsageStats st : stats) {
                                String pkg = st.getPackageName();
                                if (!isIgnoredSystemPackage(pkg) && st.getLastTimeUsed() > newestUsed) {
                                    newestUsed = st.getLastTimeUsed();
                                    latestPkg = pkg;
                                }
                            }
                        }
                    }
                    if (latestPkg != null && !latestPkg.isEmpty()) {
                        currentAppPkg = latestPkg;
                        currentAppLabel = latestPkg.equals(getPackageName())
                                ? "ZolGuard App"
                                : resolveAppLabel(latestPkg);
                        if (!latestPkg.equals(getPackageName())) {
                            recordRecentAppLabel(currentAppLabel, end);
                        }
                        if (!latestPkg.equals(lastReportedPackage) && !latestPkg.equals(getPackageName())) {
                            lastReportedPackage = latestPkg;
                            sendAppActivity(currentAppLabel, currentAppPkg, "app_opened");
                        }
                    }
                }
            }

            // Continuous ~45s front-camera face verification while screen is unlocked —
            // even if the user stays inside the same app or inside SentinelAI!
            tryBackgroundFaceCapture(currentAppLabel, currentAppPkg);
        } catch (Exception ignored) {
        }
    }

    private boolean isIgnoredSystemPackage(String pkg) {
        if (pkg == null || pkg.isEmpty()) return true;
        String lower = pkg.toLowerCase(Locale.US);
        return lower.contains("launcher")
                || lower.equals("com.android.systemui")
                || lower.equals("com.oppo.quicksearchbox")
                || lower.equals("com.oplus.gesture")
                || lower.equals("com.coloros.recents")
                || lower.equals("com.android.permissioncontroller")
                || lower.equals("com.google.android.permissioncontroller")
                || lower.equals("com.android.packageinstaller")
                || lower.equals("com.google.android.packageinstaller")
                || lower.contains("inputmethod")
                || lower.equals("com.google.android.inputmethod.latin")
                || lower.equals("com.android.shell");
    }

    private void recordRecentAppLabel(String label, long timestampMs) {
        if (label == null || label.isEmpty() || "ZolGuard App".equals(label)) return;
        synchronized (recentApps) {
            recentApps.remove(label);
            recentApps.put(label, timestampMs > 0 ? timestampMs : System.currentTimeMillis());
            while (recentApps.size() > 8) {
                String eldest = recentApps.keySet().iterator().next();
                recentApps.remove(eldest);
            }
        }
    }

    private String formatRecentAppsSummary() {
        long cutoff = System.currentTimeMillis() - 600_000L;
        StringBuilder sb = new StringBuilder();
        synchronized (recentApps) {
            recentApps.entrySet().removeIf(e -> e.getValue() < cutoff);
            int count = 0;
            String[] keys = recentApps.keySet().toArray(new String[0]);
            for (int i = keys.length - 1; i >= 0 && count < 6; i--) {
                if (sb.length() > 0) sb.append(", ");
                sb.append(keys[i]);
                count++;
            }
        }
        return sb.toString();
    }

    private synchronized FaceDetector getFaceDetector() {
        if (mlFaceDetector == null) {
            FaceDetectorOptions opts = new FaceDetectorOptions.Builder()
                    .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST)
                    .setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_ALL)
                    .setMinFaceSize(0.14f)
                    .build();
            mlFaceDetector = FaceDetection.getClient(opts);
        }
        return mlFaceDetector;
    }

    private static float dist2d(PointF a, PointF b) {
        return (float) Math.hypot(a.x - b.x, a.y - b.y);
    }

    private String[] extractMlKitFaceMetadata(byte[] jpegBytes, String appName) {
        // Returns [statusTag("FACE"|"NO_FACE"|"ERR"), faceBboxCsv, landmarks2dJson]
        Bitmap bmp = null;
        try {
            bmp = BitmapFactory.decodeByteArray(jpegBytes, 0, jpegBytes.length);
            if (bmp == null || bmp.getWidth() < 32 || bmp.getHeight() < 32) {
                return new String[]{"ERR", "", ""};
            }
            InputImage image = InputImage.fromBitmap(bmp, 0);
            List<Face> faces = Tasks.await(getFaceDetector().process(image), 3, TimeUnit.SECONDS);
            if (faces == null || faces.isEmpty()) {
                return new String[]{"NO_FACE", "", ""};
            }
            Face largest = faces.get(0);
            long maxArea = -1L;
            for (Face f : faces) {
                Rect r = f.getBoundingBox();
                long area = (long) Math.max(0, r.width()) * Math.max(0, r.height());
                if (area > maxArea) {
                    maxArea = area;
                    largest = f;
                }
            }
            Rect box = largest.getBoundingBox();
            float w = (float) bmp.getWidth();
            float h = (float) bmp.getHeight();
            float x1 = Math.max(0.0f, Math.min(1.0f, box.left / w));
            float y1 = Math.max(0.0f, Math.min(1.0f, box.top / h));
            float x2 = Math.max(0.0f, Math.min(1.0f, box.right / w));
            float y2 = Math.max(0.0f, Math.min(1.0f, box.bottom / h));
            String bboxCsv = String.format(Locale.US, "%.4f,%.4f,%.4f,%.4f", x1, y1, x2, y2);

            String lm2dJson = "";
            FaceLandmark le = largest.getLandmark(FaceLandmark.LEFT_EYE);
            FaceLandmark re = largest.getLandmark(FaceLandmark.RIGHT_EYE);
            FaceLandmark nose = largest.getLandmark(FaceLandmark.NOSE_BASE);
            FaceLandmark ml = largest.getLandmark(FaceLandmark.MOUTH_LEFT);
            FaceLandmark mr = largest.getLandmark(FaceLandmark.MOUTH_RIGHT);
            FaceLandmark mb = largest.getLandmark(FaceLandmark.MOUTH_BOTTOM);
            if (le != null && re != null && nose != null && ml != null && mr != null && mb != null) {
                PointF pLe = le.getPosition();
                PointF pRe = re.getPosition();
                PointF pNose = nose.getPosition();
                PointF pMl = ml.getPosition();
                PointF pMr = mr.getPosition();
                PointF pMb = mb.getPosition();
                PointF eyeMid = new PointF((pLe.x + pRe.x) * 0.5f, (pLe.y + pRe.y) * 0.5f);
                float iod = Math.max(12.0f, dist2d(pLe, pRe));
                float dLeNose = dist2d(pLe, pNose);
                float dReNose = dist2d(pRe, pNose);
                float dNoseMb = Math.max(4.0f, dist2d(pNose, pMb));
                float diagPair1 = dist2d(pLe, pMl) + dist2d(pRe, pMr);
                float diagPair2 = dist2d(pLe, pMr) + dist2d(pRe, pMl);

                JSONArray arr = new JSONArray();
                arr.put(Math.round(((dLeNose + dReNose) * 0.5f / iod) * 10000.0) / 10000.0);
                arr.put(Math.round((Math.min(dLeNose, dReNose) / Math.max(1.0f, Math.max(dLeNose, dReNose))) * 10000.0) / 10000.0);
                arr.put(Math.round((dist2d(pMl, pMr) / iod) * 10000.0) / 10000.0);
                arr.put(Math.round((dNoseMb / iod) * 10000.0) / 10000.0);
                arr.put(Math.round((dist2d(eyeMid, pMb) / iod) * 10000.0) / 10000.0);
                arr.put(Math.round(((Math.min(diagPair1, diagPair2) * 0.5f) / iod) * 10000.0) / 10000.0);
                arr.put(Math.round((dist2d(eyeMid, pNose) / dNoseMb) * 10000.0) / 10000.0);
                arr.put(Math.round((((dist2d(pLe, pMb) + dist2d(pRe, pMb)) * 0.5f) / iod) * 10000.0) / 10000.0);
                lm2dJson = arr.toString();
            }
            return new String[]{"FACE", bboxCsv, lm2dJson};
        } catch (Exception ex) {
            Log.w(TAG, "MLKit face detection fallback (" + appName + "): " + ex.getMessage());
            return new String[]{"ERR", "", ""};
        } finally {
            if (bmp != null) bmp.recycle();
        }
    }

    private String resolveAppLabel(String pkg) {
        try {
            PackageManager pm = getPackageManager();
            ApplicationInfo info = pm.getApplicationInfo(pkg, 0);
            CharSequence label = pm.getApplicationLabel(info);
            return label != null ? label.toString() : pkg;
        } catch (Exception e) {
            return pkg;
        }
    }

    private String escapeJson(String s) {
        if (s == null) return "";
        return s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", " ");
    }

    private void sendAppActivity(String appName, String pkgName, String kind) {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String apiBase = prefs.getString(KEY_API_BASE, "");
            String token = prefs.getString(KEY_TOKEN, "");
            if (apiBase == null || apiBase.isEmpty() || token == null || token.isEmpty()) return;

            Location loc = getBestLocation();
            String lat = loc != null ? String.valueOf(loc.getLatitude()) : "";
            String lon = loc != null ? String.valueOf(loc.getLongitude()) : "";
            String devLabel = Build.MANUFACTURER + " " + Build.MODEL;

            URL url = new URL(apiBase.replaceAll("/$", "") + "/guard/device-monitor/activity");
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("Authorization", "Bearer " + token);

            String payload = "{\"app_name\":\"" + escapeJson(appName)
                    + "\",\"package_name\":\"" + escapeJson(pkgName)
                    + "\",\"event_kind\":\"" + escapeJson(kind)
                    + "\",\"device_label\":\"" + escapeJson(devLabel)
                    + "\",\"latitude\":\"" + escapeJson(lat)
                    + "\",\"longitude\":\"" + escapeJson(lon) + "\"}";
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload.getBytes(StandardCharsets.UTF_8));
            }
            conn.getResponseCode();
            conn.disconnect();
        } catch (Exception ignored) {
        }
    }

    private byte[] normalizeCaptureRotation(byte[] rawBytes, int sensorOrientation, boolean isFront) {
        if (rawBytes == null || rawBytes.length == 0) return rawBytes;
        try {
            Bitmap bmp = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.length);
            if (bmp == null) return rawBytes;
            int degrees = sensorOrientation % 360;
            if (degrees == 0 && !isFront) {
                bmp.recycle();
                return rawBytes;
            }
            Matrix m = new Matrix();
            if (degrees != 0) m.postRotate(degrees);
            Bitmap rotated = Bitmap.createBitmap(bmp, 0, 0, bmp.getWidth(), bmp.getHeight(), m, true);
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            rotated.compress(Bitmap.CompressFormat.JPEG, 95, baos);
            if (rotated != bmp) rotated.recycle();
            bmp.recycle();
            return baos.toByteArray();
        } catch (Exception ignored) {
            return rawBytes;
        }
    }

    private void tryBackgroundFaceCapture(String appName, String pkgName) {
        long nowMs = System.currentTimeMillis();
        boolean onLockScreen = "android.lockscreen".equals(pkgName) || isKeyguardLocked();
        long minGap = onLockScreen
                ? MIN_LOCKSCREEN_CAPTURE_GAP_MS
                : ((nowMs - lastNonOwnerMs < 180_000L && !appName.equals(lastCapturedAppName))
                        ? 20_000L
                        : MIN_FACE_CAPTURE_GAP_MS);
        if (nowMs - lastFaceCaptureMs < minGap) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        if (!cameraBusy.compareAndSet(false, true)) {
            Log.i(TAG, "Skipping still check while Camera2 is busy (" + appName + ")");
            return;
        }
        lastFaceCaptureMs = nowMs;
        lastCapturedAppName = appName;

        SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String camMode = prefs.getString(KEY_MONITOR_CAMERA, "front");
        boolean wantBack = "back".equals(camMode);
        if ("both".equals(camMode)) {
            wantBack = useBackNext;
            useBackNext = !useBackNext;
        }
        final int targetLens = wantBack ? CameraCharacteristics.LENS_FACING_BACK : CameraCharacteristics.LENS_FACING_FRONT;
        final boolean isFrontCamera = !wantBack;
        final String camLabel = isFrontCamera ? "Front Cam" : "Back Cam";

        try {
            CameraManager manager = (CameraManager) getSystemService(Context.CAMERA_SERVICE);
            if (manager == null) return;
            String chosenId = null;
            int sensorOrient = 0;
            for (String id : manager.getCameraIdList()) {
                CameraCharacteristics ch = manager.getCameraCharacteristics(id);
                Integer facing = ch.get(CameraCharacteristics.LENS_FACING);
                if (facing != null && facing == targetLens) {
                    chosenId = id;
                    Integer ori = ch.get(CameraCharacteristics.SENSOR_ORIENTATION);
                    sensorOrient = ori != null ? ori : 0;
                    break;
                }
            }
            if (chosenId == null && manager.getCameraIdList().length > 0) {
                chosenId = manager.getCameraIdList()[0];
            }
            if (chosenId == null) {
                cameraBusy.set(false);
                return;
            }
            final int finalSensorOrient = sensorOrient;

            final ImageReader warmupReader = ImageReader.newInstance(640, 480, ImageFormat.YUV_420_888, 2);
            warmupReader.setOnImageAvailableListener(wr -> {
                Image im = null;
                try {
                    im = wr.acquireLatestImage();
                } catch (Exception ignored) {
                } finally {
                    if (im != null) im.close();
                }
            }, cameraHandler);
            int stillW = 1280;
            int stillH = 960;
            try {
                CameraCharacteristics chosenChars = manager.getCameraCharacteristics(chosenId);
                StreamConfigurationMap map = chosenChars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
                if (map != null) {
                    Size[] sizes = map.getOutputSizes(ImageFormat.JPEG);
                    if (sizes != null && sizes.length > 0) {
                        Size best = null;
                        int bestDiff = Integer.MAX_VALUE;
                        for (Size s : sizes) {
                            if (s.getWidth() >= 640 && s.getWidth() <= 1920 && s.getHeight() >= 480 && s.getHeight() <= 1440) {
                                int diff = Math.abs(s.getWidth() - 1280) + Math.abs(s.getHeight() - 960);
                                if (diff < bestDiff) {
                                    bestDiff = diff;
                                    best = s;
                                }
                            }
                        }
                        if (best != null) {
                            stillW = best.getWidth();
                            stillH = best.getHeight();
                        }
                    }
                }
            } catch (Exception ignored) {
            }
            final ImageReader reader = ImageReader.newInstance(stillW, stillH, ImageFormat.JPEG, 2);
            final AtomicBoolean captureDone = new AtomicBoolean(false);
            final CameraDevice[] openedCam = new CameraDevice[1];
            final Runnable cleanupAll = () -> {
                if (captureDone.getAndSet(true)) {
                    try { if (openedCam[0] != null) openedCam[0].close(); } catch (Exception ignored) {}
                    try { warmupReader.close(); } catch (Exception ignored) {}
                    try { reader.close(); } catch (Exception ignored) {}
                    cameraBusy.set(false);
                    return;
                }
                try { if (openedCam[0] != null) openedCam[0].close(); } catch (Exception ignored) {}
                try { warmupReader.close(); } catch (Exception ignored) {}
                try { reader.close(); } catch (Exception ignored) {}
                cameraBusy.set(false);
            };

            reader.setOnImageAvailableListener(imgReader -> {
                Image img = null;
                try {
                    img = imgReader.acquireLatestImage();
                    if (img != null && !captureDone.get()) {
                        captureDone.set(true);
                        ByteBuffer buf = img.getPlanes()[0].getBuffer();
                        byte[] raw = new byte[buf.remaining()];
                        buf.get(raw);
                        byte[] upright = normalizeCaptureRotation(raw, finalSensorOrient, isFrontCamera);
                        Log.i(TAG, "Captured " + upright.length + " byte JPEG from " + camLabel + " (" + appName + ")");
                        executor.execute(() -> {
                            String[] mlMeta = extractMlKitFaceMetadata(upright, appName);
                            if ("NO_FACE".equals(mlMeta[0])) {
                                lastFaceCheckStatus = "No face visible (" + appName + ") — skipped";
                                Log.i(TAG, lastFaceCheckStatus);
                                return;
                            }
                            uploadFaceSnapshot(upright, appName + " (" + camLabel + ")", pkgName, mlMeta[1], mlMeta[2]);
                        });
                    }
                } catch (Exception ex) {
                    lastFaceCheckStatus = "Image read error: " + ex.getMessage();
                    Log.e(TAG, lastFaceCheckStatus);
                } finally {
                    if (img != null) img.close();
                    cameraHandler.post(() -> {
                        try { if (openedCam[0] != null) openedCam[0].close(); } catch (Exception ignored) {}
                        try { warmupReader.close(); } catch (Exception ignored) {}
                        try { reader.close(); } catch (Exception ignored) {}
                        cameraBusy.set(false);
                    });
                }
            }, cameraHandler);

            manager.openCamera(chosenId, new CameraDevice.StateCallback() {
                @Override
                public void onOpened(@NonNull CameraDevice camera) {
                    openedCam[0] = camera;
                    try {
                        CaptureRequest.Builder previewReq = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
                        previewReq.addTarget(warmupReader.getSurface());
                        previewReq.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
                        previewReq.set(CaptureRequest.CONTROL_AWB_MODE, CaptureRequest.CONTROL_AWB_MODE_AUTO);
                        previewReq.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);

                        CaptureRequest.Builder stillReq = camera.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
                        stillReq.addTarget(reader.getSurface());
                        stillReq.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
                        stillReq.set(CaptureRequest.CONTROL_AWB_MODE, CaptureRequest.CONTROL_AWB_MODE_AUTO);
                        stillReq.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
                        stillReq.set(CaptureRequest.JPEG_QUALITY, (byte) 95);

                        camera.createCaptureSession(Arrays.asList(warmupReader.getSurface(), reader.getSurface()), new CameraCaptureSession.StateCallback() {
                            @Override
                            public void onConfigured(@NonNull CameraCaptureSession session) {
                                try {
                                    // Warm up Auto-Exposure using YUV consumer (prevents SurfaceTexture stall on OPPO/ColorOS)
                                    session.setRepeatingRequest(previewReq.build(), null, cameraHandler);
                                    cameraHandler.postDelayed(() -> {
                                        if (captureDone.get()) return;
                                        try {
                                            session.stopRepeating();
                                            session.capture(stillReq.build(), new CameraCaptureSession.CaptureCallback() {}, cameraHandler);
                                        } catch (Exception ignored) {
                                        }
                                        // Safety cleanup only after generous window so JPEG callback finishes cleanly
                                        cameraHandler.postDelayed(cleanupAll, 2400L);
                                    }, 650L);
                                } catch (Exception e) {
                                    cleanupAll.run();
                                }
                            }

                            @Override
                            public void onConfigureFailed(@NonNull CameraCaptureSession session) {
                                cleanupAll.run();
                            }
                        }, cameraHandler);
                    } catch (Exception e) {
                        cleanupAll.run();
                    }
                }

                @Override
                public void onDisconnected(@NonNull CameraDevice camera) {
                    openedCam[0] = camera;
                    cleanupAll.run();
                }

                @Override
                public void onError(@NonNull CameraDevice camera, int error) {
                    openedCam[0] = camera;
                    lastFaceCheckStatus = "Camera2 busy/error code=" + error;
                    Log.w(TAG, lastFaceCheckStatus);
                    cleanupAll.run();
                }
            }, cameraHandler);
        } catch (Exception ex) {
            cameraBusy.set(false);
            lastFaceCheckStatus = "Camera open failed: " + ex.getMessage();
            Log.e(TAG, lastFaceCheckStatus);
        }
    }

    private void uploadFaceSnapshot(byte[] jpegBytes, String appName, String pkgName, String faceBbox, String landmarks2dJson) {
        if (jpegBytes == null || jpegBytes.length < 500) return;
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String apiBase = prefs.getString(KEY_API_BASE, "");
            String token = prefs.getString(KEY_TOKEN, "");
            if (apiBase == null || apiBase.isEmpty() || token == null || token.isEmpty()) {
                lastFaceCheckStatus = "Skipped face check: missing login session token";
                Log.w(TAG, lastFaceCheckStatus);
                return;
            }

            Location loc = getBestLocation();
            String lat = loc != null ? String.valueOf(loc.getLatitude()) : "";
            String lon = loc != null ? String.valueOf(loc.getLongitude()) : "";
            String devLabel = Build.MANUFACTURER + " " + Build.MODEL;
            String recentSummary = formatRecentAppsSummary();
            String boundary = "----SentinelBoundary" + System.currentTimeMillis();

            URL url = new URL(apiBase.replaceAll("/$", "") + "/guard/device-monitor/snapshot");
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(35000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);

            try (OutputStream os = conn.getOutputStream()) {
                writeFormField(os, boundary, "app_name", appName);
                writeFormField(os, boundary, "package_name", pkgName);
                writeFormField(os, boundary, "device_label", devLabel);
                writeFormField(os, boundary, "latitude", lat);
                writeFormField(os, boundary, "longitude", lon);
                writeFormField(os, boundary, "face_bbox", faceBbox != null ? faceBbox : "");
                writeFormField(os, boundary, "landmarks_2d_json", landmarks2dJson != null ? landmarks2dJson : "");
                writeFormField(os, boundary, "recent_apps", recentSummary);

                String fileHeader = "--" + boundary + "\r\n"
                        + "Content-Disposition: form-data; name=\"file\"; filename=\"monitor-face.jpg\"\r\n"
                        + "Content-Type: image/jpeg\r\n\r\n";
                os.write(fileHeader.getBytes(StandardCharsets.UTF_8));
                os.write(jpegBytes);
                os.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
            }
            int code = conn.getResponseCode();
            String body = "";
            if (code >= 200 && code < 300) {
                try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                    body = sb.toString();
                }
            }
            conn.disconnect();

            if (code < 200 || code >= 300) {
                lastFaceCheckStatus = "Face upload HTTP " + code + " (" + appName + ")";
                Log.w(TAG, lastFaceCheckStatus);
                return;
            }

            if (!body.isEmpty()) {
                JSONObject res = new JSONObject(body);
                boolean isOwner = res.optBoolean("is_owner", false);
                boolean isNonOwner = res.optBoolean("is_non_owner", false);
                boolean unreadable = res.optBoolean("unreadable", false);
                boolean setupIncomplete = res.has("setup_complete") && !res.optBoolean("setup_complete", true);
                double ownerScore = res.optDouble("owner_score", -1.0);
                String scoreStr = ownerScore >= 0.0 ? String.format(Locale.US, "score=%.2f, ", ownerScore) : "";
                int unknownPersonId = res.optInt("unknown_person_id", 0);
                int faceIncidentId = res.optInt("incident_id", 0);
                if (setupIncomplete) {
                    lastFaceCheckStatus = "Waiting for Owner Biometric Face setup";
                } else if (unreadable) {
                    lastFaceCheckStatus = "Frame skipped (" + res.optString("reason", "dark/covered") + ")";
                } else if (isOwner) {
                    lastFaceCheckStatus = "Owner verified (" + scoreStr + appName + ") — no alert";
                } else if (isNonOwner) {
                    lastNonOwnerMs = System.currentTimeMillis();
                    lastFaceCheckStatus = "Unauthorized face saved (#" + faceIncidentId + ", " + scoreStr + appName + ")";
                } else {
                    lastFaceCheckStatus = "Checked (" + appName + ")";
                }
                Log.i(TAG, "Snapshot result: " + lastFaceCheckStatus);

                boolean wantScreenRecord = prefs.getBoolean(KEY_SCREEN_RECORD_ENABLED, false);
                boolean wantScreenshot = prefs.getBoolean(KEY_AUTO_SCREENSHOT, true);
                int clipSeconds = prefs.getInt(KEY_SCREEN_RECORD_SECONDS, 30);
                if (clipSeconds != 15 && clipSeconds != 30 && clipSeconds != 60) {
                    clipSeconds = 30;
                }
                long clipDurationMs = clipSeconds * 1000L;
                if (isNonOwner) {
                    boolean lockedNow = isKeyguardLocked();
                    boolean hasProj = activeProjection != null || projectionResultData != null;
                    if (wantScreenRecord && !lockedNow && hasProj) {
                        mediaExecutor.execute(() ->
                                tryRecordNonOwnerScreenClip(unknownPersonId, faceIncidentId, appName, pkgName, clipDurationMs)
                        );
                    } else if (wantScreenRecord) {
                        // Lock Screen OR Android OS revoked MediaProjection on lock -> record 8s Front-Camera intruder MP4!
                        mediaExecutor.execute(() ->
                                tryRecordCameraIntruderVideo(unknownPersonId, faceIncidentId, appName, pkgName, 8000L)
                        );
                    } else if (wantScreenshot && !lockedNow && hasProj) {
                        mediaExecutor.execute(() ->
                                captureWholeScreenScreenshot(unknownPersonId, appName, pkgName)
                        );
                    }
                }
            }
        } catch (Exception ex) {
            lastFaceCheckStatus = "Face upload error: " + ex.getClass().getSimpleName() + ": " + ex.getMessage();
            Log.e(TAG, lastFaceCheckStatus);
        }
    }

    private void captureWholeScreenScreenshot(int unknownPersonId, String appName, String pkgName) {
        initMediaProjectionIfAvailable();
        if (activeProjection == null || persistentDisplay == null) return;
        int[] dim = computeSafeVideoSize();
        int width = dim[0];
        int height = dim[1];
        int dpi = getResources().getDisplayMetrics().densityDpi;
        ImageReader snapReader = null;
        try {
            snapReader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2);
            final AtomicBoolean gotFrame = new AtomicBoolean(false);
            final byte[][] jpegOut = new byte[1][];
            snapReader.setOnImageAvailableListener(reader -> {
                if (gotFrame.get()) return;
                Image image = null;
                try {
                    image = reader.acquireLatestImage();
                    if (image != null) {
                        Image.Plane[] planes = image.getPlanes();
                        ByteBuffer buffer = planes[0].getBuffer();
                        int pixelStride = planes[0].getPixelStride();
                        int rowStride = planes[0].getRowStride();
                        int rowPadding = rowStride - pixelStride * width;
                        Bitmap fullBmp = Bitmap.createBitmap(width + rowPadding / pixelStride, height, Bitmap.Config.ARGB_8888);
                        fullBmp.copyPixelsFromBuffer(buffer);
                        Bitmap cropped = Bitmap.createBitmap(fullBmp, 0, 0, width, height);
                        ByteArrayOutputStream baos = new ByteArrayOutputStream();
                        cropped.compress(Bitmap.CompressFormat.JPEG, 92, baos);
                        jpegOut[0] = baos.toByteArray();
                        gotFrame.set(true);
                        if (cropped != fullBmp) cropped.recycle();
                        fullBmp.recycle();
                    }
                } catch (Exception ignored) {
                } finally {
                    if (image != null) image.close();
                }
            }, cameraHandler);

            persistentDisplay.resize(width, height, dpi);
            persistentDisplay.setSurface(snapReader.getSurface());
            for (int i = 0; i < 15 && !gotFrame.get(); i++) {
                Thread.sleep(100L);
            }
            persistentDisplay.setSurface(dummyIdleSurface);
            if (jpegOut[0] != null && jpegOut[0].length > 500) {
                uploadScreenScreenshot(jpegOut[0], unknownPersonId, appName, pkgName);
            }
        } catch (Exception ex) {
            Log.e(TAG, "captureWholeScreenScreenshot error: " + ex.getMessage());
        } finally {
            try { if (persistentDisplay != null) persistentDisplay.setSurface(dummyIdleSurface); } catch (Exception ignored) {}
            try { if (snapReader != null) snapReader.close(); } catch (Exception ignored) {}
        }
    }

    private void uploadScreenScreenshot(byte[] jpegBytes, int unknownPersonId, String appName, String pkgName) {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String apiBase = prefs.getString(KEY_API_BASE, "");
            String token = prefs.getString(KEY_TOKEN, "");
            if (apiBase == null || apiBase.isEmpty() || token == null || token.isEmpty()) return;

            Location loc = getBestLocation();
            String lat = loc != null ? String.valueOf(loc.getLatitude()) : "";
            String lon = loc != null ? String.valueOf(loc.getLongitude()) : "";
            String devLabel = Build.MANUFACTURER + " " + Build.MODEL;
            String boundary = "----SentinelSnapBoundary" + System.currentTimeMillis();

            URL url = new URL(apiBase.replaceAll("/$", "") + "/guard/device-monitor/screenshot");
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(12000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);

            try (OutputStream os = conn.getOutputStream()) {
                writeFormField(os, boundary, "unknown_person_id", String.valueOf(unknownPersonId));
                writeFormField(os, boundary, "app_name", appName);
                writeFormField(os, boundary, "package_name", pkgName);
                writeFormField(os, boundary, "device_label", devLabel);
                writeFormField(os, boundary, "latitude", lat);
                writeFormField(os, boundary, "longitude", lon);

                String fileHeader = "--" + boundary + "\r\n"
                        + "Content-Disposition: form-data; name=\"file\"; filename=\"screen-snapshot.jpg\"\r\n"
                        + "Content-Type: image/jpeg\r\n\r\n";
                os.write(fileHeader.getBytes(StandardCharsets.UTF_8));
                os.write(jpegBytes);
                os.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
            }
            conn.getResponseCode();
            conn.disconnect();
        } catch (Exception ignored) {
        }
    }

    private void tryRecordNonOwnerScreenClip(int unknownPersonId, int faceIncidentId, String appName, String pkgName, long durationMs) {
        long nowMs = System.currentTimeMillis();
        if (isScreenRecording || (nowMs - lastScreenRecordMs < MIN_SCREEN_RECORD_GAP_MS)) return;
        initMediaProjectionIfAvailable();
        if (activeProjection == null || persistentDisplay == null) {
            lastScreenRecordStatus = "Screen recording permission inactive — tap Enable Screen Recording in Guard.";
            Log.w(TAG, lastScreenRecordStatus);
            return;
        }

        long targetMs = Math.max(5_000L, Math.min(durationMs, 60_000L));
        acquireBriefWakeLock(targetMs + 25_000L);
        isScreenRecording = true;
        lastScreenRecordMs = nowMs;
        File outFile = new File(getCacheDir(), "non-owner-screen-" + System.currentTimeMillis() + ".mp4");

        int[] pref = computeSafeVideoSize();
        int dpi = getResources().getDisplayMetrics().densityDpi;
        int[][] profiles = new int[][]{
                pref,
                new int[]{480, 864},
                new int[]{360, 640},
        };

        boolean recorded = false;
        String lastErr = "";
        for (int[] prof : profiles) {
            if (activeProjection == null || persistentDisplay == null) break;
            int width = prof[0];
            int height = prof[1];
            MediaRecorder recorder = null;
            try {
                if (outFile.exists()) outFile.delete();
                int bitRate = targetMs >= 55_000L ? 650_000 : (targetMs >= 25_000L ? 850_000 : 1_000_000);
                int fps = targetMs >= 55_000L ? 10 : (targetMs >= 25_000L ? 12 : 15);
                recorder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? new MediaRecorder(this) : new MediaRecorder();
                recorder.setVideoSource(MediaRecorder.VideoSource.SURFACE);
                recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
                recorder.setOutputFile(outFile.getAbsolutePath());
                recorder.setVideoSize(width, height);
                recorder.setVideoEncoder(MediaRecorder.VideoEncoder.H264);
                recorder.setVideoEncodingBitRate(bitRate);
                recorder.setVideoFrameRate(fps);
                recorder.prepare();

                // Reuse the single persistent VirtualDisplay via resize + setSurface (Android 14–16 safe!)
                persistentDisplay.resize(width, height, dpi);
                persistentDisplay.setSurface(recorder.getSurface());
                Thread.sleep(150L);
                recorder.start();
                lastScreenRecordStatus = "Recording " + (targetMs / 1000L) + "s clip (" + width + "x" + height + ")...";
                Log.i(TAG, lastScreenRecordStatus);
                long elapsed = 0L;
                while (elapsed < targetMs) {
                    Thread.sleep(500L);
                    elapsed += 500L;
                    if (activeProjection == null || persistentDisplay == null || !isScreenUnlocked()) {
                        break;
                    }
                }
                try {
                    // Flush EOS into MP4 before returning surface to idle dummySurfaceTexture
                    recorder.stop();
                } catch (Exception stopEx) {
                    Log.w(TAG, "MediaRecorder stop warning: " + stopEx.getMessage());
                }
                try {
                    if (persistentDisplay != null) persistentDisplay.setSurface(dummyIdleSurface);
                } catch (Exception ignored) {
                }
                if (outFile.exists() && outFile.length() > 1500) {
                    recorded = true;
                    break;
                }
            } catch (Exception ex) {
                lastErr = ex.getClass().getSimpleName() + ": " + ex.getMessage();
                Log.e(TAG, "Screen record attempt (" + width + "x" + height + ") failed: " + lastErr);
            } finally {
                try {
                    if (persistentDisplay != null) persistentDisplay.setSurface(dummyIdleSurface);
                } catch (Exception ignored) {
                }
                try {
                    if (recorder != null) recorder.release();
                } catch (Exception ignored) {
                }
            }
        }
        isScreenRecording = false;
        lastScreenRecordMs = System.currentTimeMillis();

        if (recorded && outFile.exists() && outFile.length() > 1500) {
            Log.i(TAG, "Recorded Screen MP4 size=" + outFile.length() + " bytes (" + appName + ")");
            uploadScreenVideo(outFile, unknownPersonId, faceIncidentId, appName, pkgName, "screen");
        } else {
            SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            if (!lastErr.isEmpty()) {
                lastScreenRecordStatus = "Screen recording failed (" + lastErr + ") — capturing camera & screenshot fallback";
                Log.w(TAG, lastScreenRecordStatus);
            }
            if (unknownPersonId > 0 || faceIncidentId > 0) {
                tryRecordCameraIntruderVideo(unknownPersonId, faceIncidentId, appName, pkgName, 8000L);
            }
            if (prefs.getBoolean(KEY_AUTO_SCREENSHOT, true)) {
                captureWholeScreenScreenshot(unknownPersonId, appName, pkgName);
            }
        }
        try {
            outFile.delete();
        } catch (Exception ignored) {
        }
    }

    private void tryRecordCameraIntruderVideo(int unknownPersonId, int faceIncidentId, String appName, String pkgName, long durationMs) {
        long nowMs = System.currentTimeMillis();
        if (isScreenRecording || (nowMs - lastScreenRecordMs < MIN_SCREEN_RECORD_GAP_MS)) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        for (int wait = 0; wait < 20; wait++) {
            if (cameraBusy.compareAndSet(false, true)) break;
            if (wait == 19) {
                Log.w(TAG, "Camera2 busy — skipped camera video clip (" + appName + ")");
                return;
            }
            try { Thread.sleep(150L); } catch (InterruptedException ignored) {}
        }

        long targetMs = Math.max(5_000L, Math.min(durationMs, 12_000L));
        acquireBriefWakeLock(targetMs + 15_000L);
        isScreenRecording = true;
        lastScreenRecordMs = System.currentTimeMillis();
        File outFile = new File(getCacheDir(), "intruder-cam-" + System.currentTimeMillis() + ".mp4");
        MediaRecorder recorder = null;
        CameraDevice camDevice = null;
        CameraCaptureSession camSession = null;
        try {
            CameraManager manager = (CameraManager) getSystemService(Context.CAMERA_SERVICE);
            if (manager == null) return;
            String chosenId = null;
            int sensorOrient = 270;
            for (String id : manager.getCameraIdList()) {
                CameraCharacteristics ch = manager.getCameraCharacteristics(id);
                Integer facing = ch.get(CameraCharacteristics.LENS_FACING);
                if (facing != null && facing == CameraCharacteristics.LENS_FACING_FRONT) {
                    chosenId = id;
                    Integer ori = ch.get(CameraCharacteristics.SENSOR_ORIENTATION);
                    sensorOrient = ori != null ? ori : 270;
                    break;
                }
            }
            if (chosenId == null && manager.getCameraIdList().length > 0) {
                chosenId = manager.getCameraIdList()[0];
            }
            if (chosenId == null) return;

            if (outFile.exists()) outFile.delete();
            recorder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? new MediaRecorder(this) : new MediaRecorder();
            recorder.setVideoSource(MediaRecorder.VideoSource.SURFACE);
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            recorder.setOutputFile(outFile.getAbsolutePath());
            recorder.setVideoSize(640, 480);
            recorder.setVideoEncoder(MediaRecorder.VideoEncoder.H264);
            recorder.setVideoEncodingBitRate(700_000);
            recorder.setVideoFrameRate(15);
            recorder.setOrientationHint(sensorOrient % 360);
            recorder.prepare();

            final Surface recSurface = recorder.getSurface();
            final CameraDevice[] camOut = new CameraDevice[1];
            final CameraCaptureSession[] sessOut = new CameraCaptureSession[1];
            final CountDownLatch readyLatch = new CountDownLatch(1);
            final AtomicBoolean openOk = new AtomicBoolean(false);

            manager.openCamera(chosenId, new CameraDevice.StateCallback() {
                @Override
                public void onOpened(@NonNull CameraDevice camera) {
                    camOut[0] = camera;
                    try {
                        CaptureRequest.Builder recReq = camera.createCaptureRequest(CameraDevice.TEMPLATE_RECORD);
                        recReq.addTarget(recSurface);
                        recReq.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
                        recReq.set(CaptureRequest.CONTROL_AWB_MODE, CaptureRequest.CONTROL_AWB_MODE_AUTO);
                        recReq.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_VIDEO);
                        camera.createCaptureSession(Arrays.asList(recSurface), new CameraCaptureSession.StateCallback() {
                            @Override
                            public void onConfigured(@NonNull CameraCaptureSession session) {
                                sessOut[0] = session;
                                try {
                                    session.setRepeatingRequest(recReq.build(), null, cameraHandler);
                                    openOk.set(true);
                                } catch (Exception ex) {
                                    Log.e(TAG, "Camera video repeating error: " + ex.getMessage());
                                }
                                readyLatch.countDown();
                            }

                            @Override
                            public void onConfigureFailed(@NonNull CameraCaptureSession session) {
                                readyLatch.countDown();
                            }
                        }, cameraHandler);
                    } catch (Exception ex) {
                        Log.e(TAG, "Camera video session build error: " + ex.getMessage());
                        readyLatch.countDown();
                    }
                }

                @Override
                public void onDisconnected(@NonNull CameraDevice camera) {
                    camOut[0] = camera;
                    readyLatch.countDown();
                }

                @Override
                public void onError(@NonNull CameraDevice camera, int error) {
                    camOut[0] = camera;
                    Log.w(TAG, "Camera video open error=" + error);
                    readyLatch.countDown();
                }
            }, cameraHandler);

            readyLatch.await(4000L, TimeUnit.MILLISECONDS);
            camDevice = camOut[0];
            camSession = sessOut[0];
            if (!openOk.get() || camDevice == null || camSession == null) {
                lastScreenRecordStatus = "Camera2 intruder video unavailable right now.";
                return;
            }
            recorder.start();
            lastScreenRecordStatus = "Recording " + (targetMs / 1000L) + "s Front-Camera intruder video (" + appName + ")...";
            Log.i(TAG, lastScreenRecordStatus);
            Thread.sleep(targetMs);
            try { camSession.stopRepeating(); } catch (Exception ignored) {}
            try {
                recorder.stop();
            } catch (Exception stopEx) {
                Log.w(TAG, "Camera MediaRecorder stop warning: " + stopEx.getMessage());
            }
            if (outFile.exists() && outFile.length() > 1500) {
                Log.i(TAG, "Recorded Camera MP4 size=" + outFile.length() + " bytes (" + appName + ")");
                uploadScreenVideo(outFile, unknownPersonId, faceIncidentId, appName, pkgName, "camera");
            }
        } catch (Exception ex) {
            lastScreenRecordStatus = "Camera video failed: " + ex.getMessage();
            Log.e(TAG, lastScreenRecordStatus);
        } finally {
            try { if (camSession != null) camSession.close(); } catch (Exception ignored) {}
            try { if (camDevice != null) camDevice.close(); } catch (Exception ignored) {}
            try { if (recorder != null) recorder.release(); } catch (Exception ignored) {}
            try { outFile.delete(); } catch (Exception ignored) {}
            isScreenRecording = false;
            lastScreenRecordMs = System.currentTimeMillis();
            cameraBusy.set(false);
        }
    }

    private void uploadScreenVideo(File videoFile, int unknownPersonId, int faceIncidentId, String appName, String pkgName, String videoSource) {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String apiBase = prefs.getString(KEY_API_BASE, "");
            String token = prefs.getString(KEY_TOKEN, "");
            if (apiBase == null || apiBase.isEmpty() || token == null || token.isEmpty()) return;

            Location loc = getBestLocation();
            String lat = loc != null ? String.valueOf(loc.getLatitude()) : "";
            String lon = loc != null ? String.valueOf(loc.getLongitude()) : "";
            String devLabel = Build.MANUFACTURER + " " + Build.MODEL;
            String boundary = "----SentinelVideoBoundary" + System.currentTimeMillis();

            byte[] videoBytes = new byte[(int) videoFile.length()];
            try (FileInputStream fis = new FileInputStream(videoFile)) {
                int off = 0;
                while (off < videoBytes.length) {
                    int n = fis.read(videoBytes, off, videoBytes.length - off);
                    if (n <= 0) break;
                    off += n;
                }
            }

            URL url = new URL(apiBase.replaceAll("/$", "") + "/guard/device-monitor/video");
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(45000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);

            try (OutputStream os = conn.getOutputStream()) {
                writeFormField(os, boundary, "unknown_person_id", String.valueOf(unknownPersonId));
                writeFormField(os, boundary, "face_incident_id", String.valueOf(faceIncidentId));
                writeFormField(os, boundary, "app_name", appName);
                writeFormField(os, boundary, "package_name", pkgName);
                writeFormField(os, boundary, "device_label", devLabel);
                writeFormField(os, boundary, "latitude", lat);
                writeFormField(os, boundary, "longitude", lon);
                writeFormField(os, boundary, "recent_apps", formatRecentAppsSummary());
                writeFormField(os, boundary, "video_source", videoSource != null ? videoSource : "screen");

                String fileHeader = "--" + boundary + "\r\n"
                        + "Content-Disposition: form-data; name=\"file\"; filename=\"non-owner-screen.mp4\"\r\n"
                        + "Content-Type: video/mp4\r\n\r\n";
                os.write(fileHeader.getBytes(StandardCharsets.UTF_8));
                os.write(videoBytes);
                os.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
            }
            int respCode = conn.getResponseCode();
            if (respCode < 200 || respCode >= 300) {
                String errBody = "";
                try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getErrorStream(), StandardCharsets.UTF_8))) {
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                    errBody = sb.toString();
                } catch (Exception ignored) {
                }
                Log.w(TAG, "Screen video upload HTTP " + respCode + ": " + errBody);
            }
            conn.disconnect();
            String prefix = "camera".equals(videoSource) ? "Uploaded Camera MP4 (" : "Uploaded Screen MP4 (";
            lastScreenRecordStatus = prefix + Math.max(1, videoBytes.length / 1024) + " KB, HTTP " + respCode + ")";
            Log.i(TAG, lastScreenRecordStatus);
        } catch (Exception ex) {
            lastScreenRecordStatus = "Upload failed: " + ex.getMessage();
            Log.e(TAG, lastScreenRecordStatus);
        }
    }

    private void writeFormField(OutputStream os, String boundary, String name, String value) throws Exception {
        String part = "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"" + name + "\"\r\n\r\n"
                + (value != null ? value : "") + "\r\n";
        os.write(part.getBytes(StandardCharsets.UTF_8));
    }
}
