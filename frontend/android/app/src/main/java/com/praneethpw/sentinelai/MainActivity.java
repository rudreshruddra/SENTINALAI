package com.praneethpw.sentinelai;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SentinelBackgroundPlugin.class);
        super.onCreate(savedInstanceState);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebSettings settings = this.bridge.getWebView().getSettings();
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView wv = bridge != null ? bridge.getWebView() : null;
                if (wv == null) {
                    moveTaskToBack(true);
                    return;
                }
                wv.evaluateJavascript(
                        "(function(){return window.__sentinelHandleBack ? window.__sentinelHandleBack() : (window.history.length > 1 ? (window.history.back(), 'HANDLED') : 'EXIT');})()",
                        result -> {
                            String val = result != null ? result.replace("\"", "").trim() : "";
                            if ("EXIT".equals(val)) {
                                moveTaskToBack(true);
                            }
                        }
                );
            }
        });
        SharedPreferences bgPrefs = getSharedPreferences(SentinelGuardService.PREFS, Context.MODE_PRIVATE);
        boolean fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        if (bgPrefs.getBoolean(SentinelGuardService.KEY_ENABLED, false) && (fine || coarse) && !SentinelGuardService.isRunning) {
            try {
                ContextCompat.startForegroundService(this, new Intent(this, SentinelGuardService.class));
            } catch (Exception ignored) {
            }
        }
    }
}
