package __PKG__;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.SharedPreferences;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.database.Cursor;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.MimeTypeMap;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;

import org.json.JSONObject;

public class MainActivity extends Activity {
    static final String HOST = "app.local";
    static final String APP = "__APP__";
    static final int REQ_FILE = 11;
    static final int REQ_SAVE = 12;
    // 자동 업데이트: 이 주소에서 최신 HTML을 받아 앱 안에 보관 (빈 문자열이면 끔). build.sh가 채움
    static final String UPDATE_URL = "__URL__";
    WebView web;
    ValueCallback<Uri[]> fileCb;
    volatile String loadedSha = "";   // 지금 화면에 열린 HTML의 해시 — 받아 둔 최신본과 다르면 "새 버전 있음"
    volatile boolean pageAware = false; // 이번 실행에서 화면의 업데이트 확인을 이미 썼으면 시작 대화창은 띄우지 않음
    final Bridge bridge = new Bridge();
    long lastBack = 0;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN, WindowManager.LayoutParams.FLAG_FULLSCREEN);
        getWindow().getDecorView().setBackgroundColor(0xFF161618);
        if (Build.VERSION.SDK_INT >= 28) {
            // 카메라 구멍(노치) 쪽까지 화면 사용 (LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES = 1)
            try {
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.getClass().getField("layoutInDisplayCutoutMode").setInt(lp, 1);
                getWindow().setAttributes(lp);
            } catch (Throwable ignored) {}
        }
        web = new WebView(this);
        web.setBackgroundColor(0xFF161618);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setHapticFeedbackEnabled(false);
        web.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setUseWideViewPort(false);
        s.setLoadWithOverviewMode(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        web.addJavascriptInterface(bridge, "EmberAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String p = u.getPath();
                if (p == null || p.equals("/") || p.isEmpty()) p = "/index.html";
                try {
                    // 받아 둔 최신본이 있으면 그것, 없으면 앱에 든 원본. 주소는 그대로라 저장된 설정·작업 유지
                    InputStream in;
                    if (p.equals("/index.html")) { byte[] h = latestHtml(); loadedSha = sha(h); in = new ByteArrayInputStream(h); }
                    else in = getAssets().open("www" + p);
                    return new WebResourceResponse(mime(p), p.endsWith(".html") ? "utf-8" : null, in);
                } catch (Exception e) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
                }
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, String url) {
                Uri u = Uri.parse(url);
                if (HOST.equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                // 이미지만 받는 칸이면 이미지 고르기 화면, 프로젝트(.efl/.json)는 모든 파일
                ArrayList<String> mimes = new ArrayList<>();
                boolean onlyMime = true;
                String[] acc = p.getAcceptTypes();
                if (acc != null) for (String a : acc) for (String t : a.split(",")) {
                    t = t.trim(); if (t.isEmpty()) continue;
                    if (t.contains("/") && t.startsWith("image")) mimes.add(t); else onlyMime = false;
                }
                if (onlyMime && !mimes.isEmpty()) i.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0]));
                if (p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try { startActivityForResult(i, REQ_FILE); }
                catch (Exception e) { fileCb = null; cb.onReceiveValue(null); return false; }
                return true;
            }
        });
        setContentView(web);
        hideBars();
        if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, 1);
        if (b != null) web.restoreState(b);
        if (web.getUrl() == null) web.loadUrl("https://" + HOST + "/index.html");
        checkUpdate();
    }

    // ---- 자동 업데이트 ----
    File cacheFile() { return new File(getFilesDir(), "web/index.html"); }

    static String sha(byte[] b) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(b);
            StringBuilder sb = new StringBuilder();
            for (byte x : d) sb.append(String.format("%02x", x));
            return sb.toString();
        } catch (Exception e) { return ""; }
    }

    static byte[] readAll(InputStream in) throws Exception {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] buf = new byte[65536]; int n;
        while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
        in.close();
        return o.toByteArray();
    }

    void checkUpdate() {
        // 앱을 새로 설치(업데이트)했으면 옛 사본은 버리고 앱 원본부터
        try {
            int vc = getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
            SharedPreferences sp = getSharedPreferences("update", MODE_PRIVATE);
            if (sp.getInt("vc", -1) != vc) { cacheFile().delete(); sp.edit().putInt("vc", vc).apply(); }
        } catch (Exception ignored) {}
        if (UPDATE_URL.isEmpty() || UPDATE_URL.startsWith("__")) return;
        new Thread(new Runnable() { public void run() {
            try { if (download() && !pageAware) runOnUiThread(new Runnable() { public void run() { askReload(); } }); }
            catch (Exception ignored) {}
        } }).start();
    }

    // 지금 가장 최신인 HTML(받아 둔 사본, 없으면 앱 원본)
    byte[] latestHtml() throws Exception {
        File f = cacheFile();
        return f.exists() ? readAll(new FileInputStream(f)) : readAll(getAssets().open("www/index.html"));
    }

    // 웹 주소에서 최신 HTML을 받아 보관. 바뀌었으면 true, 실패하면 예외
    synchronized boolean download() throws Exception {
        if (UPDATE_URL.isEmpty() || UPDATE_URL.startsWith("__")) throw new Exception("no update url");
        HttpURLConnection c = (HttpURLConnection) new URL(UPDATE_URL + (UPDATE_URL.contains("?") ? "&" : "?") + "t=" + System.currentTimeMillis()).openConnection();
        c.setConnectTimeout(8000); c.setReadTimeout(20000); c.setUseCaches(false);
        if (c.getResponseCode() != 200) throw new Exception("http " + c.getResponseCode());
        String html = new String(readAll(c.getInputStream()), "UTF-8");
        // 진짜 툴 HTML인지, 끝까지 받았는지 확인
        String tail = html.substring(Math.max(0, html.length() - 200)).trim();
        if (html.length() < 50000 || !html.contains("<title>" + APP) || !html.contains("class=\"menubar\"")
                || !(tail.endsWith("</script>") || tail.endsWith("</html>"))) throw new Exception("invalid file");
        // 원본과 똑같이 안드로이드용 심(shim)을 <title> 앞에 끼움
        String shim = new String(readAll(getAssets().open("shim.html")), "UTF-8");
        int i = html.indexOf("<title>");
        byte[] out = (html.substring(0, i) + shim + html.substring(i)).getBytes("UTF-8");
        if (sha(out).equals(sha(latestHtml()))) return false;
        File f = cacheFile();
        f.getParentFile().mkdirs();
        File tmp = new File(f.getPath() + ".tmp");
        FileOutputStream fo = new FileOutputStream(tmp); fo.write(out); fo.close();
        if (!tmp.renameTo(f)) { f.delete(); tmp.renameTo(f); }
        return true;
    }

    static String versionOf(byte[] b) {
        try {
            String s = new String(b, 0, Math.min(b.length, 4000), "UTF-8");
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("<meta name=\"app-version\" content=\"([^\"]+)\"").matcher(s);
            return m.find() ? m.group(1) : "";
        } catch (Exception e) { return ""; }
    }

    void reloadPage() { web.loadUrl("https://" + HOST + "/index.html"); }

    void askReload() {
        if (isFinishing()) return;
        new AlertDialog.Builder(this)
            .setTitle(APP + " 새 버전을 받았어요")
            .setMessage("지금 적용하면 화면을 다시 불러와요. 저장하지 않은 작업이 있으면 먼저 저장한 뒤 적용하세요.")
            .setPositiveButton("지금 적용", new DialogInterface.OnClickListener() { public void onClick(DialogInterface d, int w) { reloadPage(); } })
            .setNegativeButton("다음에 실행할 때", null)
            .show();
    }

    static String mime(String p) {
        String ext = p.substring(p.lastIndexOf('.') + 1).toLowerCase();
        if (ext.equals("html")) return "text/html";
        if (ext.equals("js")) return "application/javascript";
        if (ext.equals("css")) return "text/css";
        if (ext.equals("efl")) return "application/octet-stream";
        if (ext.equals("psd")) return "image/vnd.adobe.photoshop";
        String m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        return m != null ? m : "application/octet-stream";
    }

    void hideBars() {
        web.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    @Override public void onWindowFocusChanged(boolean f) { super.onWindowFocusChanged(f); if (f) hideBars(); }
    @Override protected void onSaveInstanceState(Bundle o) { super.onSaveInstanceState(o); web.saveState(o); }
    @Override protected void onPause() { super.onPause(); web.onPause(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); hideBars(); }

    @Override
    public void onBackPressed() {
        long now = System.currentTimeMillis();
        if (now - lastBack < 2000) { super.onBackPressed(); return; }
        lastBack = now;
        Toast.makeText(this, "한 번 더 누르면 " + APP + "을(를) 닫아요", Toast.LENGTH_SHORT).show();
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == REQ_SAVE) { // 다른 이름으로 저장: 고른 위치(uri)를 JS로 돌려줌, 취소면 빈 문자열
            Uri u = res == RESULT_OK && data != null ? data.getData() : null;
            if (u != null) keep(u, data.getFlags());
            String js = "window.__emberPicked&&window.__emberPicked(" + JSONObject.quote(u != null ? u.toString() : "") + ")";
            web.evaluateJavascript(js, null);
            return;
        }
        if (req != REQ_FILE || fileCb == null) { super.onActivityResult(req, res, data); return; }
        bridge.lastOpened = "";
        if (res == RESULT_OK && data != null && data.getClipData() == null && data.getData() != null) {
            bridge.lastOpened = data.getData().toString(); // 연 프로젝트 파일: 저장할 때 이 파일에 덮어쓰기
            keep(data.getData(), data.getFlags());
        }
        Uri[] out = null;
        if (res == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                int n = data.getClipData().getItemCount();
                out = new Uri[n];
                for (int k = 0; k < n; k++) out[k] = data.getClipData().getItemAt(k).getUri();
            } else if (data.getData() != null) out = new Uri[]{data.getData()};
        }
        fileCb.onReceiveValue(out);
        fileCb = null;
    }

    // 고른 파일에 앱을 다시 켠 뒤에도 쓸 수 있게 권한 유지 (되면)
    void keep(Uri u, int flags) {
        try { getContentResolver().takePersistableUriPermission(u, flags & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION)); }
        catch (Exception ignored) {}
    }

    // 저장: 다운로드/<앱 이름> 폴더에 바로 저장. JS에서 base64 조각으로 나눠 보냄
    // 프로젝트 덮어쓰기(beginAt): 이미 저장했거나 연 파일(uri)에 다시 씀. 다 받은 뒤 한 번에 써서 중간에 실패해도 원본이 반쯤 지워지지 않게
    class Bridge {
        OutputStream os; Uri pending; File file; String curName;
        Uri target; ByteArrayOutputStream buf;
        String lastUri = "", lastOpened = "";
        long lastToast = 0;

        @JavascriptInterface
        public synchronized String beginAt(String uri) {
            abort();
            try { target = Uri.parse(uri); buf = new ByteArrayOutputStream(); os = buf; return "ok"; }
            catch (Exception e) { abort(); return "fail"; }
        }

        // 다른 이름으로 저장: 시스템 저장 화면(위치·이름 고르기). 결과는 window.__emberPicked(uri)로
        @JavascriptInterface
        public String pickSave(final String name) {
            runOnUiThread(new Runnable() { public void run() {
                try {
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType(mime(name));
                    i.putExtra(Intent.EXTRA_TITLE, name);
                    startActivityForResult(i, REQ_SAVE);
                } catch (Exception e) { web.evaluateJavascript("window.__emberPicked&&window.__emberPicked('')", null); }
            } });
            return "ok";
        }

        @JavascriptInterface public String lastSaved() { return lastUri; }
        @JavascriptInterface public String opened() { return lastOpened; }

        @JavascriptInterface
        public String nameOf(String uri) {
            try {
                Uri u = Uri.parse(uri);
                if ("file".equals(u.getScheme())) return new File(u.getPath()).getName();
                Cursor c = getContentResolver().query(u, new String[]{"_display_name"}, null, null, null);
                if (c != null) { try { if (c.moveToFirst()) return c.getString(0); } finally { c.close(); } }
            } catch (Exception ignored) {}
            return "";
        }

        // 화면의 "업데이트 확인"(앱 재시작 없이): 최신 HTML을 받아 두고 window.__emberUpd({ready, version, error})로 알려 줌
        @JavascriptInterface
        public String checkUpdate() {
            pageAware = true;
            new Thread(new Runnable() { public void run() {
                String err = "";
                try { download(); } catch (Exception e) { err = String.valueOf(e.getMessage()); }
                final JSONObject o = new JSONObject();
                try {
                    byte[] b = latestHtml();
                    o.put("ready", !sha(b).equals(loadedSha)); o.put("version", versionOf(b)); o.put("error", err);
                } catch (Exception e) { try { o.put("ready", false); o.put("error", "fail"); } catch (Exception ignored) {} }
                runOnUiThread(new Runnable() { public void run() { web.evaluateJavascript("window.__emberUpd&&window.__emberUpd(" + o + ")", null); } });
            } }).start();
            return "ok";
        }

        // "지금 업데이트": 받아 둔 최신본으로 화면만 다시 불러옴
        @JavascriptInterface
        public String applyUpdate() {
            runOnUiThread(new Runnable() { public void run() { reloadPage(); } });
            return "ok";
        }

        @JavascriptInterface
        public String version() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; }
            catch (Exception e) { return ""; }
        }

        @JavascriptInterface
        public synchronized String begin(String name) {
            abort();
            curName = name.replaceAll("[\\\\/:*?\"<>|]", "_");
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues v = new ContentValues();
                    v.put("_display_name", curName);
                    v.put("mime_type", mime(curName));
                    v.put("relative_path", Environment.DIRECTORY_DOWNLOADS + "/" + APP + "/");
                    v.put("is_pending", 1);
                    pending = getContentResolver().insert(Uri.parse("content://media/external/downloads"), v);
                    if (pending == null) return "fail";
                    os = getContentResolver().openOutputStream(pending);
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), APP);
                    dir.mkdirs();
                    file = new File(dir, curName);
                    String base = curName, ext = "";
                    int dot = curName.lastIndexOf('.');
                    if (dot > 0) { base = curName.substring(0, dot); ext = curName.substring(dot); }
                    for (int k = 1; file.exists(); k++) file = new File(dir, base + " (" + k + ")" + ext);
                    os = new FileOutputStream(file);
                }
                return os != null ? "ok" : "fail";
            } catch (Exception e) { abort(); return "fail"; }
        }

        @JavascriptInterface
        public synchronized String append(String b64) {
            if (os == null) return "fail";
            try { os.write(Base64.decode(b64, Base64.DEFAULT)); return "ok"; }
            catch (Exception e) { abort(); return "fail"; }
        }

        @JavascriptInterface
        public synchronized String end() {
            if (os == null) return "fail";
            try {
                os.close(); os = null;
                if (target != null) {
                    ParcelFileDescriptor pfd = getContentResolver().openFileDescriptor(target, "rw");
                    FileOutputStream fo = new FileOutputStream(pfd.getFileDescriptor());
                    try { fo.getChannel().truncate(0); fo.write(buf.toByteArray()); fo.flush(); }
                    finally { fo.close(); pfd.close(); }
                    lastUri = target.toString(); target = null; buf = null;
                    return "ok";
                }
                if (pending != null) {
                    lastUri = pending.toString();
                    ContentValues v = new ContentValues();
                    v.put("is_pending", 0);
                    getContentResolver().update(pending, v, null, null);
                    pending = null;
                } else if (file != null) {
                    lastUri = Uri.fromFile(file).toString();
                    MediaScannerConnection.scanFile(MainActivity.this, new String[]{file.getAbsolutePath()}, null, null);
                    file = null;
                }
                long now = System.currentTimeMillis();
                if (now - lastToast > 4000) {
                    runOnUiThread(new Runnable() { public void run() { Toast.makeText(MainActivity.this, "다운로드 › " + APP + " 폴더에 저장했어요", Toast.LENGTH_SHORT).show(); } });
                }
                lastToast = now;
                return "ok";
            } catch (Exception e) { abort(); return "fail"; }
        }

        void abort() {
            try { if (os != null) os.close(); } catch (Exception ignored) {}
            os = null; target = null; buf = null;
            if (pending != null) { try { getContentResolver().delete(pending, null, null); } catch (Exception ignored) {} pending = null; }
            if (file != null) { file.delete(); file = null; }
        }
    }
}
