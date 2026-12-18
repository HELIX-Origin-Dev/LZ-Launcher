package com.helixorigin.lzlauncher;

import android.app.Activity;
import android.app.Dialog;
import android.content.Context;
import android.graphics.Color;
import android.net.Uri;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Interactive HTTPS WebView dialog used for web games, mirror verification,
 * and file host download handoff (capturing triggered download URL + cookies).
 */
@CapacitorPlugin(name = "HelixSafeBrowser")
public class HelixSafeBrowserPlugin extends Plugin {

    public static final String STORE_ORIGIN = "https://lewdzone.com/";

    public static String getWebViewUserAgent(Context context) {
        try {
            return WebSettings.getDefaultUserAgent(context);
        } catch (Exception ex) {
            return "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36";
        }
    }

    public static String getCookieHeader(String targetUrl) {
        String url = (targetUrl != null && !targetUrl.isEmpty()) ? targetUrl : STORE_ORIGIN;
        String raw = CookieManager.getInstance().getCookie(url);
        return raw != null ? raw : "";
    }

    private static boolean isAllowedUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return false;
        Uri uri = Uri.parse(rawUrl);
        return "https".equalsIgnoreCase(uri.getScheme());
    }

    @PluginMethod
    public void getSessionInfo(PluginCall call) {
        String targetUrl = call.getString("url", STORE_ORIGIN);
        JSObject result = new JSObject();
        result.put("userAgent", getWebViewUserAgent(getContext()));
        result.put("cookieHeader", getCookieHeader(targetUrl));
        call.resolve(result);
    }

    @PluginMethod
    public void clearCookies(PluginCall call) {
        CookieManager manager = CookieManager.getInstance();
        manager.removeAllCookies(ignored -> {
            manager.flush();
            call.resolve();
        });
    }

    @PluginMethod
    public void openBrowser(PluginCall call) {
        String requestedUrl = call.getString("url", STORE_ORIGIN);
        final String targetUrl = isAllowedUrl(requestedUrl) ? requestedUrl : STORE_ORIGIN;
        final String modalTitle = call.getString("title", "LZ Launcher");
        final boolean closeOnDownload = Boolean.TRUE.equals(call.getBoolean("closeOnDownload", false));
        final Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("Activity unavailable");
            return;
        }

        final String ua = getWebViewUserAgent(getContext());
        final AtomicBoolean settled = new AtomicBoolean(false);
        final String[] capturedUrl = new String[] { null };
        final String[] capturedFile = new String[] { null };
        final String[] capturedCookies = new String[] { null };

        activity.runOnUiThread(() -> {
            Dialog dialog = new Dialog(activity, android.R.style.Theme_Black_NoTitleBar_Fullscreen);
            Window window = dialog.getWindow();
            if (window != null) {
                window.setLayout(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                );
            }

            LinearLayout root = new LinearLayout(activity);
            root.setOrientation(LinearLayout.VERTICAL);
            root.setBackgroundColor(Color.parseColor("#090B12"));
            root.setFitsSystemWindows(true);

            LinearLayout header = new LinearLayout(activity);
            header.setOrientation(LinearLayout.HORIZONTAL);
            header.setGravity(Gravity.CENTER_VERTICAL);
            header.setBackgroundColor(Color.parseColor("#131627"));
            int padH = dp(activity, 12);
            int padV = dp(activity, 8);
            header.setPadding(padH, padV, padH, padV);

            TextView titleView = new TextView(activity);
            titleView.setText(modalTitle);
            titleView.setTextColor(Color.parseColor("#F1F5F9"));
            titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
            header.addView(
                titleView,
                new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.0f)
            );

            Button closeBtn = new Button(activity);
            closeBtn.setText("Close");
            closeBtn.setAllCaps(false);
            closeBtn.setTextColor(Color.parseColor("#F1F5F9"));
            closeBtn.setBackgroundColor(Color.parseColor("#242942"));
            header.addView(
                closeBtn,
                new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(activity, 40))
            );

            WebView webView = new WebView(activity);
            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setUserAgentString(ua);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);

            CookieManager cookies = CookieManager.getInstance();
            cookies.setAcceptCookie(true);
            cookies.setAcceptThirdPartyCookies(webView, true);

            final Runnable finish = () -> {
                if (!settled.compareAndSet(false, true)) return;
                cookies.flush();
                JSObject payload = new JSObject();
                payload.put("closed", true);
                payload.put("userAgent", ua);
                payload.put("cookieHeader", getCookieHeader(targetUrl));
                if (capturedUrl[0] != null) {
                    payload.put("downloadUrl", capturedUrl[0]);
                    payload.put("fileName", capturedFile[0]);
                    payload.put("downloadCookies", capturedCookies[0] != null ? capturedCookies[0] : "");
                }
                try {
                    webView.stopLoading();
                    webView.destroy();
                } catch (Exception ignored) {
                    // Best-effort cleanup
                }
                if (dialog.isShowing()) {
                    dialog.dismiss();
                }
                call.resolve(payload);
            };

            webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
                if (url != null && url.startsWith("https://")) {
                    cookies.flush();
                    capturedUrl[0] = url;
                    capturedFile[0] = URLUtil.guessFileName(url, contentDisposition, mimeType);
                    capturedCookies[0] = getCookieHeader(url);
                    if (closeOnDownload) {
                        finish.run();
                    }
                }
            });

            webView.setWebViewClient(
                new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                        Uri url = request != null ? request.getUrl() : null;
                        return url == null || !"https".equalsIgnoreCase(url.getScheme());
                    }

                    @Override
                    public void onPageFinished(WebView view, String url) {
                        super.onPageFinished(view, url);
                        cookies.flush();
                    }
                }
            );

            closeBtn.setOnClickListener(v -> finish.run());
            dialog.setOnCancelListener(d -> finish.run());
            dialog.setOnDismissListener(d -> finish.run());

            root.addView(
                header,
                new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                )
            );
            root.addView(
                webView,
                new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    0,
                    1.0f
                )
            );

            dialog.setContentView(root);
            dialog.show();
            webView.loadUrl(targetUrl);
        });
    }

    private static int dp(Context context, int dp) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                dp,
                context.getResources().getDisplayMetrics()
            )
        );
    }
}
