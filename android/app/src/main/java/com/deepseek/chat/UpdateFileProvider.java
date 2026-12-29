package com.deepseek.chat;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * 把校验通过的更新包从应用私有目录只读暴露给系统安装器。
 *
 * <p>项目未引入 AndroidX，这里只实现读单个固定文件与 OpenableColumns 查询：
 * 授权交给调用方的 FLAG_GRANT_READ_URI_PERMISSION，Provider 本身不导出。
 */
public class UpdateFileProvider extends ContentProvider {

    static final String FILE_NAME = "chat-update.apk";
    private static final String UPDATE_DIR = "updates";
    private static final String MIME = "application/vnd.android.package-archive";
    private static final String[] DEFAULT_COLUMNS = {
            OpenableColumns.DISPLAY_NAME,
            OpenableColumns.SIZE
    };

    static Uri uriFor(String packageName) {
        return new Uri.Builder()
                .scheme("content")
                .authority(packageName + ".update")
                .appendPath(FILE_NAME)
                .build();
    }

    static File privateApkFile(Context context) {
        File dir = new File(context.getFilesDir(), UPDATE_DIR);
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return new File(dir, FILE_NAME);
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        Context context = getContext();
        if (context == null) {
            throw new FileNotFoundException("no context");
        }
        File file = privateApkFile(context);
        if (!file.isFile()) {
            throw new FileNotFoundException("update apk missing");
        }
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public String getType(Uri uri) {
        return MIME;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs,
                        String sortOrder) {
        Context context = getContext();
        if (context == null) {
            return null;
        }
        File file = privateApkFile(context);
        String[] cols = (projection != null && projection.length > 0) ? projection : DEFAULT_COLUMNS;
        String[] actualCols = new String[cols.length];
        Object[] values = new Object[cols.length];
        int count = 0;
        for (String col : cols) {
            if (OpenableColumns.DISPLAY_NAME.equals(col)) {
                actualCols[count] = OpenableColumns.DISPLAY_NAME;
                values[count++] = FILE_NAME;
            } else if (OpenableColumns.SIZE.equals(col)) {
                actualCols[count] = OpenableColumns.SIZE;
                values[count++] = file.isFile() ? file.length() : 0L;
            }
        }
        String[] trimmedCols = new String[count];
        Object[] trimmedValues = new Object[count];
        System.arraycopy(actualCols, 0, trimmedCols, 0, count);
        System.arraycopy(values, 0, trimmedValues, 0, count);
        MatrixCursor cursor = new MatrixCursor(trimmedCols, 1);
        cursor.addRow(trimmedValues);
        return cursor;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        return 0;
    }
}
