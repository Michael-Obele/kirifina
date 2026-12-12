package com.michaelobele.kirifina;

import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        applyDebugLocalSync(BuildConfig.DEBUG);
    }

    // Debug gate, kept package-private and static so it is unit-testable.
    static boolean allowsLocalHttpSync(boolean isDebugBuild) {
        return isDebugBuild;
    }

    // Debug only: the Capacitor origin is https://localhost, so the
    // WebView blocks plain-HTTP fetches to a loopback dev server as
    // mixed content, and it refuses the cross-origin session cookie
    // (third-party cookies are off by default in a WebView). Allow both
    // in debug builds only; release keeps the WebView defaults and the
    // client https-except-loopback rule.
    private void applyDebugLocalSync(boolean isDebugBuild) {
        if (!allowsLocalHttpSync(isDebugBuild)) {
            return;
        }
        if (getBridge() == null || getBridge().getWebView() == null) {
            return;
        }
        getBridge().getWebView().getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(getBridge().getWebView(), true);
    }
}
