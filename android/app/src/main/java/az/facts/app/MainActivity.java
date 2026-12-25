package az.facts.app;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.os.CancellationSignal;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {
    static final String URL = "https://ademahmedov.github.io/simplepos/app/";
    static final String HOST = "ademahmedov.github.io";
    static final int FAYL_SEC = 7;

    WebView web;
    WebView capWeb;
    ValueCallback<Uri[]> faylCb;
    String elave;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        elave = asset("elave.js");
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setUserAgentString(s.getUserAgentString() + " FACTSApp/1");
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        web.addJavascriptInterface(new Korpu(), "FACTSAndroid");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return xarici(r.getUrl());
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                v.evaluateJavascript(elave, null);
                CookieManager.getInstance().flush();
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (faylCb != null) faylCb.onReceiveValue(null);
                faylCb = cb;
                Intent i = p.createIntent();
                i.addCategory(Intent.CATEGORY_OPENABLE);
                if (p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                String[] tipler = mimeler(p.getAcceptTypes());
                if (tipler.length > 0) {
                    i.setType(tipler.length == 1 ? tipler[0] : "*/*");
                    if (tipler.length > 1) i.putExtra(Intent.EXTRA_MIME_TYPES, tipler);
                } else i.setType("*/*");
                try {
                    startActivityForResult(Intent.createChooser(i, "Fayl seçin"), FAYL_SEC);
                } catch (ActivityNotFoundException e) {
                    faylCb = null;
                    return false;
                }
                return true;
            }
        });

        web.setDownloadListener((url, ua, cd, mime, len) -> {
            if (url.startsWith("blob:") || url.startsWith("data:")) return;
            try {
                DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
                String ad = URLUtil.guessFileName(url, cd, mime);
                r.setMimeType(mime);
                r.addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url));
                r.addRequestHeader("User-Agent", ua);
                r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, ad);
                ((DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(r);
                toast("Yüklənir: " + ad);
            } catch (Exception e) {
                xarici(Uri.parse(url));
            }
        });

        if (b != null) web.restoreState(b);
        else web.loadUrl(URL);
    }

    boolean xarici(Uri u) {
        String sx = u.getScheme() == null ? "" : u.getScheme();
        if ((sx.equals("https") || sx.equals("http")) && HOST.equalsIgnoreCase(u.getHost())) return false;
        if (sx.equals("blob") || sx.equals("data") || sx.equals("about") || sx.equals("javascript")) return false;
        try {
            Intent i = sx.equals("intent") ? Intent.parseUri(u.toString(), Intent.URI_INTENT_SCHEME) : new Intent(Intent.ACTION_VIEW, u);
            i.addCategory(Intent.CATEGORY_BROWSABLE);
            i.setComponent(null);
            i.setSelector(null);
            startActivity(i);
        } catch (Exception e) {
            toast("Bu keçidi açacaq proqram tapılmadı");
        }
        return true;
    }

    static String[] mimeler(String[] accept) {
        java.util.LinkedHashSet<String> m = new java.util.LinkedHashSet<>();
        if (accept != null) for (String a : accept) for (String t : a.split(",")) {
            t = t.trim().toLowerCase();
            if (t.isEmpty()) continue;
            if (t.startsWith(".")) {
                String x = MimeTypeMap.getSingleton().getMimeTypeFromExtension(t.substring(1));
                if (x == null) {
                    if (t.equals(".xlsx")) x = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
                    else if (t.equals(".xls")) x = "application/vnd.ms-excel";
                    else if (t.equals(".csv")) x = "text/csv";
                    else if (t.equals(".docx")) x = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
                    else if (t.equals(".doc")) x = "application/msword";
                    else x = "*/*";
                }
                m.add(x);
                if (t.equals(".csv")) { m.add("text/comma-separated-values"); m.add("application/vnd.ms-excel"); }
                if (t.equals(".xls") || t.equals(".xlsx")) m.add("application/octet-stream");
            } else m.add(t);
        }
        if (m.contains("*/*")) return new String[]{"*/*"};
        return m.toArray(new String[0]);
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == FAYL_SEC && faylCb != null) {
            Uri[] r = null;
            if (res == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    r = new Uri[n];
                    for (int i = 0; i < n; i++) r[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) r = new Uri[]{data.getData()};
            }
            faylCb.onReceiveValue(r);
            faylCb = null;
            return;
        }
        super.onActivityResult(req, res, data);
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.__factsGeri ? window.__factsGeri() : false", v -> {
            if ("true".equals(v)) return;
            if (web.canGoBack()) web.goBack();
            else super.onBackPressed();
        });
    }

    @Override
    protected void onSaveInstanceState(Bundle o) {
        super.onSaveInstanceState(o);
        web.saveState(o);
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    void toast(String t) {
        runOnUiThread(() -> Toast.makeText(this, t, Toast.LENGTH_LONG).show());
    }

    String asset(String ad) {
        try (InputStream in = getAssets().open(ad)) {
            byte[] b = new byte[in.available()];
            int n = 0;
            while (n < b.length) {
                int k = in.read(b, n, b.length - n);
                if (k < 0) break;
                n += k;
            }
            return new String(b, 0, n, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        }
    }

    void cap(WebView v, String ad) {
        PrintManager pm = (PrintManager) getSystemService(PRINT_SERVICE);
        final PrintDocumentAdapter a = v.createPrintDocumentAdapter(ad);
        PrintDocumentAdapter sarma = new PrintDocumentAdapter() {
            @Override
            public void onStart() { a.onStart(); }

            @Override
            public void onLayout(PrintAttributes o, PrintAttributes n, CancellationSignal c, LayoutResultCallback cb, Bundle x) {
                a.onLayout(o, n, c, cb, x);
            }

            @Override
            public void onWrite(PageRange[] p, ParcelFileDescriptor d, CancellationSignal c, WriteResultCallback cb) {
                a.onWrite(p, d, c, cb);
            }

            @Override
            public void onFinish() {
                a.onFinish();
                web.evaluateJavascript("try{window.dispatchEvent(new Event('afterprint'))}catch(e){}", null);
                if (v == capWeb) {
                    capWeb.destroy();
                    capWeb = null;
                }
            }
        };
        String is = ad.replaceAll("[\\\\/:*?\"<>|]", " ").trim();
        pm.print(is.isEmpty() ? "FACTS" : is, sarma,
                new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
    }

    class Korpu {
        @JavascriptInterface
        public void toast(String t) { MainActivity.this.toast(t); }

        @JavascriptInterface
        public void openExternal(String url) {
            runOnUiThread(() -> xarici(Uri.parse(url)));
        }

        @JavascriptInterface
        public void printPage(String ad) {
            runOnUiThread(() -> cap(web, ad));
        }

        @JavascriptInterface
        public void printHtml(String html, String ad, String base) {
            runOnUiThread(() -> {
                if (capWeb != null) capWeb.destroy();
                capWeb = new WebView(MainActivity.this);
                capWeb.getSettings().setJavaScriptEnabled(false);
                final WebView w = capWeb;
                w.setWebViewClient(new WebViewClient() {
                    boolean oldu;

                    @Override
                    public void onPageFinished(WebView v, String u) {
                        if (oldu) return;
                        oldu = true;
                        cap(w, ad);
                    }
                });
                w.loadDataWithBaseURL(base, html, "text/html", "utf-8", null);
            });
        }

        @JavascriptInterface
        public void save(String b64, String ad, String mime) {
            try {
                byte[] d = Base64.decode(b64, Base64.DEFAULT);
                if (mime == null || mime.isEmpty()) mime = "application/octet-stream";
                mime = mime.split(";")[0].trim();
                ad = ad == null ? "" : ad.replaceAll("[\\\\/:*?\"<>|]", " ").trim();
                if (ad.isEmpty()) {
                    String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
                    if ("application/pdf".equals(mime)) ext = "pdf";
                    ad = "FACTS-" + System.currentTimeMillis() + (ext != null ? "." + ext : "");
                }
                if (mime.equals("application/octet-stream")) {
                    String e = MimeTypeMap.getFileExtensionFromUrl(Uri.encode(ad));
                    String m = e == null ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(e.toLowerCase());
                    if (m != null) mime = m;
                }
                Uri uri;
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentResolver cr = getContentResolver();
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.MediaColumns.DISPLAY_NAME, ad);
                    cv.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                    cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (uri == null) throw new Exception("yer yoxdur");
                    try (OutputStream os = cr.openOutputStream(uri)) { os.write(d); }
                } else {
                    File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    if (dir != null) dir.mkdirs();
                    File f = new File(dir, ad);
                    try (FileOutputStream os = new FileOutputStream(f)) { os.write(d); }
                    uri = FileProvider.getUriForFile(MainActivity.this, "az.facts.app.fayllar", f);
                }
                final Uri u = uri;
                final String m = mime, a = ad;
                runOnUiThread(() -> {
                    Toast.makeText(MainActivity.this, "Yükləndi: " + a, Toast.LENGTH_LONG).show();
                    Intent i = new Intent(Intent.ACTION_VIEW);
                    i.setDataAndType(u, m);
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    try {
                        startActivity(i);
                    } catch (ActivityNotFoundException e) {
                        // açacaq proqram yoxdur — fayl Yükləmələr qovluğundadır
                    }
                });
            } catch (Exception e) {
                MainActivity.this.toast("Fayl saxlanmadı: " + e.getMessage());
            }
        }
    }
}
