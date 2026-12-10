package com.praneethpw.sentinelai;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.webkit.WebSettings;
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
        SharedPreferences bgPrefs = getSharedPreferences(SentinelGuardService.PREFS, Context.MODE_PRIVATE);
        if (bgPrefs.getBoolean(SentinelGuardService.KEY_ENABLED, false) && !SentinelGuardService.isRunning) {
            try {
                ContextCompat.startForegroundService(this, new Intent(this, SentinelGuardService.class));
            } catch (Exception ignored) {
            }
        }
    }
}
