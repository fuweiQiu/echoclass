package com.echoclass.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.util.ArrayList;

public final class MainActivity extends Activity {
    private static final String HOST = "echoclass-study-1217.qiu1013.chatgpt.site";
    private static final String HOME = "https://" + HOST + "/";
    private static final int FILE_REQUEST = 1;

    private FrameLayout root;
    private WebView web;
    private LinearLayout errorPanel;
    private String failedUrl = HOME;
    private View fullscreenView;
    private WebChromeClient.CustomViewCallback fullscreenCallback;
    private ValueCallback<Uri[]> fileCallback;

    @Override
    public void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(38, 60, 55));
        root.setOnApplyWindowInsetsListener((view, windowInsets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets insets = windowInsets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(insets.left, insets.top, insets.right, insets.bottom);
                return WindowInsets.CONSUMED;
            }
            return windowInsets;
        });

        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUserAgentString(settings.getUserAgentString() + " EchoClassAndroid/1.0");
        web.setWebViewClient(new ClassroomNavigation());
        web.setWebChromeClient(new ClassroomChrome());
        web.setDownloadListener((url, agent, disposition, mime, length) -> openExternal(Uri.parse(url)));
        root.addView(web, fullSize());

        errorPanel = createErrorPanel();
        root.addView(errorPanel, fullSize());
        setContentView(root);
        if (savedState == null || web.restoreState(savedState) == null) web.loadUrl(HOME);
    }

    private FrameLayout.LayoutParams fullSize() {
        return new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT);
    }

    private LinearLayout createErrorPanel() {
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        panel.setBackgroundColor(Color.rgb(247, 249, 246));
        int padding = Math.round(28 * getResources().getDisplayMetrics().density);
        panel.setPadding(padding, padding, padding, padding);
        panel.setVisibility(View.GONE);
        TextView message = new TextView(this);
        message.setText(R.string.connection_error);
        message.setGravity(Gravity.CENTER);
        message.setTextSize(17);
        message.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        panel.addView(message);
        Button retry = new Button(this);
        retry.setText(R.string.retry);
        retry.setOnClickListener(view -> {
            panel.setVisibility(View.GONE);
            web.loadUrl(failedUrl);
        });
        panel.addView(retry);
        return panel;
    }

    private boolean isClassroom(Uri uri) {
        return "https".equalsIgnoreCase(uri.getScheme()) && HOST.equalsIgnoreCase(uri.getHost())
                && (uri.getPort() == -1 || uri.getPort() == 443);
    }

    private void openExternal(Uri uri) {
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null) return;
        Intent intent = new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE);
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException unavailable) {
            Toast.makeText(this, R.string.cannot_open_link, Toast.LENGTH_SHORT).show();
        }
    }

    private void showError(WebResourceRequest request) {
        if (!request.isForMainFrame() || !isClassroom(request.getUrl())) return;
        failedUrl = request.getUrl().toString();
        errorPanel.setVisibility(View.VISIBLE);
    }

    private final class ClassroomNavigation extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame() || isClassroom(request.getUrl())) return false;
            openExternal(request.getUrl());
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            showError(request);
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (response.getStatusCode() >= 500) showError(request);
        }
    }

    private final class ClassroomChrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            try {
                startActivityForResult(params.createIntent(), FILE_REQUEST);
            } catch (ActivityNotFoundException unavailable) {
                fileCallback = null;
                callback.onReceiveValue(null);
                Toast.makeText(MainActivity.this, R.string.cannot_choose_file, Toast.LENGTH_SHORT).show();
            }
            return true;
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            if (fullscreenView != null) {
                callback.onCustomViewHidden();
                return;
            }
            fullscreenView = view;
            fullscreenCallback = callback;
            web.setVisibility(View.GONE);
            root.addView(view, fullSize());
        }

        @Override
        public void onHideCustomView() {
            exitFullscreen();
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != FILE_REQUEST || fileCallback == null) return;
        ArrayList<Uri> files = new ArrayList<>();
        if (result == RESULT_OK && data != null) {
            ClipData selection = data.getClipData();
            if (selection == null) addContentFile(files, data.getData());
            else {
                for (int i = 0; i < selection.getItemCount(); i++) {
                    addContentFile(files, selection.getItemAt(i).getUri());
                }
            }
        }
        fileCallback.onReceiveValue(files.isEmpty() ? null : files.toArray(new Uri[0]));
        fileCallback = null;
    }

    private void addContentFile(ArrayList<Uri> files, Uri uri) {
        if (uri != null && "content".equalsIgnoreCase(uri.getScheme())) files.add(uri);
    }

    private void exitFullscreen() {
        if (fullscreenView == null) return;
        root.removeView(fullscreenView);
        fullscreenView = null;
        WebChromeClient.CustomViewCallback callback = fullscreenCallback;
        fullscreenCallback = null;
        web.setVisibility(View.VISIBLE);
        callback.onCustomViewHidden();
    }

    @Override
    public void onBackPressed() {
        if (fullscreenView != null) exitFullscreen();
        else if (web.canGoBack()) {
            errorPanel.setVisibility(View.GONE);
            web.goBack();
        } else super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        web.saveState(state);
    }

    @Override
    protected void onDestroy() {
        if (fileCallback != null) fileCallback.onReceiveValue(null);
        exitFullscreen();
        root.removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
