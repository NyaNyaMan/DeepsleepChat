package com.deepseek.chat;

import android.annotation.TargetApi;
import android.content.ContentValues;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Iterator;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * 网页可调用的原生能力，注入为 window.AndroidHost。
 *
 * <p>补齐 WebView 相对桌面浏览器的缺失能力，同时为第三方接口绕开 CORS 限制：
 * <ul>
 *   <li>beginSave / appendSave / finishSave / saveRemoteFileAsync：导出文件与远程图片保存</li>
 *   <li>httpRequestAsync / httpMultipartAsync / httpBinaryAsync / httpStreamStart / httpAbort：
 *       全链路原生 HTTP 与流式 SSE 代理，支持主动取消与连接回收</li>
 *   <li>openExternal / setChromeColor / ensureMicPermission / downloadUpdate / installUpdate</li>
 * </ul>
 */
public class HostBridge {

    private static final String TAG = "ChatDemoBridge";
    private static final int MAX_NAME_LENGTH = 120;
    private static final int MAX_RESPONSE_BYTES = 24 * 1024 * 1024;
    private static final int MAX_ERROR_BYTES = 512 * 1024;
    private static final int MAX_REDIRECTS = 5;
    private static final int CONNECT_TIMEOUT_MS = 20_000;
    private static final int READ_TIMEOUT_MS = 180_000;

    private final MainActivity activity;
    private final WebView webView;
    private final UpdateManager updateManager;
    private final SecureRandom secureRandom = new SecureRandom();
    private final Object saveLock = new Object();

    /** 有界线程池：避免并发请求无限开线程 */
    private final ExecutorService httpExecutor;
    /** 独立 I/O 线程：MediaStore 落盘与远程图片保存不阻塞 JavaBridge 线程 */
    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();

    /** 在途请求与取消集合，支持前端 AbortSignal 与销毁时立刻断开连接 */
    private final ConcurrentHashMap<String, HttpURLConnection> activeRequests = new ConcurrentHashMap<>();
    private final Set<String> cancelledRequests = ConcurrentHashMap.newKeySet();

    private volatile boolean destroyed;

    private File targetFile;
    private OutputStream targetStream;
    private String targetName;
    private String targetMime;

