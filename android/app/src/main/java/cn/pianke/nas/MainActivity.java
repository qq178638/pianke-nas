package cn.pianke.nas;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final String PREFS = "pianke_connection";
    private static final String KEY_SERVER = "server_base";
    private static final String SERVICE_NAME = "pianke";
    private static final int BACKGROUND = Color.rgb(7, 8, 11);

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService networkExecutor = Executors.newSingleThreadExecutor();

    private SharedPreferences preferences;
    private WebView webView;
    private ScrollView connectPanel;
    private EditText addressInput;
    private Button connectButton;
    private TextView connectError;
    private ProgressBar connectProgress;
    private View loadingCover;
    private View exitOverlay;

    private String activeServer;
    private boolean connecting;
    private boolean pageReady;
    private boolean mainFrameFailed;
    private boolean destroyed;
    private int connectGeneration;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        preferences = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        bindViews();
        configureWebView();
        configureConnectInsets();
        configureActions();
        registerBackHandler();
        showSystemBars();

        String saved = preferences.getString(KEY_SERVER, null);
        if (saved == null || saved.isEmpty()) {
            showConnectScreen(null, null);
        } else {
            addressInput.setText(saved);
            connectTo(saved, true);
        }
    }

    private void bindViews() {
        webView = findViewById(R.id.webView);
        connectPanel = findViewById(R.id.connectPanel);
        addressInput = findViewById(R.id.addressInput);
        connectButton = findViewById(R.id.connectButton);
        connectError = findViewById(R.id.connectError);
        connectProgress = findViewById(R.id.connectProgress);
        loadingCover = findViewById(R.id.loadingCover);
        exitOverlay = findViewById(R.id.exitOverlay);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        // The player UI ships inside the APK; only the NAS API/media are loaded over the LAN.
        settings.setAllowFileAccess(true);
        settings.setAllowFileAccessFromFileURLs(true);
        settings.setAllowUniversalAccessFromFileURLs(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setTextZoom(100);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }

        webView.setBackgroundColor(BACKGROUND);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setVerticalScrollBarEnabled(false);
        webView.setHorizontalScrollBarEnabled(false);
        webView.setWebChromeClient(new WebChromeClient());
        CookieManager.getInstance().setAcceptCookie(true);
        webView.setWebViewClient(new PiankeWebViewClient());
    }

    private void configureActions() {
        connectButton.setOnClickListener(view -> submitAddress());
        addressInput.setOnEditorActionListener((view, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_DONE) {
                submitAddress();
                return true;
            }
            return false;
        });

        findViewById(R.id.continueButton).setOnClickListener(view -> {
            exitOverlay.setVisibility(View.GONE);
            webView.evaluateJavascript("document.querySelector('video') && document.querySelector('video').play()", null);
        });
        findViewById(R.id.exitButton).setOnClickListener(view -> finish());
        findViewById(R.id.changeNasButton).setOnClickListener(view -> {
            exitOverlay.setVisibility(View.GONE);
            preferences.edit().remove(KEY_SERVER).apply();
            activeServer = null;
            pageReady = false;
            webView.stopLoading();
            webView.setVisibility(View.GONE);
            webView.loadUrl("about:blank");
            showConnectScreen(null, null);
        });
    }

    @SuppressWarnings("deprecation")
    private void configureConnectInsets() {
        connectPanel.setClipToPadding(false);
        connectPanel.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                view.setPadding(0, bars.top, 0, bars.bottom);
            } else {
                view.setPadding(0, insets.getSystemWindowInsetTop(), 0, insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
    }

    private void submitAddress() {
        if (connecting) return;
        final String normalized;
        try {
            normalized = ServerAddress.normalize(addressInput.getText().toString());
        } catch (IllegalArgumentException error) {
            showConnectError(error.getMessage());
            addressInput.requestFocus();
            return;
        }
        hideKeyboard();
        addressInput.setText(normalized);
        addressInput.setSelection(addressInput.length());
        connectTo(normalized, false);
    }

    private void connectTo(String normalized, boolean automatic) {
        final int generation = ++connectGeneration;
        setConnecting(true);
        connectError.setVisibility(View.GONE);
        networkExecutor.execute(() -> {
            try {
                verifyPiankeServer(normalized);
                mainHandler.post(() -> {
                    if (destroyed || generation != connectGeneration) return;
                    setConnecting(false);
                    preferences.edit().putString(KEY_SERVER, normalized).apply();
                    activeServer = normalized;
                    openPlayer();
                });
            } catch (Exception error) {
                String message = friendlyConnectionError(error, automatic);
                mainHandler.post(() -> {
                    if (destroyed || generation != connectGeneration) return;
                    setConnecting(false);
                    showConnectError(message);
                });
            }
        });
    }

    private void verifyPiankeServer(String base) throws IOException {
        HttpURLConnection connection = null;
        try {
            URL url = new URL(base + "/api/health");
            connection = (HttpURLConnection) url.openConnection();
            connection.setConnectTimeout(3500);
            connection.setReadTimeout(4500);
            connection.setUseCaches(false);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("User-Agent", "Pianke-Android/1.0");
            int code = connection.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) {
                throw new NotPiankeException(code);
            }
            String body = readLimited(connection.getInputStream(), 16 * 1024);
            String compact = body.replaceAll("\\s+", "").toLowerCase(Locale.ROOT);
            if (!compact.contains("\"service\":\"" + SERVICE_NAME + "\"") || !compact.contains("\"ok\":true")) {
                throw new NotPiankeException(code);
            }
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String readLimited(InputStream input, int limit) throws IOException {
        try (InputStream stream = input; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[2048];
            int total = 0;
            int read;
            while ((read = stream.read(buffer)) != -1) {
                total += read;
                if (total > limit) throw new IOException("服务返回内容过长");
                output.write(buffer, 0, read);
            }
            return output.toString(StandardCharsets.UTF_8.name());
        }
    }

    private static String friendlyConnectionError(Exception error, boolean automatic) {
        Throwable cause = error;
        while (cause != null) {
            if (cause instanceof UnknownHostException) {
                return "找不到这台 NAS。请确认手机和 NAS 在同一个 Wi‑Fi，地址没有填错。";
            }
            if (cause instanceof SocketTimeoutException) {
                return "连接超时了。请确认片刻容器已经启动，且 NAS 地址和端口可从手机访问。";
            }
            if (cause instanceof ConnectException) {
                return "这台 NAS 没有接受连接。检查地址、端口 8686，以及 Docker 容器是否正在运行。";
            }
            cause = cause.getCause();
        }
        if (error instanceof NotPiankeException) {
            return "这个地址能打开，但不是片刻服务。请检查端口是否填成了 8686。";
        }
        String prefix = automatic ? "没能自动连上上次的 NAS。" : "没有连上 NAS。";
        return prefix + "请检查 Wi‑Fi 和地址后再试一次。";
    }

    private void openPlayer() {
        if (activeServer == null) return;
        pageReady = false;
        mainFrameFailed = false;
        connectPanel.setVisibility(View.GONE);
        exitOverlay.setVisibility(View.GONE);
        loadingCover.setVisibility(View.VISIBLE);
        webView.setVisibility(View.VISIBLE);
        hideSystemBars();
        loadBundledPlayer();
    }

    private void retryPlayer() {
        if (activeServer == null) return;
        pageReady = false;
        mainFrameFailed = false;
        connectPanel.setVisibility(View.GONE);
        loadingCover.setVisibility(View.VISIBLE);
        webView.setVisibility(View.VISIBLE);
        hideSystemBars();
        loadBundledPlayer();
    }

    private void showWebFailure() {
        if (activeServer == null) return;
        webView.stopLoading();
        webView.setVisibility(View.GONE);
        webView.loadUrl("about:blank");
        showConnectScreen(activeServer, "连接中断了。请确认 NAS 开着、手机还在同一个局域网，然后再试一次。");
    }

    private void loadBundledPlayer() {
        if (activeServer == null) return;
        String player = "file:///android_asset/www/index.html?client=android&shell=1&server="
                + Uri.encode(activeServer);
        webView.loadUrl(player);
    }

    private void showConnectScreen(String address, String error) {
        pageReady = false;
        loadingCover.setVisibility(View.GONE);
        exitOverlay.setVisibility(View.GONE);
        connectPanel.setVisibility(View.VISIBLE);
        showSystemBars();
        if (address != null) {
            addressInput.setText(address);
            addressInput.setSelection(addressInput.length());
        }
        if (error == null) connectError.setVisibility(View.GONE); else showConnectError(error);
    }

    private void showConnectError(String message) {
        connectError.setText(message);
        connectError.setVisibility(View.VISIBLE);
    }

    private void setConnecting(boolean value) {
        connecting = value;
        connectProgress.setVisibility(value ? View.VISIBLE : View.GONE);
        connectButton.setEnabled(!value);
        connectButton.setAlpha(value ? 0.58f : 1f);
        connectButton.setText(value ? R.string.connecting_action : R.string.connect_action);
        addressInput.setEnabled(!value);
    }

    private void hideKeyboard() {
        InputMethodManager keyboard = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        View focused = getCurrentFocus();
        if (keyboard != null && focused != null) keyboard.hideSoftInputFromWindow(focused.getWindowToken(), 0);
        if (addressInput != null) addressInput.clearFocus();
    }

    private final class PiankeWebViewClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return !isPlayerDocument(request.getUrl().toString()) && !isInsideServer(request.getUrl());
        }

        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
            if (isPlayerDocument(url)) {
                mainFrameFailed = false;
                if (!pageReady) loadingCover.setVisibility(View.VISIBLE);
            }
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (!mainFrameFailed && isPlayerDocument(url)) {
                pageReady = true;
                loadingCover.setVisibility(View.GONE);
                hideSystemBars();
            }
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) {
                mainFrameFailed = true;
                showWebFailure();
            }
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
            if (request.isForMainFrame() && errorResponse.getStatusCode() >= 400) {
                mainFrameFailed = true;
                showWebFailure();
            }
        }
    }

    private boolean isInsideServer(Uri target) {
        if (activeServer == null || target == null) return false;
        Uri base = Uri.parse(activeServer);
        int targetPort = target.getPort();
        int basePort = base.getPort();
        if (targetPort == -1) targetPort = "https".equalsIgnoreCase(target.getScheme()) ? 443 : 80;
        return "http".equalsIgnoreCase(target.getScheme()) || "https".equalsIgnoreCase(target.getScheme())
                ? target.getScheme().equalsIgnoreCase(base.getScheme())
                    && target.getHost() != null
                    && target.getHost().equalsIgnoreCase(base.getHost())
                    && targetPort == basePort
                : false;
    }

    private boolean isPlayerDocument(String url) {
        return url != null && url.startsWith("file:///android_asset/www/");
    }

    private void registerBackHandler() {
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    this::handleBack
            );
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        handleBack();
    }

    private void handleBack() {
        if (exitOverlay.getVisibility() == View.VISIBLE) {
            exitOverlay.setVisibility(View.GONE);
            return;
        }
        if (pageReady || activeServer != null && connectPanel.getVisibility() != View.VISIBLE) {
            webView.evaluateJavascript("(window.__piankeBack && window.__piankeBack()) || false", handled -> {
                if (destroyed || "true".equals(handled)) return;
                webView.evaluateJavascript("document.querySelector('video') && document.querySelector('video').pause()", null);
                exitOverlay.setVisibility(View.VISIBLE);
            });
            return;
        }
        finish();
    }

    private void hideSystemBars() {
        Window window = getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false);
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                controller.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            window.getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            | View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            );
        }
    }

    @SuppressWarnings("deprecation")
    private void showSystemBars() {
        Window window = getWindow();
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        window.setStatusBarColor(BACKGROUND);
        window.setNavigationBarColor(BACKGROUND);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(true);
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) controller.show(WindowInsets.Type.systemBars());
        } else {
            window.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        webView.onResume();
        if (pageReady) hideSystemBars();
    }

    @Override
    protected void onPause() {
        webView.onPause();
        super.onPause();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && pageReady && exitOverlay.getVisibility() != View.VISIBLE) hideSystemBars();
    }

    @Override
    protected void onDestroy() {
        destroyed = true;
        connectGeneration++;
        networkExecutor.shutdownNow();
        mainHandler.removeCallbacksAndMessages(null);
        webView.stopLoading();
        webView.setWebChromeClient(null);
        webView.destroy();
        super.onDestroy();
    }

    private static final class NotPiankeException extends IOException {
        NotPiankeException(int status) {
            super("HTTP " + status);
        }
    }
}
