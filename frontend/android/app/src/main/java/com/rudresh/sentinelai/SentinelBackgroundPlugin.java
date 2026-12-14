package com.rudresh.sentinelai;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionConfig;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(
        name = "SentinelBackground",
        permissions = {
                @Permission(
                        strings = {
                                Manifest.permission.CAMERA,
                                Manifest.permission.ACCESS_FINE_LOCATION,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                        },
                        alias = "guardMedia"
                ),
                @Permission(
                        strings = { Manifest.permission.POST_NOTIFICATIONS },
                        alias = "notifications"
                )
        }
)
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
        int screenRecordSeconds = call.getInt("screenRecordSeconds", prefs.getInt(SentinelGuardService.KEY_SCREEN_RECORD_SECONDS, 30));
        if (screenRecordSeconds != 15 && screenRecordSeconds != 30 && screenRecordSeconds != 60) {
            screenRecordSeconds = 30;
        }
        boolean autoScreenshot = call.getBoolean("autoScreenshot", prefs.getBoolean(SentinelGuardService.KEY_AUTO_SCREENSHOT, true));
        String monitorCamera = call.getString("monitorCamera", prefs.getString(SentinelGuardService.KEY_MONITOR_CAMERA, "front"));
        String apiBase = call.getString("apiBase", prefs.getString(SentinelGuardService.KEY_API_BASE, ""));
        String token = call.getString("token", prefs.getString(SentinelGuardService.KEY_TOKEN, ""));

        prefs.edit()
                .putBoolean(SentinelGuardService.KEY_ENABLED, enabled)
                .putBoolean(SentinelGuardService.KEY_AUTO_BOOT, autoBoot)
                .putBoolean(SentinelGuardService.KEY_AUTO_GPS_INTRUDER, autoGpsIntruder)
                .putBoolean(SentinelGuardService.KEY_LIVE_APP_MONITOR, liveAppMonitor)
                .putBoolean(SentinelGuardService.KEY_SCREEN_RECORD_ENABLED, screenRecordEnabled)
                .putInt(SentinelGuardService.KEY_SCREEN_RECORD_SECONDS, screenRecordSeconds)
                .putBoolean(SentinelGuardService.KEY_AUTO_SCREENSHOT, autoScreenshot)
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
        ret.put("screenRecordSeconds", screenRecordSeconds);
        ret.put("monitorCamera", monitorCamera != null ? monitorCamera : "front");
        ret.put("screenCaptureActive", SentinelGuardService.activeProjection != null || SentinelGuardService.projectionResultData != null);
        ret.put("lastScreenRecordStatus", SentinelGuardService.lastScreenRecordStatus != null ? SentinelGuardService.lastScreenRecordStatus : "");
        ret.put("lastFaceCheckStatus", SentinelGuardService.lastFaceCheckStatus != null ? SentinelGuardService.lastFaceCheckStatus : "");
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
        long appVersionCode = 0L;
        String appVersionName = "";
        try {
            android.content.pm.PackageInfo pInfo = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            appVersionName = pInfo.versionName != null ? pInfo.versionName : "";
            appVersionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? pInfo.getLongVersionCode()
                    : pInfo.versionCode;
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("enabled", prefs.getBoolean(SentinelGuardService.KEY_ENABLED, false));
        ret.put("autoStartOnBoot", prefs.getBoolean(SentinelGuardService.KEY_AUTO_BOOT, true));
        ret.put("autoGpsOnIntruder", prefs.getBoolean(SentinelGuardService.KEY_AUTO_GPS_INTRUDER, true));
        ret.put("liveAppMonitor", prefs.getBoolean(SentinelGuardService.KEY_LIVE_APP_MONITOR, true));
        ret.put("screenRecordEnabled", prefs.getBoolean(SentinelGuardService.KEY_SCREEN_RECORD_ENABLED, false));
        ret.put("screenRecordSeconds", prefs.getInt(SentinelGuardService.KEY_SCREEN_RECORD_SECONDS, 30));
        ret.put("monitorCamera", prefs.getString(SentinelGuardService.KEY_MONITOR_CAMERA, "front"));
        ret.put("screenCaptureActive", SentinelGuardService.activeProjection != null || SentinelGuardService.projectionResultData != null);
        ret.put("lastScreenRecordStatus", SentinelGuardService.lastScreenRecordStatus != null ? SentinelGuardService.lastScreenRecordStatus : "");
        ret.put("lastFaceCheckStatus", SentinelGuardService.lastFaceCheckStatus != null ? SentinelGuardService.lastFaceCheckStatus : "");
        ret.put("hasUsageAccess", SentinelGuardService.hasUsageStatsPermission(ctx));
        ret.put("usbDebugConnected", isUsbDebugConnected(ctx));
        ret.put("running", SentinelGuardService.isRunning);
        ret.put("ignoringBatteryOptimizations", ignoringBattery);
        ret.put("appVersionCode", appVersionCode);
        ret.put("appVersionName", appVersionName);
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
            Intent captureIntent = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                    ? mpm.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
                    : mpm.createScreenCaptureIntent();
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
    public void requestRuntimePermissions(PluginCall call) {
        if (getPermissionState("guardMedia") != PermissionState.GRANTED) {
            requestPermissionForAlias("guardMedia", call, "guardPermissionsCallback");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "guardPermissionsCallback");
            return;
        }
        resolvePermissionStatus(call);
    }

    @PermissionCallback
    private void guardPermissionsCallback(PluginCall call) {
        if (call == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && getPermissionState("notifications") != PermissionState.GRANTED
                && getPermissionState("guardMedia") == PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "guardPermissionsCallback");
            return;
        }
        resolvePermissionStatus(call);
    }

    private void resolvePermissionStatus(PluginCall call) {
        Context ctx = getContext();
        boolean cam = ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        boolean loc = SentinelGuardService.hasLocationPermission(ctx);
        boolean notif = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        call.resolve(new JSObject().put("camera", cam).put("location", loc).put("notifications", notif));
    }

    @PluginMethod
    public void triggerBackgroundCaptureNow(PluginCall call) {
        Context ctx = getContext();
        boolean cam = ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        if (!cam) {
            call.resolve(new JSObject().put("started", false).put("reason", "Grant Android Camera permission first."));
            return;
        }
        SharedPreferences prefs = ctx.getSharedPreferences(SentinelGuardService.PREFS, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(SentinelGuardService.KEY_ENABLED, true).apply();
        try {
            Intent svc = new Intent(ctx, SentinelGuardService.class);
            svc.setAction(SentinelGuardService.ACTION_TRIGGER_FACE_CHECK);
            ContextCompat.startForegroundService(ctx, svc);
            call.resolve(new JSObject().put("started", true));
        } catch (Exception ex) {
            call.resolve(new JSObject().put("started", false).put("reason", ex.getMessage()));
        }
    }

    @PluginMethod
    public void testScreenRecordingNow(PluginCall call) {
        Context ctx = getContext();
        if (SentinelGuardService.activeProjection == null && SentinelGuardService.projectionResultData == null) {
            call.resolve(new JSObject().put("started", false).put("reason", "Tap Activate Screen Recording Permission above first."));
            return;
        }
        SharedPreferences prefs = ctx.getSharedPreferences(SentinelGuardService.PREFS, Context.MODE_PRIVATE);
        prefs.edit()
                .putBoolean(SentinelGuardService.KEY_ENABLED, true)
                .putBoolean(SentinelGuardService.KEY_SCREEN_RECORD_ENABLED, true)
                .apply();
        try {
            Intent svc = new Intent(ctx, SentinelGuardService.class);
            svc.setAction(SentinelGuardService.ACTION_TEST_SCREEN_RECORD);
            ContextCompat.startForegroundService(ctx, svc);
            call.resolve(new JSObject().put("started", true));
        } catch (Exception ex) {
            call.resolve(new JSObject().put("started", false).put("reason", ex.getMessage()));
        }
    }

    @PluginMethod
    public void shareAppLink(PluginCall call) {
        String title = call.getString("title", "ZolGuard Security App");
        String text = call.getString("text", "Download ZolGuard:");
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

    private static final String BIO_KEY_ALIAS = "sentinelai_biometric_key_v1";
    private static final String KEY_BIO_CIPHER = "sentinel_bio_cipher";
    private static final String KEY_BIO_IV = "sentinel_bio_iv";

    private SecretKey getOrCreateBiometricKey(boolean forceRecreate) throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (forceRecreate && ks.containsAlias(BIO_KEY_ALIAS)) {
            ks.deleteEntry(BIO_KEY_ALIAS);
        }
        if (ks.containsAlias(BIO_KEY_ALIAS)) {
            return (SecretKey) ks.getKey(BIO_KEY_ALIAS, null);
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec.Builder builder = new KeyGenParameterSpec.Builder(
                BIO_KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setUserAuthenticationRequired(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            builder.setInvalidatedByBiometricEnrollment(true);
        }
        kg.init(builder.build());
        return kg.generateKey();
    }

    private void wipeLocalBiometricSecret(Context ctx) {
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            if (ks.containsAlias(BIO_KEY_ALIAS)) {
                ks.deleteEntry(BIO_KEY_ALIAS);
            }
        } catch (Exception ignored) {
        }
        ctx.getSharedPreferences(SentinelGuardService.PREFS, Context.MODE_PRIVATE)
                .edit()
                .remove(KEY_BIO_CIPHER)
                .remove(KEY_BIO_IV)
                .apply();
    }

    @PluginMethod
    public void checkBiometricSupport(PluginCall call) {
        Context ctx = getContext();
        int auth = BiometricManager.from(ctx).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG);
        boolean available = (auth == BiometricManager.BIOMETRIC_SUCCESS);
        SharedPreferences prefs = ctx.getSharedPreferences(SentinelGuardService.PREFS, Context.MODE_PRIVATE);
        String cipherB64 = prefs.getString(KEY_BIO_CIPHER, "");
        String ivB64 = prefs.getString(KEY_BIO_IV, "");
        boolean hasStoredBlob = !cipherB64.isEmpty() && !ivB64.isEmpty();
        boolean keystoreValid = false;
        boolean invalidated = false;

        if (available && hasStoredBlob) {
            try {
                KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
                ks.load(null);
                if (ks.containsAlias(BIO_KEY_ALIAS)) {
                    SecretKey key = (SecretKey) ks.getKey(BIO_KEY_ALIAS, null);
                    if (key != null) {
                        byte[] iv = Base64.decode(ivB64, Base64.NO_WRAP);
                        Cipher testCipher = Cipher.getInstance("AES/GCM/NoPadding");
                        testCipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
                        keystoreValid = true;
                    }
                }
            } catch (KeyPermanentlyInvalidatedException kpie) {
                invalidated = true;
                wipeLocalBiometricSecret(ctx);
            } catch (Exception ex) {
                // Corrupt IV, missing KeyStore entry, or mismatched key -> clean up stale secret
                wipeLocalBiometricSecret(ctx);
            }
        } else if (hasStoredBlob && !available) {
            // Leave secret untouched when biometric sensor is temporarily busy, but mark unusable right now
            keystoreValid = false;
        }

        JSObject ret = new JSObject();
        ret.put("available", available);
        ret.put("enrolledSecret", keystoreValid);
        ret.put("invalidated", invalidated);
        ret.put("code", auth);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearBiometricSecret(PluginCall call) {
        wipeLocalBiometricSecret(getContext());
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void enrollBiometricSecret(PluginCall call) {
        String token = call.getString("biometricToken", "");
        String title = call.getString("title", "Enable Fingerprint Protection");
        String subtitle = call.getString("subtitle", "Touch your fingerprint sensor to bind ZolGuard to this phone");
        if (token == null || token.isEmpty()) {
            call.resolve(new JSObject().put("enrolled", false).put("error", "Missing biometric token"));
            return;
        }
        Activity act = getActivity();
        if (!(act instanceof FragmentActivity)) {
            call.resolve(new JSObject().put("enrolled", false).put("error", "Activity unavailable"));
            return;
        }
        Context ctx = getContext();
        try {
            SecretKey key = getOrCreateBiometricKey(true);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            BiometricPrompt.CryptoObject crypto = new BiometricPrompt.CryptoObject(cipher);
            act.runOnUiThread(() -> {
                BiometricPrompt prompt = new BiometricPrompt(
                        (FragmentActivity) act,
                        ContextCompat.getMainExecutor(ctx),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override
                            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                                try {
                                    Cipher authed = result.getCryptoObject() != null ? result.getCryptoObject().getCipher() : cipher;
                                    byte[] encrypted = authed.doFinal(token.getBytes(StandardCharsets.UTF_8));
                                    byte[] iv = authed.getIV();
                                    ctx.getSharedPreferences(SentinelGuardService.PREFS, Context.MODE_PRIVATE)
                                            .edit()
                                            .putString(KEY_BIO_CIPHER, Base64.encodeToString(encrypted, Base64.NO_WRAP))
                                            .putString(KEY_BIO_IV, Base64.encodeToString(iv, Base64.NO_WRAP))
                                            .apply();
                                    call.resolve(new JSObject().put("enrolled", true));
                                } catch (Exception ex) {
                                    call.resolve(new JSObject().put("enrolled", false).put("error", "KeyStore seal failed: " + ex.getMessage()));
                                }
                            }

                            @Override
                            public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                                call.resolve(new JSObject().put("enrolled", false).put("error", errString.toString()));
                            }
                        }
                );
                BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title)
                        .setSubtitle(subtitle)
                        .setNegativeButtonText("Cancel")
                        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                        .build();
                prompt.authenticate(info, crypto);
            });
        } catch (Exception ex) {
            call.resolve(new JSObject().put("enrolled", false).put("error", ex.getMessage()));
        }
    }

    @PluginMethod
    public void authenticateBiometric(PluginCall call) {
        String title = call.getString("title", "ZolGuard Fingerprint Verification");
        String subtitle = call.getString("subtitle", "Touch your fingerprint sensor to verify Owner identity");
        Activity act = getActivity();
        Context ctx = getContext();
        if (!(act instanceof FragmentActivity)) {
            call.resolve(new JSObject().put("verified", false).put("error", "Activity unavailable"));
            return;
        }
        SharedPreferences prefs = ctx.getSharedPreferences(SentinelGuardService.PREFS, Context.MODE_PRIVATE);
        String cipherB64 = prefs.getString(KEY_BIO_CIPHER, "");
        String ivB64 = prefs.getString(KEY_BIO_IV, "");
        if (cipherB64.isEmpty() || ivB64.isEmpty()) {
            call.resolve(new JSObject().put("verified", false).put("error", "No fingerprint key stored on this phone yet."));
            return;
        }
        try {
            SecretKey key = getOrCreateBiometricKey(false);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            byte[] iv = Base64.decode(ivB64, Base64.NO_WRAP);
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
            BiometricPrompt.CryptoObject crypto = new BiometricPrompt.CryptoObject(cipher);
            act.runOnUiThread(() -> {
                BiometricPrompt prompt = new BiometricPrompt(
                        (FragmentActivity) act,
                        ContextCompat.getMainExecutor(ctx),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override
                            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                                try {
                                    Cipher authed = result.getCryptoObject() != null ? result.getCryptoObject().getCipher() : cipher;
                                    byte[] raw = authed.doFinal(Base64.decode(cipherB64, Base64.NO_WRAP));
                                    String decrypted = new String(raw, StandardCharsets.UTF_8);
                                    call.resolve(new JSObject().put("verified", true).put("biometricToken", decrypted));
                                } catch (Exception ex) {
                                    call.resolve(new JSObject().put("verified", false).put("error", "Decrypt failed: " + ex.getMessage()));
                                }
                            }

                            @Override
                            public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                                boolean fallback = (errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON);
                                boolean cancelled = (errorCode == BiometricPrompt.ERROR_USER_CANCELED || errorCode == BiometricPrompt.ERROR_CANCELED);
                                JSObject res = new JSObject()
                                        .put("verified", false)
                                        .put("fallback", fallback)
                                        .put("cancelled", cancelled)
                                        .put("error", fallback ? "Use PIN / Password selected." : errString.toString());
                                call.resolve(res);
                            }
                        }
                );
                BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title)
                        .setSubtitle(subtitle)
                        .setNegativeButtonText("Use PIN / Password")
                        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                        .build();
                prompt.authenticate(info, crypto);
            });
        } catch (KeyPermanentlyInvalidatedException kpie) {
            wipeLocalBiometricSecret(ctx);
            call.resolve(new JSObject()
                    .put("verified", false)
                    .put("invalidated", true)
                    .put("error", "Device fingerprints changed in Android Settings. Fingerprint lock was reset for security — sign in with Password/Google to re-link."));
        } catch (Exception ex) {
            call.resolve(new JSObject().put("verified", false).put("error", ex.getMessage()));
        }
    }
}