    HostBridge(MainActivity activity, WebView webView, UpdateManager updateManager) {
        this.activity = activity;
        this.webView = webView;
        this.updateManager = updateManager;
        ThreadPoolExecutor pool = new ThreadPoolExecutor(
                2, 8, 60L, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
        pool.allowCoreThreadTimeOut(true);
        this.httpExecutor = pool;
    }

    @JavascriptInterface
    public boolean beginSave(String name, String mime) {
        synchronized (saveLock) {
            abortPendingSave();
            try {
                File dir = new File(activity.getCacheDir(), "export");
                if (!dir.exists() && !dir.mkdirs()) {
                    return false;
                }
                targetName = sanitizeName(name);
                targetMime = (mime == null || mime.isEmpty())
                        ? "application/octet-stream" : mime;
                targetFile = new File(dir, "save-" + System.nanoTime() + "-" + targetName);
                targetStream = new BufferedOutputStream(new FileOutputStream(targetFile));
                return true;
            } catch (IOException e) {
                Log.e(TAG, "beginSave failed", e);
                abortPendingSave();
                return false;
            }
        }
    }

    @JavascriptInterface
    public boolean appendSave(String base64Chunk) {
        synchronized (saveLock) {
            if (targetStream == null || base64Chunk == null) {
                return false;
            }
            try {
                targetStream.write(Base64.decode(base64Chunk, Base64.DEFAULT));
                return true;
            } catch (Exception e) {
                Log.e(TAG, "appendSave failed", e);
                abortPendingSave();
                return false;
            }
        }
    }

    @JavascriptInterface
    public String finishSave() {
        final String name;
        final String mime;
        final File file;
        synchronized (saveLock) {
            if (targetStream == null || targetFile == null) {
                return null;
            }
            name = targetName != null ? targetName : "download";
            mime = targetMime != null ? targetMime : "application/octet-stream";
            file = targetFile;
            try {
                targetStream.flush();
                targetStream.close();
            } catch (IOException e) {
                Log.e(TAG, "flush failed", e);
                abortPendingSave();
                return null;
            }
            targetStream = null;
            targetName = null;
            targetMime = null;
            targetFile = null;
        }

        // 把耗时的 MediaStore 拷贝移到后台线程，立即返回待保存路径避免卡住 JavaBridge
        ioExecutor.execute(() -> {
            String location = publishAndCleanup(name, mime, file);
            if (location != null) {
                toast(activity.getString(R.string.saved_to, location));
            } else {
                toast(activity.getString(R.string.save_failed));
            }
        });
        return Environment.DIRECTORY_DOWNLOADS + "/" + name;
    }

    @JavascriptInterface
    public void cancelSave() {
        synchronized (saveLock) {
            abortPendingSave();
        }
    }

    /**
     * 直接由原生下载远程文件（如第三方 CDN 生图地址）并写入系统「下载」目录，
     * 既绕开 WebView CORS，也避免把大图经 base64 来回倒腾撑爆内存。
     */
    @JavascriptInterface
    public void saveRemoteFileAsync(String id, String url, String name, String headersJson) {
        final String requestId = (id == null || id.isEmpty()) ? "save-" + System.nanoTime() : id;
        httpExecutor.execute(() -> {
            String savedPath = null;
            String errorMsg = null;
            File temp = null;
            HttpURLConnection connection = null;
            try {
                connection = openWithRedirects(requestId, "GET", url, headersJson, null, null);
                int status = connection.getResponseCode();
                if (status < 200 || status >= 300) {
                    errorMsg = "HTTP " + status;
                } else {
                    String mime = stripCharset(connection.getContentType());
                    if (mime.isEmpty()) {
                        mime = "application/octet-stream";
                    }
                    File dir = new File(activity.getCacheDir(), "export");
                    if (!dir.exists() && !dir.mkdirs()) {
                        throw new IOException("cannot create cache dir");
                    }
                    String safeName = sanitizeName(name);
                    temp = new File(dir, "remote-" + System.nanoTime() + "-" + safeName);
                    try (InputStream in = connection.getInputStream();
                         OutputStream out = new BufferedOutputStream(new FileOutputStream(temp))) {
                        copyBounded(in, out, MAX_RESPONSE_BYTES);
                    }
                    savedPath = publishAndCleanup(safeName, mime, temp);
                    temp = null;
                    if (savedPath == null) {
                        errorMsg = "save failed";
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "saveRemoteFileAsync failed: " + redactUrl(url), e);
                errorMsg = e.getClass().getSimpleName() + ": " + e.getMessage();
            } finally {
                cleanupConnection(requestId, connection);
                if (temp != null && temp.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    temp.delete();
                }
            }
            if (savedPath != null) {
                toast(activity.getString(R.string.saved_to, savedPath));
            } else {
                toast(activity.getString(R.string.save_failed));
            }
            JSONObject payload = new JSONObject();
            try {
                payload.put("status", savedPath != null ? 200 : 0);
                if (savedPath != null) {
                    payload.put("body", savedPath);
                } else {
                    payload.put("error", errorMsg != null ? errorMsg : "save failed");
                }
            } catch (Exception ignored) {
                // ignore
            }
            emitHttpResult(requestId, payload.toString());
        });
    }

    @JavascriptInterface
    public void openExternal(String url) {
        if (url == null || url.isEmpty()) {
            return;
        }
        final Uri uri = Uri.parse(url);
        activity.runOnUiThread(() -> activity.openExternal(uri));
    }

    /**
     * 网页在调用 getUserMedia 之前先调用本方法申请系统麦克风权限，
     * 结果异步回传给 window.__hostMicResult(granted)。
     */
    @JavascriptInterface
    public void ensureMicPermission() {
        activity.runOnUiThread(activity::requestMicForWeb);
    }

    @JavascriptInterface
    public void setChromeColor(String color, boolean dark) {
        final int parsed;
        try {
            parsed = Color.parseColor(color);
        } catch (IllegalArgumentException e) {
            return;
        }
        activity.runOnUiThread(() -> activity.applyBarColors(parsed, dark));
    }

    @JavascriptInterface
    public void toast(String message) {
        if (message == null || message.isEmpty() || destroyed) {
            return;
        }
        activity.runOnUiThread(
                () -> Toast.makeText(activity, message, Toast.LENGTH_SHORT).show());
    }

    @JavascriptInterface
    public String platform() {
        return "android";
    }

    @JavascriptInterface
    public int versionCode() {
        return BuildConfig.VERSION_CODE;
    }

    @JavascriptInterface
    public String versionName() {
        return BuildConfig.VERSION_NAME;
    }

    /** 下载更新包；进度与结果通过 window.__hostUpdate 回传 */
    @JavascriptInterface
    public void downloadUpdate(String url) {
        activity.runOnUiThread(() -> updateManager.download(url));
    }

    /** 调起系统安装器：installing / permission / missing / invalid:原因 / noinstaller */
    @JavascriptInterface
    public String installUpdate() {
        return updateManager.install();
    }

    @JavascriptInterface
    public String updateState() {
        return updateManager.state();
    }

    /** 取消正在进行的原生 HTTP / 二进制 / SSE 流式请求 */
    @JavascriptInterface
    public void httpAbort(String id) {
        if (id == null || id.isEmpty()) {
            return;
        }
        cancelledRequests.add(id);
        HttpURLConnection conn = activeRequests.remove(id);
        if (conn != null) {
            ioExecutor.execute(() -> {
                try {
                    conn.disconnect();
                } catch (Exception ignored) {
                    // ignore
                }
            });
        }
    }

    /** 代网页发一次文本 HTTP 请求，结果通过 window.__hostHttpResult(id, json) 回传 */
    @JavascriptInterface
    public void httpRequestAsync(String id, String method, String url, String headersJson, String body) {
        final String requestId = (id == null || id.isEmpty()) ? "req-" + System.nanoTime() : id;
        httpExecutor.execute(() -> {
            String result = executeHttp(requestId, method, url, headersJson, body);
            emitHttpResult(requestId, result);
        });
    }

    /** 代网页获取远程二进制（如第三方 CDN 图片），返回 {"status":200,"contentType":"...","base64":"..."} */
    @JavascriptInterface
    public void httpBinaryAsync(String id, String url, String headersJson) {
        final String requestId = (id == null || id.isEmpty()) ? "bin-" + System.nanoTime() : id;
        httpExecutor.execute(() -> {
            String result = executeBinary(requestId, url, headersJson);
            emitHttpResult(requestId, result);
        });
    }

    /** 代网页发一次 multipart/form-data 请求（流式写出，避免大参考图二次复制撑爆堆内存） */
    @JavascriptInterface
    public void httpMultipartAsync(String id, String url, String headersJson, String partsJson) {
        final String requestId = (id == null || id.isEmpty()) ? "mp-" + System.nanoTime() : id;
        httpExecutor.execute(() -> {
            String result = executeMultipart(requestId, url, headersJson, partsJson);
            emitHttpResult(requestId, result);
        });
    }

    /**
     * 原生流式 HTTP / SSE 代理：绕开 WebView CORS，逐块通过
     * window.__hostStreamEvent(id, type, data) 推送给前端。
     * type 取值：open / chunk / end / error
     */
    @JavascriptInterface
    public void httpStreamStart(String id, String method, String url, String headersJson, String body) {
        final String requestId = (id == null || id.isEmpty()) ? "stream-" + System.nanoTime() : id;
        httpExecutor.execute(() -> executeStream(requestId, method, url, headersJson, body));
    }

    private void executeStream(
            String requestId, String method, String url, String headersJson, String body) {
        HttpURLConnection connection = null;
        try {
            byte[] payload = (body == null || body.isEmpty())
                    ? null : body.getBytes(StandardCharsets.UTF_8);
            String verb = (method == null || method.isEmpty())
                    ? "POST" : method.toUpperCase(Locale.ROOT);
            connection = openWithRedirects(
                    requestId, verb, url, headersJson, payload, "application/json; charset=utf-8");

            int status = connection.getResponseCode();
            String contentType = connection.getContentType();
            JSONObject openMeta = new JSONObject();
            openMeta.put("status", status);
            openMeta.put("contentType", contentType == null ? "" : contentType);
            emitStreamEvent(requestId, "open", openMeta.toString());

            if (cancelledRequests.contains(requestId) || destroyed) {
                return;
            }

            InputStream raw = status >= 400
                    ? connection.getErrorStream() : connection.getInputStream();
            if (raw == null) {
                emitStreamEvent(requestId, "end", "");
                return;
            }

            if (status >= 400) {
                try (InputStream stream = raw) {
                    String errText = readTextBounded(stream, MAX_ERROR_BYTES);
                    if (!errText.isEmpty()) {
                        emitStreamEvent(requestId, "chunk", errText);
                    }
                }
                emitStreamEvent(requestId, "end", "");
                return;
            }

            // 增量 UTF-8 解码，正确处理跨分片的多字节中文/Emoji
            CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPLACE)
                    .onUnmappableCharacter(CodingErrorAction.REPLACE);
            byte[] readBuf = new byte[4096];
            byte[] carry = new byte[8];
            int carryLen = 0;
            CharBuffer outChars = CharBuffer.allocate(8192);

            try (InputStream stream = raw) {
                int n;
                while ((n = stream.read(readBuf)) != -1) {
                    if (cancelledRequests.contains(requestId) || destroyed) {
                        return;
                    }
                    ByteBuffer inBuf;
                    if (carryLen > 0) {
                        byte[] combined = new byte[carryLen + n];
                        System.arraycopy(carry, 0, combined, 0, carryLen);
                        System.arraycopy(readBuf, 0, combined, carryLen, n);
                        inBuf = ByteBuffer.wrap(combined);
                        carryLen = 0;
                    } else {
                        inBuf = ByteBuffer.wrap(readBuf, 0, n);
                    }
                    outChars.clear();
                    decoder.decode(inBuf, outChars, false);
                    outChars.flip();
                    if (outChars.hasRemaining()) {
                        emitStreamEvent(requestId, "chunk", outChars.toString());
                    }
                    if (inBuf.hasRemaining()) {
                        carryLen = Math.min(inBuf.remaining(), carry.length);
                        inBuf.get(carry, 0, carryLen);
                    }
                }
                if (cancelledRequests.contains(requestId) || destroyed) {
                    return;
                }
                outChars.clear();
                ByteBuffer tail = ByteBuffer.wrap(carry, 0, carryLen);
                decoder.decode(tail, outChars, true);
                decoder.flush(outChars);
                outChars.flip();
                if (outChars.hasRemaining()) {
                    emitStreamEvent(requestId, "chunk", outChars.toString());
                }
            }
            emitStreamEvent(requestId, "end", "");
        } catch (Exception e) {
            if (!cancelledRequests.contains(requestId) && !destroyed) {
                Log.w(TAG, "stream request failed: " + redactUrl(url), e);
                emitStreamEvent(requestId, "error", e.getClass().getSimpleName() + ": " + e.getMessage());
            }
        } finally {
            cleanupConnection(requestId, connection);
        }
    }

    private String executeMultipart(String requestId, String url, String headersJson, String partsJson) {
        HttpURLConnection connection = null;
        try {
            JSONObject parts = new JSONObject(
                    (partsJson == null || partsJson.isEmpty()) ? "{}" : partsJson);
            byte[] rand = new byte[12];
            secureRandom.nextBytes(rand);
            String boundary = "----DeepSleep" + Base64.encodeToString(rand, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);

            URL parsed = validateHttpUrl(url);
            connection = (HttpURLConnection) parsed.openConnection();
            registerConnection(requestId, connection);
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setInstanceFollowRedirects(false);
            applyHeaders(connection, headersJson, true);
            connection.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
            connection.setDoOutput(true);
            connection.setChunkedStreamingMode(0);

            try (OutputStream out = new BufferedOutputStream(connection.getOutputStream())) {
                JSONObject fields = parts.optJSONObject("fields");
                if (fields != null) {
                    for (Iterator<String> keys = fields.keys(); keys.hasNext(); ) {
                        String key = sanitizeHeaderParam(keys.next());
                        String value = fields.optString(key, "");
                        writeUtf8(out, "--" + boundary + "\r\n");
                        writeUtf8(out, "Content-Disposition: form-data; name=\"" + key + "\"\r\n\r\n");
                        writeUtf8(out, value + "\r\n");
                    }
                }

                JSONArray files = parts.optJSONArray("files");
                if (files != null) {
                    for (int i = 0; i < files.length(); i++) {
                        JSONObject file = files.optJSONObject(i);
                        if (file == null) {
                            continue;
                        }
                        String field = sanitizeHeaderParam(file.optString("field", "image"));
                        String fileName = sanitizeHeaderParam(file.optString("name", "image.png"));
                        String mime = sanitizeMime(file.optString("mime", "image/png"));
                        byte[] data = Base64.decode(file.optString("base64", ""), Base64.DEFAULT);
                        writeUtf8(out, "--" + boundary + "\r\n");
                        writeUtf8(out, "Content-Disposition: form-data; name=\"" + field
                                + "\"; filename=\"" + fileName + "\"\r\n");
                        writeUtf8(out, "Content-Type: " + mime + "\r\n\r\n");
                        out.write(data);
                        writeUtf8(out, "\r\n");
                    }
                }

                writeUtf8(out, "--" + boundary + "--\r\n");
                out.flush();
            }

            int status = connection.getResponseCode();
            InputStream raw = status >= 400
                    ? connection.getErrorStream() : connection.getInputStream();
            String text = "";
            if (raw != null) {
                try (InputStream stream = raw) {
                    text = readTextBounded(stream, MAX_RESPONSE_BYTES);
                }
            }
            JSONObject result = new JSONObject();
            result.put("status", status);
            result.put("body", text);
            return result.toString();
        } catch (Exception e) {
            if (!cancelledRequests.contains(requestId)) {
                Log.w(TAG, "multipart request failed: " + redactUrl(url), e);
            }
            return failureResult(e);
        } finally {
            cleanupConnection(requestId, connection);
        }
    }

    private String executeBinary(String requestId, String url, String headersJson) {
        HttpURLConnection connection = null;
        try {
            connection = openWithRedirects(requestId, "GET", url, headersJson, null, null);
            int status = connection.getResponseCode();
            InputStream raw = status >= 400
                    ? connection.getErrorStream() : connection.getInputStream();
            if (status >= 400 || raw == null) {
                String errText = "";
                if (raw != null) {
                    try (InputStream stream = raw) {
                        errText = readTextBounded(stream, MAX_ERROR_BYTES);
                    }
                }
                JSONObject result = new JSONObject();
                result.put("status", status);
                result.put("body", errText);
                return result.toString();
            }
            byte[] bytes;
            try (InputStream stream = raw) {
                bytes = readBytesBounded(stream, MAX_RESPONSE_BYTES);
            }
            JSONObject result = new JSONObject();
            result.put("status", status);
            result.put("contentType", stripCharset(connection.getContentType()));
            result.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
            return result.toString();
        } catch (Exception e) {
            if (!cancelledRequests.contains(requestId)) {
                Log.w(TAG, "binary request failed: " + redactUrl(url), e);
            }
            return failureResult(e);
        } finally {
            cleanupConnection(requestId, connection);
        }
    }

    private String executeHttp(
            String requestId, String method, String url, String headersJson, String body) {
        HttpURLConnection connection = null;
        try {
            byte[] payload = (body == null || body.isEmpty())
                    ? null : body.getBytes(StandardCharsets.UTF_8);
            String verb = (method == null || method.isEmpty())
                    ? "GET" : method.toUpperCase(Locale.ROOT);
            connection = openWithRedirects(
                    requestId, verb, url, headersJson, payload, "application/json; charset=utf-8");

            int status = connection.getResponseCode();
            InputStream raw = status >= 400
                    ? connection.getErrorStream() : connection.getInputStream();
            String text = "";
            if (raw != null) {
                try (InputStream stream = raw) {
                    text = readTextBounded(stream, MAX_RESPONSE_BYTES);
                }
            }
            JSONObject result = new JSONObject();
            result.put("status", status);
            result.put("body", text);
            return result.toString();
        } catch (Exception e) {
            if (!cancelledRequests.contains(requestId)) {
                Log.w(TAG, "http send failed: " + redactUrl(url), e);
            }
            return failureResult(e);
        } finally {
            cleanupConnection(requestId, connection);
        }
    }

    /**
     * 手动处理重定向：仅允许 http/https，且跨主机重定向时剥离 Authorization / x-api-key，
     * 防止 API Key 随第三方重定向泄露。
     */
    private HttpURLConnection openWithRedirects(
            String requestId,
            String method,
            String urlStr,
            String headersJson,
            byte[] payload,
            String fallbackContentType) throws Exception {
        URL currentUrl = validateHttpUrl(urlStr);
        String originalHost = currentUrl.getHost();
        String currentMethod = method;
        byte[] currentPayload = payload;

        for (int hops = 0; hops <= MAX_REDIRECTS; hops++) {
            if (cancelledRequests.contains(requestId) || destroyed) {
                throw new IOException("aborted");
            }
            HttpURLConnection conn = (HttpURLConnection) currentUrl.openConnection();
            registerConnection(requestId, conn);
            conn.setRequestMethod(currentMethod);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setInstanceFollowRedirects(false);

            boolean stripAuth = originalHost != null && !originalHost.equalsIgnoreCase(currentUrl.getHost());
            boolean hasContentType = applyHeaders(conn, headersJson, !stripAuth);

            if (currentPayload != null && currentPayload.length > 0 && !"GET".equals(currentMethod)) {
                if (!hasContentType && fallbackContentType != null) {
                    conn.setRequestProperty("Content-Type", fallbackContentType);
                }
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(currentPayload.length);
                try (OutputStream out = conn.getOutputStream()) {
                    out.write(currentPayload);
                }
            }

            int status = conn.getResponseCode();
            if (status == HttpURLConnection.HTTP_MOVED_PERM
                    || status == HttpURLConnection.HTTP_MOVED_TEMP
                    || status == HttpURLConnection.HTTP_SEE_OTHER
                    || status == 307
                    || status == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.isEmpty()) {
                    return conn;
                }
                currentUrl = validateHttpUrl(new URL(currentUrl, location).toString());
                if (status == HttpURLConnection.HTTP_SEE_OTHER
                        || ((status == HttpURLConnection.HTTP_MOVED_PERM
                        || status == HttpURLConnection.HTTP_MOVED_TEMP) && "POST".equals(currentMethod))) {
                    currentMethod = "GET";
                    currentPayload = null;
                }
                continue;
            }
            return conn;
        }
        throw new IOException("Too many redirects");
    }

