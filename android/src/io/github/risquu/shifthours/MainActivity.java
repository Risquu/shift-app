package io.github.risquu.shifthours;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.IntentFilter;
import android.os.Environment;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * A thin shell round the web app in assets/www. The page is served from a
 * fixed https origin so its storage (everything the user enters) survives app
 * updates. The page reaches the phone through window.ShiftBridge: fetching the
 * calendar feed (which a web page may not, because of CORS), saving backups
 * and exported timesheets, printing, opening links, and matching the system
 * bars to its theme.
 */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/index.html";
    private static final int PICK_FILE = 1;
    private static final int SAVE_FILE = 2;

    private FrameLayout root;
    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private byte[] pendingSave;
    private String pendingSaveId; // the page's id for this save, or null if it wants no answer
    private WebView printView; // kept until Android has the page to print
    private int bottomInsetPx;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        root = new FrameLayout(this);
        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        drawBehindSystemBars();

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true); // for files the user picks to import
        s.setMediaPlaybackRequiresUserGesture(true);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String path = u.getPath();
                if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
                if (path.contains("..")) return notFound();
                try {
                    InputStream in = getAssets().open("www" + path);
                    return new WebResourceResponse(mimeType(path), "utf-8", in);
                } catch (IOException e) {
                    return notFound();
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (HOST.equals(u.getHost())) return false;
                openExternal(u.toString());
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pushInsets();
            }

            /** The page's process was killed (low memory): start again rather than crash. Data is in storage. */
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view == web) {
                    root.removeView(web);
                    web.destroy();
                    web = null;
                    recreate();
                }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                try {
                    startActivityForResult(i, PICK_FILE);
                    return true;
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
            }
        });

        web.addJavascriptInterface(new Bridge(), "ShiftBridge");

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }

        if (saved != null) web.restoreState(saved);
        if (web.getUrl() == null) web.loadUrl(START);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (web != null) web.saveState(out);
    }

    /** Android 12 and older. */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        handleBack();
    }

    /** Let the page close a sheet or go back to the calendar first. */
    private void handleBack() {
        if (web == null) { finish(); return; }
        web.evaluateJavascript("(window.SA && SA.ui && SA.ui.back()) ? 1 : 0", value -> {
            if (!"1".equals(value)) finish();
        });
    }

    @Override
    protected void onDestroy() {
        if (downloadDone != null) {
            try { unregisterReceiver(downloadDone); } catch (IllegalArgumentException ignored) { /* not registered */ }
        }
        if (web != null) web.destroy();
        super.onDestroy();
    }

    /* ---- Edges of the screen --------------------------------------------- */

    @SuppressWarnings("deprecation")
    private void drawBehindSystemBars() {
        Window w = getWindow();
        if (Build.VERSION.SDK_INT >= 30) {
            w.setDecorFitsSystemWindows(false);
        } else {
            w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
        if (Build.VERSION.SDK_INT < 35) {
            w.setStatusBarColor(Color.TRANSPARENT);
            w.setNavigationBarColor(Color.TRANSPARENT);
        }
        // The top, sides and keyboard are padded here; the bottom bar's height
        // goes to the page as --sab so its tab bar can sit behind it.
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int l, t, r, b, ime = 0;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                l = bars.left; t = bars.top; r = bars.right; b = bars.bottom;
                ime = insets.getInsets(WindowInsets.Type.ime()).bottom;
            } else {
                l = insets.getSystemWindowInsetLeft(); t = insets.getSystemWindowInsetTop();
                r = insets.getSystemWindowInsetRight(); b = insets.getSystemWindowInsetBottom();
                float dp = getResources().getDisplayMetrics().density;
                if (b > 200 * dp) { ime = b; b = 0; } // the keyboard is open
            }
            boolean keyboard = ime > b;
            v.setPadding(l, t, r, keyboard ? ime : 0);
            bottomInsetPx = keyboard ? 0 : b;
            pushInsets();
            return insets;
        });
    }

    private void pushInsets() {
        if (web == null) return;
        float dp = getResources().getDisplayMetrics().density;
        web.evaluateJavascript("document.documentElement.style.setProperty('--sab','" + Math.round(bottomInsetPx / dp) + "px')", null);
    }

    @SuppressWarnings("deprecation")
    private void applyBars(int colour, boolean dark) {
        root.setBackgroundColor(colour);
        Window w = getWindow();
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = w.getInsetsController();
            int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if (c != null) c.setSystemBarsAppearance(dark ? 0 : mask, mask);
        } else {
            View d = w.getDecorView();
            int f = d.getSystemUiVisibility();
            int light = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            d.setSystemUiVisibility(dark ? (f & ~light) : (f | light));
        }
    }

    /* ---- Files ------------------------------------------------------------ */

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request == PICK_FILE) {
            Uri[] picked = (result == RESULT_OK && data != null && data.getData() != null) ? new Uri[]{data.getData()} : null;
            if (fileCallback != null) fileCallback.onReceiveValue(picked);
            fileCallback = null;
        } else if (request == SAVE_FILE) {
            boolean chosen = result == RESULT_OK && data != null && data.getData() != null;
            if (!chosen) {
                answer(pendingSaveId, true, "cancelled");
            } else if (pendingSave == null) {
                // The app was restarted while the dialogue was open, so what to save is gone.
                toast("Nothing was saved and the file is empty. Please save it again.");
            } else {
                String failed = null;
                try (OutputStream out = getContentResolver().openOutputStream(data.getData(), "wt")) {
                    if (out == null) throw new IOException("no stream");
                    out.write(pendingSave);
                } catch (Exception e) {
                    failed = String.valueOf(e.getMessage());
                }
                toast(failed == null ? "Saved" : "Could not save the file: " + failed);
                answer(pendingSaveId, failed == null, failed == null ? "saved" : failed);
            }
            pendingSave = null;
            pendingSaveId = null;
        } else {
            super.onActivityResult(request, result, data);
        }
    }

    /* ---- Updates ------------------------------------------------------------ */

    private long updateDownload = -1;
    private BroadcastReceiver downloadDone;

    private void startUpdateDownload(String url, String version) {
        if (!url.startsWith("https://") || !url.endsWith(".apk")) { openExternal(url); return; }
        try {
            DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            String name = "shift-hours-" + version.replaceAll("[^0-9.]", "") + ".apk";
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url))
                .setTitle("Shift Hours " + version)
                .setDescription("Update")
                .setMimeType("application/vnd.android.package-archive")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name);
            if (downloadDone == null) {
                downloadDone = new BroadcastReceiver() {
                    @Override
                    public void onReceive(Context c, Intent i) {
                        long id = i.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
                        if (id == updateDownload) installDownloaded(id);
                    }
                };
                IntentFilter f = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
                if (Build.VERSION.SDK_INT >= 33) registerReceiver(downloadDone, f, Context.RECEIVER_EXPORTED);
                else registerReceiver(downloadDone, f);
            }
            updateDownload = dm.enqueue(req);
        } catch (Exception e) {
            openExternal(url); // let the browser download it instead
        }
    }

    private void installDownloaded(long id) {
        DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
        Uri apk = dm.getUriForDownloadedFile(id);
        if (apk == null) { toast("The update didn't download. Try again, or download it from GitHub."); return; }
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(apk, "application/vnd.android.package-archive");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            toast("Open the downloaded update from your notifications to install it.");
        }
    }

    /* ---- Helpers ------------------------------------------------------------ */

    private void openExternal(String url) {
        if (!(url.startsWith("https://") || url.startsWith("http://"))) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (ActivityNotFoundException e) {
            toast("No app can open that link.");
        }
    }

    /** Open Android's share sheet (Gmail, WhatsApp and so on). Separate email and
     *  WhatsApp buttons were tried in 0.4.1 and dropped: the email one didn't reach Gmail. */
    private void sendTo(Intent i, String target, String title) {
        try {
            startActivity(Intent.createChooser(i, title));
        } catch (ActivityNotFoundException e) {
            toast("No app on this phone can take this.");
        }
    }

    /** Answer a call the page made with an id, through SA.platform._done. On the UI thread. */
    private void answer(String id, boolean ok, String text) {
        if (id == null || web == null) return;
        web.evaluateJavascript("SA.platform._done(" + JSONObject.quote(id) + "," + ok + "," + JSONObject.quote(text) + ")", null);
    }

    private void toast(String msg) {
        Toast.makeText(this, msg, Toast.LENGTH_LONG).show();
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, null);
    }

    private static String mimeType(String path) {
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".js")) return "text/javascript";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".svg")) return "image/svg+xml";
        if (path.endsWith(".json")) return "application/json";
        if (path.endsWith(".png")) return "image/png";
        return "application/octet-stream";
    }

    /** What the page can call, as window.ShiftBridge. */
    private class Bridge {
        @JavascriptInterface
        public void fetchText(final String url, final String id) {
            new Thread(() -> {
                boolean ok = false;
                String text;
                HttpURLConnection c = null;
                try {
                    if (!url.startsWith("https://")) throw new IOException("Only https links can be fetched.");
                    c = (HttpURLConnection) new URL(url).openConnection();
                    c.setConnectTimeout(15000);
                    c.setReadTimeout(30000);
                    c.setRequestProperty("User-Agent", "ShiftHours/" + appVersion());
                    int code = c.getResponseCode();
                    if (code != 200) throw new IOException("The server answered " + code + ".");
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    try (InputStream in = c.getInputStream()) {
                        byte[] buf = new byte[8192];
                        int n, total = 0;
                        while ((n = in.read(buf)) > 0) {
                            total += n;
                            if (total > 5_000_000) throw new IOException("The calendar is too large.");
                            out.write(buf, 0, n);
                        }
                    }
                    text = new String(out.toByteArray(), StandardCharsets.UTF_8);
                    ok = true;
                } catch (Exception e) {
                    text = e.getMessage() != null ? e.getMessage() : e.toString();
                } finally {
                    if (c != null) c.disconnect();
                }
                final boolean fetched = ok;
                final String reply = text;
                runOnUiThread(() -> answer(id, fetched, reply));
            }).start();
        }

        @JavascriptInterface
        public void saveFile(final String name, final String mime, final String text, final String id) {
            save(name, mime, text.getBytes(StandardCharsets.UTF_8), id);
        }

        /** A binary file (an exported .xlsx or .docx), as base64. */
        @JavascriptInterface
        public void saveBytes(final String name, final String mime, final String base64) {
            byte[] bytes;
            try {
                bytes = Base64.decode(base64, Base64.DEFAULT);
            } catch (IllegalArgumentException e) {
                runOnUiThread(() -> toast("Could not make the file."));
                return;
            }
            save(name, mime, bytes, null);
        }

        private void save(final String name, final String mime, final byte[] bytes, final String id) {
            runOnUiThread(() -> {
                pendingSave = bytes;
                pendingSaveId = id;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType(mime);
                i.putExtra(Intent.EXTRA_TITLE, name);
                try {
                    startActivityForResult(i, SAVE_FILE);
                } catch (ActivityNotFoundException e) {
                    pendingSave = null;
                    pendingSaveId = null;
                    toast("No app on this phone can save files.");
                    answer(id, false, "No app on this phone can save files.");
                }
            });
        }

        /** Show Android's print dialogue for a page (it offers "Save as PDF"). */
        @JavascriptInterface
        public void printHtml(final String title, final String html) {
            runOnUiThread(() -> {
                final WebView pv = new WebView(MainActivity.this);
                pv.getSettings().setJavaScriptEnabled(false);
                pv.setWebViewClient(new WebViewClient() {
                    private boolean started;

                    @Override
                    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                        return true; // nothing on the page goes anywhere
                    }

                    @Override
                    public void onPageFinished(WebView view, String url) {
                        if (started) return;
                        started = true;
                        try {
                            PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                            String job = title == null || title.isEmpty() ? "Shift Hours" : title;
                            PrintAttributes attrs = new PrintAttributes.Builder()
                                .setMediaSize(PrintAttributes.MediaSize.ISO_A4.asLandscape()).build();
                            pm.print(job, view.createPrintDocumentAdapter(job), attrs);
                        } catch (Exception e) {
                            toast("Could not open printing: " + e.getMessage());
                        }
                    }
                });
                printView = pv;
                pv.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
            });
        }

        /** Text to any app, through the share sheet. */
        @JavascriptInterface
        public void shareTextTo(final String subject, final String text, final String target) {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType("text/plain");
                i.putExtra(Intent.EXTRA_SUBJECT, subject);
                i.putExtra(Intent.EXTRA_TEXT, text);
                sendTo(i, target, subject);
            });
        }

        /** A file to any app through the share sheet, or opened in an app that reads it ('open'). */
        @JavascriptInterface
        public void shareFile(final String name, final String mime, final String base64, final String target, final String subject) {
            final byte[] bytes;
            try {
                bytes = Base64.decode(base64, Base64.DEFAULT);
            } catch (IllegalArgumentException e) {
                runOnUiThread(() -> toast("Could not make the file."));
                return;
            }
            runOnUiThread(() -> {
                Uri uri;
                try {
                    uri = SharedFiles.put(MainActivity.this, name, bytes);
                } catch (IOException e) {
                    toast("Could not make the file: " + e.getMessage());
                    return;
                }
                if ("open".equals(target)) {
                    Intent v = new Intent(Intent.ACTION_VIEW);
                    v.setDataAndType(uri, mime);
                    v.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    try {
                        startActivity(v);
                    } catch (ActivityNotFoundException e) {
                        toast("No app on this phone opens this kind of file. Save it or send it instead.");
                    }
                    return;
                }
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType(mime);
                i.putExtra(Intent.EXTRA_STREAM, uri);
                i.putExtra(Intent.EXTRA_SUBJECT, subject);
                i.setClipData(ClipData.newRawUri(name, uri));
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                sendTo(i, target, subject);
            });
        }

        @JavascriptInterface
        public void copyText(final String text) {
            runOnUiThread(() -> {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm == null) { toast("Copying is not available."); return; }
                cm.setPrimaryClip(ClipData.newPlainText("Shift Hours", text));
                if (Build.VERSION.SDK_INT < 33) toast("Copied"); // Android 13 and later say so themselves
            });
        }

        @JavascriptInterface
        public void shareText(final String subject, final String text) {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType("text/plain");
                i.putExtra(Intent.EXTRA_SUBJECT, subject);
                i.putExtra(Intent.EXTRA_TEXT, text);
                try {
                    startActivity(Intent.createChooser(i, subject));
                } catch (ActivityNotFoundException e) {
                    toast("No app on this phone can share text.");
                }
            });
        }

        /** Download an update's APK, then open Android's installer on it. Falls back to the browser. */
        @JavascriptInterface
        public void downloadUpdate(final String url, final String version) {
            runOnUiThread(() -> startUpdateDownload(url, version));
        }

        @JavascriptInterface
        public void openUrl(final String url) {
            runOnUiThread(() -> openExternal(url));
        }

        @JavascriptInterface
        public String appVersion() {
            try {
                PackageInfo p = getPackageManager().getPackageInfo(getPackageName(), 0);
                return p.versionName;
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void setBars(final String colour, final boolean dark) {
            runOnUiThread(() -> {
                try {
                    applyBars(Color.parseColor(colour), dark);
                } catch (IllegalArgumentException ignored) {
                    // not a colour
                }
            });
        }
    }
}
