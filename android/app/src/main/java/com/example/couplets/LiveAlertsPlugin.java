package com.example.couplets;

import android.Manifest;
import android.os.Build;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

@CapacitorPlugin(name = "LiveAlerts", permissions = {
    @Permission(alias = "alerts", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class LiveAlertsPlugin extends Plugin {
    @PluginMethod
    public void registerDevice(PluginCall call) {
        if (FirebaseApp.getApps(getContext()).isEmpty()) {
            call.reject("This APK needs Firebase setup. You can also use the Chrome web app.");
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && call.getBoolean("prompt", false)
                && getPermissionState("alerts") != PermissionState.GRANTED) {
            requestPermissionForAlias("alerts", call, "getToken");
            return;
        }
        getToken(call);
    }

    @PermissionCallback
    private void getToken(PluginCall call) {
        if (!NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) {
            call.reject("Allow notifications in Android settings, then try again.");
            return;
        }
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
            if (!task.isSuccessful()) {
                call.reject("Could not register with Firebase. Check your connection.");
                return;
            }
            JSObject result = new JSObject();
            result.put("token", task.getResult());
            call.resolve(result);
        });
    }

    @PluginMethod
    public void disable(PluginCall call) {
        if (!FirebaseApp.getApps(getContext()).isEmpty()) FirebaseMessaging.getInstance().deleteToken();
        call.resolve();
    }
}