    private void registerConnection(String requestId, HttpURLConnection conn) throws IOException {
        if (cancelledRequests.contains(requestId) || destroyed) {
            conn.disconnect();
            throw new IOException("aborted");
        }
        activeRequests.put(requestId, conn);
    }

    private void cleanupConnection(String requestId, HttpURLConnection conn) {
        activeRequests.remove(requestId);
        cancelledRequests.remove(requestId);
        if (conn != null) {
            try {
                conn.disconnect();
            } catch (Exception ignored) {
                // ignore
            }
        }
    }

    private static URL validateHttpUrl(String urlStr) throws IOException {
        if (urlStr == null || urlStr.trim().isEmpty()) {
            throw new IOException("Empty URL");
        }
        URL parsed = new URL(urlStr.trim());
        String protocol = parsed.getProtocol();
        if (!"https".equalsIgnoreCase(protocol) && !"http".equalsIgnoreCase(protocol)) {
            throw new IOException("Unsupported URL scheme: " + protocol);
        }
        return parsed;
    }

    private static boolean applyHeaders(
            HttpURLConnection connection, String headersJson, boolean allowAuth) throws Exception {
        boolean hasContentType = false;
        if (headersJson == null || headersJson.isEmpty()) {
            return false;
        }
        JSONObject headers = new JSONObject(headersJson);
        for (Iterator<String> keys = headers.keys(); keys.hasNext(); ) {
            String key = keys.next();
            String value = headers.optString(key, null);
            if (key == null || value == null) {
                continue;
            }
            if (!allowAuth && ("authorization".equalsIgnoreCase(key) || "x-api-key".equalsIgnoreCase(key))) {
                continue;
            }
            if ("content-type".equalsIgnoreCase(key)) {
                hasContentType = true;
            }
            connection.setRequestProperty(key, value);
        }
        return hasContentType;
    }

