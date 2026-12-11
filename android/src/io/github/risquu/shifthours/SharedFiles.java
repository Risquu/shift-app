package io.github.risquu.shifthours;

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
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/**
 * Hands a file the user is sharing (a timesheet, a calendar file) to the app
 * they send it with, read-only, through a content:// link. Only the latest
 * shared file is kept, in the app's cache; nothing else can be read.
 */
public class SharedFiles extends ContentProvider {
    static final String AUTHORITY = "io.github.risquu.shifthours.files";

    private static File folder(Context c) {
        return new File(c.getCacheDir(), "shared");
    }

    /** Write the file (replacing any shared before) and return its link. */
    static Uri put(Context c, String name, byte[] bytes) throws IOException {
        File dir = folder(c);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Could not make the share folder.");
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) f.delete();
        String safe = name.replaceAll("[^A-Za-z0-9._-]", "_");
        if (safe.isEmpty() || safe.startsWith(".")) safe = "file" + safe;
        try (FileOutputStream out = new FileOutputStream(new File(dir, safe))) {
            out.write(bytes);
        }
        return new Uri.Builder().scheme("content").authority(AUTHORITY).appendPath(safe).build();
    }

    private File fileFor(Uri uri) throws FileNotFoundException {
        String name = uri.getLastPathSegment();
        if (name == null || name.contains("/") || name.startsWith(".")) throw new FileNotFoundException();
        File f = new File(folder(getContext()), name);
        if (!f.isFile()) throw new FileNotFoundException(name);
        return f;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (mode != null && mode.contains("w")) throw new FileNotFoundException("Read only");
        return ParcelFileDescriptor.open(fileFor(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public String getType(Uri uri) {
        String n = uri.getLastPathSegment() == null ? "" : uri.getLastPathSegment().toLowerCase();
        if (n.endsWith(".pdf")) return "application/pdf";
        if (n.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        if (n.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        if (n.endsWith(".ics")) return "text/calendar";
        return "application/octet-stream";
    }

    /** The file's name and size, which email apps show for an attachment. */
    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sort) {
        File f;
        try {
            f = fileFor(uri);
        } catch (FileNotFoundException e) {
            return null;
        }
        String[] want = projection != null ? projection : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        List<String> cols = new ArrayList<>();
        List<Object> vals = new ArrayList<>();
        for (String c : want) {
            if (OpenableColumns.DISPLAY_NAME.equals(c)) { cols.add(c); vals.add(f.getName()); }
            else if (OpenableColumns.SIZE.equals(c)) { cols.add(c); vals.add(f.length()); }
        }
        MatrixCursor cursor = new MatrixCursor(cols.toArray(new String[0]), 1);
        cursor.addRow(vals.toArray());
        return cursor;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] args) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] args) {
        return 0;
    }
}
