package com.deepseek.chat;

import android.annotation.SuppressLint;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import android.webkit.WebView;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Locale;

/**
 * 应用内更新：下载 GitHub Release 里的 APK，拷入应用私有目录校验完整签名后交给系统安装器。
 *
 * <p>安全与可靠性保障：
 * <ul>
 *   <li>仅允许从 GitHub Release 官方域名下载更新包</li>
 *   <li>API 33+ 显式使用 {@link Context#RECEIVER_EXPORTED} 注册 DownloadManager 广播，避免 Android 14+ 崩溃</li>
 *   <li>下载 ID 持久化到 SharedPreferences，异常路径均及时清理，避免状态永久锁死</li>
 *   <li>下载完成后拷入私有目录再校验包名、版本号与完整签名集合，消除外置存储 TOCTOU 窗口</li>
 * </ul>
 */
final class UpdateManager {

    private static final String DOWNLOAD_APK_NAME = "chat-update-download.apk";
    private static final String PREFS_NAME = "deepsleep_update";
    private static final String KEY_DOWNLOAD_ID = "download_id";

    private final MainActivity activity;
    private final WebView webView;
    private final SharedPreferences prefs;

    private volatile boolean destroyed;
    private long downloadId;
    private boolean receiverRegistered;

    private final BroadcastReceiver receiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
            if (id < 0 || id != downloadId) {
                return;
            }
            finishDownload(id);
        }
    };

    UpdateManager(MainActivity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
        this.prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        this.downloadId = prefs.getLong(KEY_DOWNLOAD_ID, -1);
        if (this.downloadId >= 0) {
            registerReceiver();
        }
    }

    /** 开始下载；重复调用会取消上次下载并清理旧文件 */
    void download(String url) {
        if (!isAllowedUpdateUrl(url)) {
            emit("error", "更新地址不受信任");
            return;
        }
        Uri uri = Uri.parse(url);
        DownloadManager manager = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
        if (manager == null) {
            emit("error", "系统下载服务不可用");
            return;
        }

        if (downloadId >= 0) {
            try {
                manager.remove(downloadId);
            } catch (Exception ignored) {
                // 旧下载记录已不存在时忽略
            }
            setDownloadId(-1);
        }

        File externalTmp = externalDownloadFile();
        if (externalTmp != null && externalTmp.exists() && !externalTmp.delete()) {
            emit("error", "无法清理旧的安装包");
            return;
        }
        File verified = UpdateFileProvider.privateApkFile(activity);
        if (verified.exists()) {
            //noinspection ResultOfMethodCallIgnored
            verified.delete();
        }

        DownloadManager.Request request = new DownloadManager.Request(uri)
                .setTitle("DeepsleepChat 更新")
                .setDescription("正在下载新版本")
                .setMimeType("application/vnd.android.package-archive")
                .setDestinationInExternalFilesDir(activity, Environment.DIRECTORY_DOWNLOADS, DOWNLOAD_APK_NAME)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE);

        try {
            long id = manager.enqueue(request);
            setDownloadId(id);
        } catch (Exception e) {
            setDownloadId(-1);
            emit("error", "下载失败：" + e.getMessage());
            return;
        }
        registerReceiver();
        emit("downloading", "");
    }

    @SuppressLint("UnspecifiedRegisterReceiverFlag")
    private void registerReceiver() {
        if (receiverRegistered || destroyed) {
            return;
        }
        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            // DownloadManager 由系统进程发送广播，API 33+ 必须显式声明 RECEIVER_EXPORTED
            activity.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED);
        } else {
            activity.registerReceiver(receiver, filter);
        }
        receiverRegistered = true;
    }

    /** Activity 销毁时解除监听 */
    void release() {
        destroyed = true;
        if (!receiverRegistered) {
            return;
        }
        try {
            activity.unregisterReceiver(receiver);
        } catch (Exception ignored) {
            // 已经解绑过就忽略
        }
        receiverRegistered = false;
    }

    private void setDownloadId(long id) {
        downloadId = id;
        if (id < 0) {
            prefs.edit().remove(KEY_DOWNLOAD_ID).apply();
        } else {
            prefs.edit().putLong(KEY_DOWNLOAD_ID, id).apply();
        }
    }

    private void finishDownload(long id) {
        // 无论后续成功还是失败都先释放 downloadId，避免失败后永久锁死在 downloading 状态
        setDownloadId(-1);
        DownloadManager manager = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
        if (manager == null) {
            emit("error", "系统下载服务不可用");
            return;
        }
        DownloadManager.Query query = new DownloadManager.Query().setFilterById(id);
        try (Cursor cursor = manager.query(query)) {
            if (cursor == null || !cursor.moveToFirst()) {
                emit("error", "下载结果丢失");
                return;
            }
            int status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            if (status != DownloadManager.STATUS_SUCCESSFUL) {
                int reason = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                emit("error", "下载失败（" + reason + "）");
                return;
            }
        }

        File privateApk = UpdateFileProvider.privateApkFile(activity);
        if (!copyDownloadedToPrivate(manager, id, privateApk)) {
            //noinspection ResultOfMethodCallIgnored
            privateApk.delete();
            emit("error", "读取下载文件失败");
            return;
        }
        File externalTmp = externalDownloadFile();
        if (externalTmp != null && externalTmp.exists()) {
            //noinspection ResultOfMethodCallIgnored
            externalTmp.delete();
        }

        String error = verify(privateApk);
        if (error != null) {
            //noinspection ResultOfMethodCallIgnored
            privateApk.delete();
            emit("error", error);
            return;
        }
        emit("ready", "");
    }

    private InputStream openDownloadedStream(DownloadManager manager, long id) throws IOException {
        Uri uri = manager.getUriForDownloadedFile(id);
        if (uri != null) {
            InputStream stream = activity.getContentResolver().openInputStream(uri);
            if (stream != null) {
                return stream;
            }
        }
        File ext = externalDownloadFile();
        if (ext != null && ext.isFile()) {
            return new FileInputStream(ext);
        }
        return null;
    }

    /** 把下载结果拷贝进应用私有目录，防止外置存储被其他应用篡改 */
    private boolean copyDownloadedToPrivate(DownloadManager manager, long id, File dest) {
        File temp = new File(dest.getParentFile(), UpdateFileProvider.FILE_NAME + ".tmp");
        try (InputStream source = openDownloadedStream(manager, id)) {
            if (source == null) {
                return false;
            }
            try (OutputStream out = new FileOutputStream(temp)) {
                byte[] buffer = new byte[16384];
                int read;
                while ((read = source.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                }
            }
            if (dest.exists() && !dest.delete()) {
                return false;
            }
            return temp.renameTo(dest);
        } catch (IOException | SecurityException e) {
            //noinspection ResultOfMethodCallIgnored
            temp.delete();
            return false;
        }
    }

    /** 调起系统安装器，返回状态给网页决定提示文案 */
    String install() {
        File apk = UpdateFileProvider.privateApkFile(activity);
        if (!apk.isFile()) {
            return "missing";
        }
        String error = verify(apk);
        if (error != null) {
            //noinspection ResultOfMethodCallIgnored
            apk.delete();
            return "invalid:" + error;
        }
        if (!activity.getPackageManager().canRequestPackageInstalls()) {
            openUnknownSourcesSettings();
            return "permission";
        }
        Uri uri = UpdateFileProvider.uriFor(activity.getPackageName());
        Intent intent = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            activity.startActivity(intent);
            return "installing";
        } catch (Exception e) {
            return "noinstaller";
        }
    }

    /** 查询当前真实更新状态（结合私有文件与 DownloadManager 实时状态） */
    String state() {
        File apk = UpdateFileProvider.privateApkFile(activity);
        if (apk.isFile()) {
            if (verify(apk) == null) {
                return "ready";
            }
            // 旧版本或已安装完毕的残留包及时清理
            //noinspection ResultOfMethodCallIgnored
            apk.delete();
        }
        long id = downloadId;
        if (id < 0) {
            return "idle";
        }
        DownloadManager manager = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
        if (manager == null) {
            setDownloadId(-1);
            return "idle";
        }
        DownloadManager.Query query = new DownloadManager.Query().setFilterById(id);
        try (Cursor cursor = manager.query(query)) {
            if (cursor == null || !cursor.moveToFirst()) {
                setDownloadId(-1);
                return "idle";
            }
            int status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            if (status == DownloadManager.STATUS_PENDING
                    || status == DownloadManager.STATUS_RUNNING
                    || status == DownloadManager.STATUS_PAUSED) {
                return "downloading";
            }
            if (status == DownloadManager.STATUS_SUCCESSFUL) {
                // 应用曾在下载过程中退出，现在补做拷贝与验签
                finishDownload(id);
                return UpdateFileProvider.privateApkFile(activity).isFile() ? "ready" : "idle";
            }
            setDownloadId(-1);
            return "idle";
        } catch (Exception e) {
            setDownloadId(-1);
            return "idle";
        }
    }

    /** 仅允许官方 GitHub Release 相关 HTTPS 域名 */
    private static boolean isAllowedUpdateUrl(String url) {
        if (url == null || !url.startsWith("https://")) {
            return false;
        }
        try {
            Uri uri = Uri.parse(url);
            String host = uri.getHost();
            if (host == null) {
                return false;
            }
            String normalized = host.toLowerCase(Locale.ROOT);
            return "github.com".equals(normalized)
                    || "objects.githubusercontent.com".equals(normalized)
                    || "release-assets.githubusercontent.com".equals(normalized)
                    || normalized.endsWith(".githubusercontent.com");
        } catch (Exception e) {
            return false;
        }
    }

    /** 校验包名、版本号与完整签名集合，返回 null 表示通过 */
    private String verify(File apk) {
        if (apk == null || !apk.isFile()) {
            return "安装包不存在";
        }
        PackageManager pm = activity.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? PackageManager.GET_SIGNING_CERTIFICATES
                : PackageManager.GET_SIGNATURES;
        PackageInfo remote;
        try {
            remote = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
        } catch (Exception e) {
            return "无法读取安装包";
        }
        if (remote == null) {
            return "安装包解析失败";
        }
        if (!activity.getPackageName().equals(remote.packageName)) {
            return "安装包与当前应用不匹配";
        }
        long remoteCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? remote.getLongVersionCode()
                : remote.versionCode;
        if (remoteCode <= BuildConfig.VERSION_CODE) {
            return "安装包版本不比当前新";
        }
        PackageInfo localInfo;
        try {
            localInfo = pm.getPackageInfo(activity.getPackageName(), flags);
        } catch (Exception e) {
            return "无法读取本应用签名";
        }
        if (!signaturesMatch(localInfo, remote)) {
            return "签名校验失败，安装包可能被替换";
        }
        return null;
    }

    private static boolean signaturesMatch(PackageInfo localInfo, PackageInfo remoteInfo) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            if (localInfo.signingInfo == null || remoteInfo.signingInfo == null) {
                return false;
            }
            if (localInfo.signingInfo.hasMultipleSigners() != remoteInfo.signingInfo.hasMultipleSigners()) {
                return false;
            }
        }
        Signature[] mine = extractSignatures(localInfo);
        Signature[] theirs = extractSignatures(remoteInfo);
        if (mine == null || theirs == null || mine.length == 0 || mine.length != theirs.length) {
            return false;
        }
        byte[][] mineBytes = toSortedBytes(mine);
        byte[][] theirBytes = toSortedBytes(theirs);
        for (int i = 0; i < mineBytes.length; i++) {
            if (!Arrays.equals(mineBytes[i], theirBytes[i])) {
                return false;
            }
        }
        return true;
    }

    private static Signature[] extractSignatures(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
        }
        return info.signatures;
    }

    private static byte[][] toSortedBytes(Signature[] signatures) {
        byte[][] out = new byte[signatures.length][];
        for (int i = 0; i < signatures.length; i++) {
            out[i] = signatures[i].toByteArray();
        }
        Arrays.sort(out, new Comparator<byte[]>() {
            @Override
            public int compare(byte[] a, byte[] b) {
                int len = Math.min(a.length, b.length);
                for (int i = 0; i < len; i++) {
                    int diff = (a[i] & 0xff) - (b[i] & 0xff);
                    if (diff != 0) {
                        return diff;
                    }
                }
                return a.length - b.length;
            }
        });
        return out;
    }

    private void openUnknownSourcesSettings() {
        activity.runOnUiThread(() -> {
            try {
                activity.startActivity(new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + activity.getPackageName())));
            } catch (Exception ignored) {
                // 个别 ROM 没有该页面，用户可自行去系统设置里开启
            }
        });
    }

    private File externalDownloadFile() {
        File dir = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        return dir == null ? null : new File(dir, DOWNLOAD_APK_NAME);
    }

    /** 通知网页当前状态：idle / downloading / ready / error */
    private void emit(String state, String message) {
        if (destroyed || webView == null) {
            return;
        }
        JSONObject payload = new JSONObject();
        try {
            payload.put("state", state);
            payload.put("message", message == null ? "" : message);
        } catch (Exception ignored) {
            return;
        }
        String script = "window.__hostUpdate&&window.__hostUpdate("
                + HostBridge.quoteJs(payload.toString()) + ")";
        webView.post(() -> {
            if (!destroyed) {
                webView.evaluateJavascript(script, null);
            }
        });
    }
}