    private void emitHttpResult(String requestId, String result) {
        if (destroyed || webView == null) {
            return;
        }
        String script = "window.__hostHttpResult&&window.__hostHttpResult("
                + quoteJs(requestId) + "," + quoteJs(result) + ")";
        webView.post(() -> {
            if (!destroyed) {
                webView.evaluateJavascript(script, null);
            }
        });
    }

    private void emitStreamEvent(String requestId, String type, String data) {
        if (destroyed || webView == null) {
            return;
        }
        String script = "window.__hostStreamEvent&&window.__hostStreamEvent("
                + quoteJs(requestId) + "," + quoteJs(type) + "," + quoteJs(data) + ")";
        webView.post(() -> {
            if (!destroyed) {
                webView.evaluateJavascript(script, null);
            }
        });
    }

    /** 兼容旧版 WebView：在 JSONObject.quote 基础上补转义 U+2028 / U+2029 */
    static String quoteJs(String value) {
        String quoted = JSONObject.quote(value == null ? "" : value);
        return quoted.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
    }

    private static void writeUtf8(OutputStream target, String text) throws IOException {
        target.write(text.getBytes(StandardCharsets.UTF_8));
    }

    private static String sanitizeHeaderParam(String raw) {
        if (raw == null) {
            return "";
        }
        return raw.replaceAll("[\\r\\n]", "").replace("\"", "\\\"");
    }

    private static String sanitizeMime(String raw) {
        if (raw != null && raw.matches("^[a-zA-Z0-9.+_-]+/[a-zA-Z0-9.+_-]+$")) {
            return raw;
        }
        return "application/octet-stream";
    }

    private static String stripCharset(String contentType) {
        if (contentType == null) {
            return "";
        }
        int semi = contentType.indexOf(';');
        return (semi >= 0 ? contentType.substring(0, semi) : contentType).trim();
    }

    private static String redactUrl(String url) {
        if (url == null) {
            return "";
        }
        int q = url.indexOf('?');
        return q >= 0 ? url.substring(0, q) : url;
    }

    private static String failureResult(Exception e) {
        JSONObject result = new JSONObject();
        try {
            result.put("status", 0);
            result.put("error", e.getClass().getSimpleName() + ": " + e.getMessage());
        } catch (Exception ignored) {
            // ignore
        }
        return result.toString();
    }

    private static byte[] readBytesBounded(InputStream stream, int maxBytes) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        copyBounded(stream, buffer, maxBytes);
        return buffer.toByteArray();
    }

    private static String readTextBounded(InputStream stream, int maxBytes) throws IOException {
        return new String(readBytesBounded(stream, maxBytes), StandardCharsets.UTF_8);
    }

    private static void copyBounded(InputStream in, OutputStream out, int maxBytes) throws IOException {
        byte[] chunk = new byte[8192];
        int total = 0;
        int read;
        while ((read = in.read(chunk)) != -1) {
            total += read;
            if (total > maxBytes) {
                throw new IOException("Response exceeds size limit");
            }
            out.write(chunk, 0, read);
        }
    }

    /** 页面销毁时收尾：断开所有在途连接，关闭线程池并清理未完成的导出文件 */
    void shutdown() {
        destroyed = true;
        for (HttpURLConnection conn : activeRequests.values()) {
            try {
                conn.disconnect();
            } catch (Exception ignored) {
                // ignore
            }
        }
        activeRequests.clear();
        cancelledRequests.clear();
        httpExecutor.shutdownNow();
        ioExecutor.shutdownNow();
        synchronized (saveLock) {
            abortPendingSave();
        }
    }

    // ------------------------------------------------------------- 内部实现

    void abortPendingSave() {
        if (targetStream != null) {
            try {
                targetStream.close();
            } catch (IOException e) {
                Log.w(TAG, "close failed", e);
            }
            targetStream = null;
        }
        if (targetFile != null && targetFile.exists() && !targetFile.delete()) {
            Log.w(TAG, "temp file not deleted: " + targetFile);
        }
        targetFile = null;
        targetName = null;
        targetMime = null;
    }

    private String publishAndCleanup(String name, String mime, File file) {
        String location = null;
        try {
            location = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? publishToDownloads(name, mime, file)
                    : publishToAppDownloads(name, file);
        } catch (Exception e) {
            Log.e(TAG, "publish failed", e);
        } finally {
            if (file.exists() && !file.delete()) {
                Log.w(TAG, "temp file not deleted: " + file);
            }
        }
        return location;
    }

    /** Android 10+ 写入公共「下载」目录，无需存储权限；任意异常都回滚删除 IS_PENDING 行 */
    @TargetApi(Build.VERSION_CODES.Q)
    private String publishToDownloads(String name, String mime, File source) throws IOException {
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, name);
        values.put(MediaStore.Downloads.MIME_TYPE, mime);
        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        values.put(MediaStore.Downloads.IS_PENDING, 1);

        Uri item = activity.getContentResolver()
                .insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (item == null) {
            throw new IOException("MediaStore insert failed");
        }
        try (InputStream in = new FileInputStream(source);
             OutputStream out = activity.getContentResolver().openOutputStream(item)) {
            if (out == null) {
                throw new IOException("openOutputStream failed");
            }
            copy(in, out);
        } catch (Exception e) {
            try {
                activity.getContentResolver().delete(item, null, null);
            } catch (Exception ignored) {
                // ignore
            }
            if (e instanceof IOException) {
                throw (IOException) e;
            }
            throw new IOException("write failed", e);
        }

        values.clear();
        values.put(MediaStore.Downloads.IS_PENDING, 0);
        activity.getContentResolver().update(item, values, null, null);

        String actualName = name;
        try (Cursor cursor = activity.getContentResolver().query(
                item, new String[]{MediaStore.Downloads.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                String queried = cursor.getString(0);
                if (queried != null && !queried.isEmpty()) {
                    actualName = queried;
                }
            }
        } catch (Exception ignored) {
            // 回退使用传入的文件名
        }
        return Environment.DIRECTORY_DOWNLOADS + "/" + actualName;
    }

    /** Android 8/9 没有 MediaStore.Downloads，写入应用专属下载目录，免存储权限。 */
    private String publishToAppDownloads(String name, File source) throws IOException {
        File dir = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) {
            dir = new File(activity.getFilesDir(), "downloads");
        }
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IOException("cannot create download dir");
        }
        File dest = new File(dir, name);
        try (InputStream in = new FileInputStream(source);
             OutputStream out = new FileOutputStream(dest)) {
            copy(in, out);
        }
        return dest.getAbsolutePath();
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buffer = new byte[8192];
        int read;
        while ((read = in.read(buffer)) != -1) {
            out.write(buffer, 0, read);
        }
    }

    private static String sanitizeName(String name) {
        String value = (name == null || name.trim().isEmpty()) ? "download" : name.trim();
        value = value.replaceAll("[\\\\/:*?\"<>|\\r\\n\\t]", "_");
        if (value.length() > MAX_NAME_LENGTH) {
            int dot = value.lastIndexOf('.');
            String extension = dot > 0 && value.length() - dot <= 10 ? value.substring(dot) : "";
            value = value.substring(0, MAX_NAME_LENGTH - extension.length()) + extension;
        }
        return value;
    }
}
