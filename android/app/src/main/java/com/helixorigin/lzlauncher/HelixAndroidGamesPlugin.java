package com.helixorigin.lzlauncher;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Native Android game download manager, Zip-Slip-safe archive extractor,
 * PackageInstaller / FileProvider APK installation handoff, installed package
 * launcher/uninstaller, and sanctioned Home Launcher Hidden Apps menu helper.
 */
@CapacitorPlugin(name = "HelixAndroidGames")
public class HelixAndroidGamesPlugin extends Plugin {

    private static final String ACTION_INSTALL_COMMIT = "com.helixorigin.lzlauncher.INSTALL_COMMIT";
    private static final int MAX_CONCURRENCY = 3;
    private static final int CONNECT_TIMEOUT_MS = 20_000;
    private static final int READ_TIMEOUT_MS = 45_000;
    private static final long PROGRESS_THROTTLE_MS = 350L;

    private static final class LauncherProfile {
        final String displayName;
        final String[] hiddenAppsActivities;
        final String[] settingsActivities;
        final String hint;

        LauncherProfile(
            String displayName,
            String[] hiddenAppsActivities,
            String[] settingsActivities,
            String hint
        ) {
            this.displayName = displayName;
            this.hiddenAppsActivities = hiddenAppsActivities;
            this.settingsActivities = settingsActivities;
            this.hint = hint;
        }
    }

    private static final Map<String, LauncherProfile> KNOWN_LAUNCHERS = buildKnownLaunchers();

    private static Map<String, LauncherProfile> buildKnownLaunchers() {
        Map<String, LauncherProfile> map = new HashMap<>();
        LauncherProfile smartLauncher = new LauncherProfile(
            "Smart Launcher",
            new String[] { "ginlemon.flower.preferences.activities.HiddenAppsActivity" },
            new String[] { "ginlemon.flower.preferences.PreferencesActivity" },
            "Settings -> App drawer -> Hide apps (or App drawer menu -> Hidden apps)"
        );
        map.put("ginlemon.flowerfree", smartLauncher);
        map.put("ginlemon.flowerpro", smartLauncher);
        map.put("ginlemon.flower", smartLauncher);

        map.put(
            "com.teslacoilsw.launcher",
            new LauncherProfile(
                "Nova Launcher",
                new String[0],
                new String[] {
                    "com.teslacoilsw.launcher.nova.SettingsActivity",
                    "com.teslacoilsw.launcher.preferences.SettingsActivity",
                },
                "Nova Settings -> App & widget drawers -> Hide apps"
            )
        );

        LauncherProfile lawnchair = new LauncherProfile(
            "Lawnchair",
            new String[0],
            new String[] { "app.lawnchair.ui.preferences.PreferenceActivity" },
            "Home settings -> App Drawer -> Hidden Apps"
        );
        map.put("app.lawnchair", lawnchair);
        map.put("app.lawnchair.play", lawnchair);
        map.put("app.lawnchair.nightly", lawnchair);
        map.put("ch.deletescape.lawnchair.plah", lawnchair);

        map.put(
            "bitpit.launcher",
            new LauncherProfile(
                "Niagara Launcher",
                new String[0],
                new String[0],
                "Niagara Settings -> Productivity -> Hide apps (or long-press app -> Advanced -> Hide)"
            )
        );
        map.put(
            "com.microsoft.launcher",
            new LauncherProfile(
                "Microsoft Launcher",
                new String[0],
                new String[0],
                "App Drawer -> three-dot menu -> Hidden apps"
            )
        );
        map.put(
            "com.actionlauncher.playstore",
            new LauncherProfile(
                "Action Launcher",
                new String[0],
                new String[0],
                "Action Launcher Settings -> App drawers -> Hidden apps"
            )
        );
        map.put(
            "projekt.launcher",
            new LauncherProfile(
                "Hyperion Launcher",
                new String[0],
                new String[0],
                "Hyperion Settings -> Drawer -> Hidden apps"
            )
        );
        map.put(
            "com.mi.android.globallauncher",
            new LauncherProfile(
                "POCO Launcher",
                new String[0],
                new String[0],
                "POCO Launcher Settings -> Hide app icons"
            )
        );
        map.put(
            "com.ss.launcher2",
            new LauncherProfile(
                "Total Launcher",
                new String[0],
                new String[0],
                "App Drawer -> menu -> Hide apps"
            )
        );
        map.put(
            "ru.execbit.aiolauncher",
            new LauncherProfile(
                "AIO Launcher",
                new String[0],
                new String[0],
                "AIO Settings -> Applications -> Hidden apps"
            )
        );
        map.put(
            "de.mm20.launcher2.release",
            new LauncherProfile(
                "Kvaesitso",
                new String[0],
                new String[0],
                "Settings -> Search -> Hidden items"
            )
        );
        map.put(
            "com.sec.android.app.launcher",
            new LauncherProfile(
                "Samsung One UI Home",
                new String[0],
                new String[0],
                "Home screen settings -> Hide apps on Home and Apps screens"
            )
        );

        LauncherProfile oplus = new LauncherProfile(
            "OxygenOS / ColorOS Launcher",
            new String[0],
            new String[0],
            "Launcher Settings -> Hide apps / Hidden Space"
        );
        map.put("com.oneplus.launcher", oplus);
        map.put("net.oneplus.launcher", oplus);
        map.put("com.oppo.launcher", oplus);

        map.put(
            "com.miui.home",
            new LauncherProfile(
                "MIUI / HyperOS Launcher",
                new String[0],
                new String[0],
                "Settings -> Apps -> App lock -> Hidden apps"
            )
        );
        map.put(
            "com.google.android.apps.nexuslauncher",
            new LauncherProfile(
                "Pixel Launcher",
                new String[0],
                new String[0],
                "Home settings (or Private Space on Android 15+)"
            )
        );

        return Collections.unmodifiableMap(map);
    }

    private static final class TaskState {
        final String id;
        final String gameSlug;
        final String gameTitle;
        final String gameVersion;
        final String gameCover;
        final String gameEngine;
        final String gameDeveloper;
        final String platform;
        final String variant;
        final String host;
        final String url;
        final String cookieHeader;
        final String installDir;
        final long startedAt;

        volatile String stage;
        volatile String stageMessage;
        volatile int progress;
        volatile long downloadedBytes;
        volatile long totalBytes;
        volatile long speedBytesPerSec;
        volatile Long etaSeconds;
        volatile String fileName;
        volatile String archivePath;
        volatile String resolvedApkPath;
        volatile String resolvedPackageName;
        volatile String error;
        volatile Long finishedAt;

        final List<String> attemptsLog = new CopyOnWriteArrayList<>();
        final AtomicBoolean stopRequested = new AtomicBoolean(false);
        volatile String pendingStopStage = "paused";

        TaskState(
            String id,
            String gameSlug,
            String gameTitle,
            String gameVersion,
            String gameCover,
            String gameEngine,
            String gameDeveloper,
            String platform,
            String variant,
            String host,
            String url,
            String cookieHeader,
            String installDir,
            String fileName,
            long startedAt
        ) {
            this.id = id;
            this.gameSlug = gameSlug;
            this.gameTitle = gameTitle;
            this.gameVersion = gameVersion;
            this.gameCover = gameCover;
            this.gameEngine = gameEngine;
            this.gameDeveloper = gameDeveloper;
            this.platform = platform;
            this.variant = variant;
            this.host = host;
            this.url = url;
            this.cookieHeader = cookieHeader;
            this.installDir = installDir;
            this.fileName = fileName;
            this.startedAt = startedAt;
            this.stage = "queued";
            this.stageMessage = "Queued for download";
            this.progress = 0;
            this.downloadedBytes = 0L;
            this.totalBytes = 0L;
            this.speedBytesPerSec = 0L;
        }

        JSObject toTaskJson() {
            JSObject obj = new JSObject();
            obj.put("id", id);
            obj.put("gameSlug", gameSlug);
            obj.put("gameTitle", gameTitle);
            obj.put("gameVersion", gameVersion);
            obj.put("gameCover", gameCover);
            obj.put("gameEngine", gameEngine);
            obj.put("gameDeveloper", gameDeveloper);
            obj.put("platform", platform);
            obj.put("variant", variant);
            obj.put("host", host);
            obj.put("stage", stage);
            obj.put("stageMessage", stageMessage);
            obj.put("progress", progress);
            obj.put("downloadedBytes", downloadedBytes);
            obj.put("totalBytes", totalBytes);
            obj.put("speedBytesPerSec", speedBytesPerSec);
            if (etaSeconds != null) obj.put("etaSeconds", etaSeconds.longValue());
            if (fileName != null) obj.put("fileName", fileName);
            if (archivePath != null) obj.put("archivePath", archivePath);
            if (installDir != null) obj.put("installDir", installDir);
            obj.put("checksumVerified", "none");
            obj.put("canResume", "paused".equals(stage) || "failed".equals(stage));
            if (error != null) obj.put("error", error);
            JSArray logs = new JSArray();
            for (String line : attemptsLog) logs.put(line);
            obj.put("attemptsLog", logs);
            obj.put("startedAt", startedAt);
            if (finishedAt != null) obj.put("finishedAt", finishedAt.longValue());
            return obj;
        }

        JSONObject toPersistJson() throws Exception {
            JSONObject obj = new JSONObject();
            obj.put("id", id);
            obj.put("gameSlug", gameSlug);
            obj.put("gameTitle", gameTitle);
            obj.put("gameVersion", gameVersion);
            obj.put("gameCover", gameCover);
            obj.put("gameEngine", gameEngine);
            obj.put("gameDeveloper", gameDeveloper);
            obj.put("platform", platform);
            obj.put("variant", variant);
            obj.put("host", host);
            obj.put("url", url);
            obj.put("installDir", installDir);
            obj.put("startedAt", startedAt);
            obj.put("stage", stage);
            obj.put("stageMessage", stageMessage);
            obj.put("progress", progress);
            obj.put("downloadedBytes", downloadedBytes);
            obj.put("totalBytes", totalBytes);
            if (fileName != null) obj.put("fileName", fileName);
            if (archivePath != null) obj.put("archivePath", archivePath);
            if (resolvedApkPath != null) obj.put("resolvedApkPath", resolvedApkPath);
            if (resolvedPackageName != null) obj.put("resolvedPackageName", resolvedPackageName);
            if (error != null) obj.put("error", error);
            if (finishedAt != null) obj.put("finishedAt", finishedAt.longValue());
            return obj;
        }
    }

    private final CopyOnWriteArrayList<TaskState> tasks = new CopyOnWriteArrayList<>();
    private final Map<String, TaskState> byId = new ConcurrentHashMap<>();
    private final Map<Integer, String> pendingSessionSlugs = new ConcurrentHashMap<>();
    private final Map<Integer, String> pendingSessionApks = new ConcurrentHashMap<>();
    private final Set<String> runningIds = ConcurrentHashMap.newKeySet();
    private final ExecutorService executor = Executors.newFixedThreadPool(MAX_CONCURRENCY);
    private final Object stateLock = new Object();
    private volatile int configuredConcurrency = 2;
    private volatile long lastProgressBroadcastMs = 0L;
    private volatile boolean initialized = false;
    private BroadcastReceiver installReceiver;

    @Override
    public void load() {
        super.load();
        installReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                int sessionId = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1);
                int status = intent.getIntExtra(
                    PackageInstaller.EXTRA_STATUS,
                    PackageInstaller.STATUS_FAILURE
                );
                String slug = pendingSessionSlugs.getOrDefault(sessionId, "");
                String pkg = intent.getStringExtra(PackageInstaller.EXTRA_PACKAGE_NAME);
                String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);

                if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    Intent confirmIntent = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                    Activity act = getActivity();
                    if (confirmIntent != null && act != null) {
                        confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        act.startActivity(confirmIntent);
                        return;
                    }
                }

                pendingSessionSlugs.remove(sessionId);
                pendingSessionApks.remove(sessionId);

                JSObject payload = new JSObject();
                payload.put("ok", status == PackageInstaller.STATUS_SUCCESS);
                payload.put("status", status);
                payload.put("slug", slug);
                if (pkg != null) payload.put("packageName", pkg);
                if (msg != null) payload.put("message", msg);
                notifyListeners("installResult", payload);
            }
        };
        ContextCompat.registerReceiver(
            getContext(),
            installReceiver,
            new IntentFilter(ACTION_INSTALL_COMMIT),
            ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    @Override
    protected void handleOnDestroy() {
        if (installReceiver != null) {
            try {
                getContext().unregisterReceiver(installReceiver);
            } catch (Exception ignored) {
                // Already unregistered
            }
            installReceiver = null;
        }
        super.handleOnDestroy();
    }

    private File getDownloadsRoot() {
        File dir = new File(getContext().getFilesDir(), "lz_downloads");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private void ensureLoaded() {
        if (initialized) return;
        synchronized (stateLock) {
            if (initialized) return;
            File tasksFile = new File(getDownloadsRoot(), "tasks.json");
            if (tasksFile.isFile()) {
                try {
                    JSONArray arr = new JSONArray(readTextFile(tasksFile));
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject raw = arr.optJSONObject(i);
                        if (raw == null) continue;
                        String id = raw.optString("id", "");
                        String slug = sanitizeSlug(raw.optString("gameSlug", ""));
                        if (id.isEmpty() || slug.isEmpty()) continue;
                        String stage = raw.optString("stage", "paused");
                        if ("downloading".equals(stage) || "extracting".equals(stage) || "queued".equals(stage)) {
                            stage = "paused";
                        }
                        TaskState task = new TaskState(
                            id,
                            slug,
                            raw.optString("gameTitle", slug),
                            raw.optString("gameVersion", ""),
                            raw.optString("gameCover", ""),
                            raw.optString("gameEngine", ""),
                            raw.optString("gameDeveloper", ""),
                            raw.optString("platform", "android"),
                            raw.optString("variant", ""),
                            raw.optString("host", ""),
                            raw.optString("url", ""),
                            "",
                            raw.optString("installDir", new File(getDownloadsRoot(), slug).getAbsolutePath()),
                            raw.optString("fileName", slug + ".apk"),
                            raw.optLong("startedAt", System.currentTimeMillis())
                        );
                        task.stage = stage;
                        task.stageMessage = raw.optString("stageMessage", "");
                        task.progress = raw.optInt("progress", 0);
                        task.downloadedBytes = raw.optLong("downloadedBytes", 0L);
                        task.totalBytes = raw.optLong("totalBytes", 0L);
                        task.archivePath = raw.has("archivePath") ? raw.optString("archivePath", null) : null;
                        task.resolvedApkPath = raw.has("resolvedApkPath") ? raw.optString("resolvedApkPath", null) : null;
                        task.resolvedPackageName = raw.has("resolvedPackageName") ? raw.optString("resolvedPackageName", null) : null;
                        task.error = raw.has("error") ? raw.optString("error", null) : null;
                        if (raw.has("finishedAt")) task.finishedAt = raw.optLong("finishedAt");
                        tasks.add(task);
                        byId.put(id, task);
                    }
                } catch (Exception ignored) {
                    // Ignore corrupted history
                }
            }
            initialized = true;
        }
    }

    private void persistTasks() {
        synchronized (stateLock) {
            File root = getDownloadsRoot();
            JSONArray arr = new JSONArray();
            for (TaskState task : tasks) {
                try {
                    arr.put(task.toPersistJson());
                } catch (Exception ignored) {
                    // Skip entry
                }
            }
            File tmp = new File(root, "tasks.json.tmp");
            File target = new File(root, "tasks.json");
            try {
                writeBytes(tmp, arr.toString().getBytes(StandardCharsets.UTF_8));
                if (target.exists()) target.delete();
                tmp.renameTo(target);
            } catch (IOException ignored) {
                tmp.delete();
            }
        }
    }

    private JSArray tasksArrayJson() {
        JSArray arr = new JSArray();
        for (TaskState task : tasks) {
            arr.put(task.toTaskJson());
        }
        return arr;
    }

    private void broadcastTasks(boolean force) {
        long now = System.currentTimeMillis();
        if (!force && (now - lastProgressBroadcastMs) < PROGRESS_THROTTLE_MS) {
            return;
        }
        lastProgressBroadcastMs = now;
        JSObject payload = new JSObject();
        payload.put("tasks", tasksArrayJson());
        notifyListeners("downloadsUpdated", payload);
    }

    @PluginMethod
    public void startDownload(PluginCall call) {
        ensureLoaded();
        String slug = sanitizeSlug(call.getString("gameSlug", ""));
        String url = call.getString("url", "");
        if (slug.isEmpty() || url == null || !url.startsWith("https://")) {
            call.reject("Valid gameSlug and HTTPS download URL are required");
            return;
        }
        configuredConcurrency = Math.max(1, Math.min(MAX_CONCURRENCY, call.getInt("maxConcurrentDownloads", 2)));
        File gameDir = new File(getDownloadsRoot(), slug);
        gameDir.mkdirs();

        String rawName = call.getString("fileName", "");
        String safeName = sanitizeFileName(rawName, slug + ".apk");
        String taskId = "lz-" + slug + "-" + UUID.randomUUID().toString().substring(0, 8);

        TaskState task = new TaskState(
            taskId,
            slug,
            call.getString("gameTitle", slug),
            call.getString("gameVersion", ""),
            call.getString("gameCover", ""),
            call.getString("gameEngine", ""),
            call.getString("gameDeveloper", ""),
            call.getString("platform", "android"),
            call.getString("variant", ""),
            call.getString("host", ""),
            url,
            call.getString("cookieHeader", ""),
            gameDir.getAbsolutePath(),
            safeName,
            System.currentTimeMillis()
        );
        task.attemptsLog.add("Queued download from " + task.host);

        tasks.add(0, task);
        byId.put(taskId, task);
        persistTasks();
        broadcastTasks(true);
        pumpQueue();

        JSObject res = new JSObject();
        res.put("task", task.toTaskJson());
        call.resolve(res);
    }

    private void pumpQueue() {
        List<TaskState> toRun = new ArrayList<>();
        synchronized (stateLock) {
            for (TaskState task : tasks) {
                if (runningIds.size() >= configuredConcurrency) break;
                if ("queued".equals(task.stage) && runningIds.add(task.id)) {
                    task.stopRequested.set(false);
                    task.stage = "downloading";
                    task.stageMessage = "Downloading...";
                    task.error = null;
                    toRun.add(task);
                }
            }
        }
        if (!toRun.isEmpty()) {
            persistTasks();
            broadcastTasks(true);
            for (TaskState task : toRun) {
                executor.execute(() -> runTask(task));
            }
        }
    }

    private void runTask(TaskState task) {
        try {
            executeTask(task);
        } finally {
            runningIds.remove(task.id);
            persistTasks();
            broadcastTasks(true);
            pumpQueue();
        }
    }

    private void executeTask(TaskState task) {
        File gameDir = new File(task.installDir);
        gameDir.mkdirs();
        File targetFile = new File(gameDir, task.fileName);
        File partFile = new File(gameDir, task.fileName + ".part");
        long existingBytes = partFile.isFile() ? partFile.length() : 0L;
        task.downloadedBytes = existingBytes;

        HttpURLConnection conn = null;
        try {
            String ua = HelixSafeBrowserPlugin.getWebViewUserAgent(getContext());
            URL url = new URL(task.url);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", ua);
            String cookies = (task.cookieHeader != null && !task.cookieHeader.isEmpty())
                ? task.cookieHeader
                : HelixSafeBrowserPlugin.getCookieHeader(task.url);
            if (!cookies.isEmpty()) {
                conn.setRequestProperty("Cookie", cookies);
            }
            if (existingBytes > 0L) {
                conn.setRequestProperty("Range", "bytes=" + existingBytes + "-");
            }

            int code = conn.getResponseCode();
            boolean append = false;
            if (code == 206 && existingBytes > 0L) {
                append = true;
            } else if (code >= 200 && code < 300) {
                append = false;
                existingBytes = 0L;
                task.downloadedBytes = 0L;
            } else {
                throw new IOException("HTTP " + code);
            }

            String disposition = conn.getHeaderField("Content-Disposition");
            if (disposition != null && disposition.contains("filename")) {
                String parsed = extractFilenameFromDisposition(disposition);
                if (parsed != null && !parsed.isEmpty()) {
                    String nextSafe = sanitizeFileName(parsed, task.fileName);
                    if (!nextSafe.equals(task.fileName)) {
                        task.fileName = nextSafe;
                        File newTarget = new File(gameDir, nextSafe);
                        File newPart = new File(gameDir, nextSafe + ".part");
                        if (!append && partFile.isFile()) partFile.delete();
                        targetFile = newTarget;
                        partFile = newPart;
                    }
                }
            }

            long contentLen = conn.getContentLengthLong();
            if (contentLen > 0L) {
                task.totalBytes = append ? existingBytes + contentLen : contentLen;
            }

            long startedAt = System.currentTimeMillis();
            long sessionBytes = 0L;

            try (InputStream in = new BufferedInputStream(conn.getInputStream());
                 FileOutputStream out = new FileOutputStream(partFile, append)) {
                byte[] buf = new byte[32_768];
                int n;
                while ((n = in.read(buf)) != -1) {
                    if (task.stopRequested.get()) break;
                    out.write(buf, 0, n);
                    sessionBytes += n;
                    task.downloadedBytes += n;
                    long elapsedMs = Math.max(100L, System.currentTimeMillis() - startedAt);
                    long speed = (sessionBytes * 1000L) / elapsedMs;
                    task.speedBytesPerSec = speed;
                    if (task.totalBytes > 0L) {
                        task.progress = (int) Math.min(99L, (task.downloadedBytes * 100L) / task.totalBytes);
                        if (speed > 0L && task.totalBytes > task.downloadedBytes) {
                            task.etaSeconds = (task.totalBytes - task.downloadedBytes) / speed;
                        }
                    }
                    broadcastTasks(false);
                }
                out.getFD().sync();
            }

            if (task.stopRequested.get()) {
                task.speedBytesPerSec = 0L;
                task.etaSeconds = null;
                if ("cancelled".equals(task.pendingStopStage)) {
                    partFile.delete();
                    task.downloadedBytes = 0L;
                    task.stage = "cancelled";
                    task.stageMessage = "Cancelled";
                } else {
                    task.stage = "paused";
                    task.stageMessage = "Paused";
                }
                return;
            }

            if (targetFile.exists() && !targetFile.delete()) {
                throw new IOException("Unable to overwrite downloaded file");
            }
            if (!partFile.renameTo(targetFile)) {
                throw new IOException("Unable to finalize downloaded file");
            }
            task.archivePath = targetFile.getAbsolutePath();
            task.totalBytes = targetFile.length();
            task.downloadedBytes = targetFile.length();
            task.speedBytesPerSec = 0L;
            task.etaSeconds = null;

            String lowerName = targetFile.getName().toLowerCase(Locale.ROOT);
            List<File> foundApks = new ArrayList<>();
            if (lowerName.endsWith(".apk")) {
                foundApks.add(targetFile);
            } else if (lowerName.endsWith(".zip") || lowerName.endsWith(".apks") || lowerName.endsWith(".xapk")) {
                task.stage = "extracting";
                task.stageMessage = "Extracting Android package...";
                broadcastTasks(true);
                File extractDir = new File(gameDir, "extracted");
                deleteRecursive(extractDir);
                extractDir.mkdirs();
                extractZipSafely(targetFile, extractDir);
                collectApkFiles(extractDir, foundApks);
            }

            if (!foundApks.isEmpty()) {
                File primaryApk = pickPrimaryApk(foundApks);
                task.resolvedApkPath = primaryApk.getAbsolutePath();
                PackageInfo info = getArchiveInfo(primaryApk);
                if (info != null && info.packageName != null) {
                    task.resolvedPackageName = info.packageName;
                }
            }

            task.progress = 100;
            task.stage = "completed";
            task.finishedAt = System.currentTimeMillis();
            task.stageMessage = !foundApks.isEmpty()
                ? "Ready to install APK"
                : "Downloaded to app storage";
            task.attemptsLog.add(task.stageMessage);

            JSObject completedPayload = new JSObject();
            completedPayload.put("task", task.toTaskJson());
            if (task.resolvedApkPath != null) {
                completedPayload.put("apkPath", task.resolvedApkPath);
            }
            if (task.resolvedPackageName != null) {
                completedPayload.put("packageName", task.resolvedPackageName);
            }
            JSArray allApks = new JSArray();
            for (File apk : foundApks) allApks.put(apk.getAbsolutePath());
            completedPayload.put("apkPaths", allApks);
            notifyListeners("downloadCompleted", completedPayload);
        } catch (Exception ex) {
            task.speedBytesPerSec = 0L;
            task.etaSeconds = null;
            if (task.stopRequested.get()) {
                if ("cancelled".equals(task.pendingStopStage)) {
                    partFile.delete();
                    task.stage = "cancelled";
                    task.stageMessage = "Cancelled";
                } else {
                    task.stage = "paused";
                    task.stageMessage = "Paused";
                }
            } else {
                task.stage = "failed";
                task.error = ex.getMessage() != null ? ex.getMessage() : "Download failed";
                task.stageMessage = task.error;
                task.attemptsLog.add("Error: " + task.error);
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        String apkPath = call.getString("apkPath", "");
        String slug = sanitizeSlug(call.getString("slug", ""));
        if (apkPath == null || apkPath.isEmpty()) {
            call.reject("Missing apkPath");
            return;
        }
        List<File> apkFiles = new ArrayList<>();
        JSArray splitArr = call.getArray("apkPaths");
        if (splitArr != null && splitArr.length() > 0) {
            for (int i = 0; i < splitArr.length(); i++) {
                String p = splitArr.optString(i, "");
                if (!p.isEmpty()) {
                    File f = new File(p);
                    if (isUnderDownloadsRoot(f) && f.isFile()) apkFiles.add(f);
                }
            }
        }
        if (apkFiles.isEmpty()) {
            File f = new File(apkPath);
            if (!isUnderDownloadsRoot(f) || !f.isFile()) {
                call.reject("APK file not found inside sandbox storage");
                return;
            }
            apkFiles.add(f);
        }

        File primary = pickPrimaryApk(apkFiles);
        PackageInfo pkgInfo = getArchiveInfo(primary);
        String pkgName = pkgInfo != null ? pkgInfo.packageName : null;
        String verName = pkgInfo != null && pkgInfo.versionName != null ? pkgInfo.versionName : "";

        Activity activity = getActivity();
        PackageManager pm = getContext().getPackageManager();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !pm.canRequestPackageInstalls()) {
            if (activity != null) {
                Intent permIntent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.runOnUiThread(() -> activity.startActivity(permIntent));
            }
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("needsPermission", true);
            if (pkgName != null) res.put("packageName", pkgName);
            res.put("versionName", verName);
            res.put("apkPath", primary.getAbsolutePath());
            call.resolve(res);
            return;
        }

        try {
            if (apkFiles.size() == 1) {
                launchFileProviderApkInstall(primary);
                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("needsPermission", false);
                res.put("pendingUserAction", true);
                if (pkgName != null) res.put("packageName", pkgName);
                res.put("versionName", verName);
                call.resolve(res);
                return;
            }

            PackageInstaller installer = pm.getPackageInstaller();
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(
                PackageInstaller.SessionParams.MODE_FULL_INSTALL
            );
            if (pkgName != null) {
                params.setAppPackageName(pkgName);
            }
            int sessionId = installer.createSession(params);
            pendingSessionSlugs.put(sessionId, slug);
            pendingSessionApks.put(sessionId, primary.getAbsolutePath());

            byte[] buf = new byte[65_536];
            try (PackageInstaller.Session session = installer.openSession(sessionId)) {
                int idx = 0;
                for (File part : apkFiles) {
                    String splitName = "split_" + idx + ".apk";
                    idx++;
                    try (InputStream in = new BufferedInputStream(new FileInputStream(part));
                         OutputStream out = session.openWrite(splitName, 0, part.length())) {
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            out.write(buf, 0, n);
                        }
                        session.fsync(out);
                    }
                }
                Intent callbackIntent = new Intent(ACTION_INSTALL_COMMIT);
                callbackIntent.setPackage(getContext().getPackageName());
                int flags = PendingIntent.FLAG_UPDATE_CURRENT
                    | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
                PendingIntent pendingIntent = PendingIntent.getBroadcast(
                    getContext(),
                    sessionId,
                    callbackIntent,
                    flags
                );
                session.commit(pendingIntent.getIntentSender());
            }

            JSObject res = new JSObject();
            res.put("ok", true);
            res.put("needsPermission", false);
            res.put("pendingUserAction", true);
            if (pkgName != null) res.put("packageName", pkgName);
            res.put("versionName", verName);
            call.resolve(res);
        } catch (Exception ex) {
            try {
                launchFileProviderApkInstall(primary);
                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("needsPermission", false);
                res.put("pendingUserAction", true);
                if (pkgName != null) res.put("packageName", pkgName);
                res.put("versionName", verName);
                call.resolve(res);
            } catch (Exception fallbackEx) {
                call.reject("Unable to launch Android installer: " + ex.getMessage(), ex);
            }
        }
    }

    private void launchFileProviderApkInstall(File apkFile) {
        Activity activity = getActivity();
        if (activity == null) return;
        Uri contentUri = FileProvider.getUriForFile(
            activity,
            activity.getPackageName() + ".fileprovider",
            apkFile
        );
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(contentUri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        activity.runOnUiThread(() -> activity.startActivity(intent));
    }

    @PluginMethod
    public void isInstalled(PluginCall call) {
        String pkg = call.getString("packageName", "");
        boolean installed = false;
        if (pkg != null && !pkg.isEmpty()) {
            try {
                PackageManager pm = getContext().getPackageManager();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(0));
                } else {
                    pm.getPackageInfo(pkg, 0);
                }
                installed = true;
            } catch (PackageManager.NameNotFoundException ignored) {
                installed = false;
            }
        }
        JSObject res = new JSObject();
        res.put("installed", installed);
        call.resolve(res);
    }

    @PluginMethod
    public void launchPackage(PluginCall call) {
        String pkg = call.getString("packageName", "");
        JSObject res = new JSObject();
        if (pkg == null || pkg.isEmpty()) {
            res.put("ok", false);
            res.put("error", "Missing packageName");
            call.resolve(res);
            return;
        }
        PackageManager pm = getContext().getPackageManager();
        Intent launch = pm.getLaunchIntentForPackage(pkg);
        if (launch == null) {
            res.put("ok", false);
            res.put("error", "Game package is not installed on this device.");
            call.resolve(res);
            return;
        }
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> activity.startActivity(launch));
        } else {
            getContext().startActivity(launch);
        }
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void uninstallPackage(PluginCall call) {
        String pkg = call.getString("packageName", "");
        String slug = sanitizeSlug(call.getString("slug", ""));
        boolean deleteFiles = Boolean.TRUE.equals(call.getBoolean("deleteFiles", false));
        if (deleteFiles && !slug.isEmpty()) {
            deleteRecursive(new File(getDownloadsRoot(), slug));
        }
        if (pkg != null && !pkg.isEmpty()) {
            Activity activity = getActivity();
            Intent intent = new Intent(Intent.ACTION_DELETE, Uri.parse("package:" + pkg));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (activity != null) {
                activity.runOnUiThread(() -> activity.startActivity(intent));
            }
        }
        call.resolve();
    }

    private static final String[] HIDDEN_ACTIVITY_KEYWORDS = {
        "hiddenapp",
        "hideapp",
        "hidelist",
        "apphide",
    };

    private static final String[] SETTINGS_ACTIVITY_KEYWORDS = {
        "settingsactivity",
        "preferencesactivity",
        "preferenceactivity",
    };

    private String resolveActiveHomePackage(PackageManager pm) {
        Intent homeIntent = new Intent(Intent.ACTION_MAIN);
        homeIntent.addCategory(Intent.CATEGORY_HOME);
        ResolveInfo homeResolve = pm.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY);
        if (homeResolve == null || homeResolve.activityInfo == null) {
            return "";
        }
        String pkg = homeResolve.activityInfo.packageName;
        if (pkg == null || pkg.isEmpty() || "android".equals(pkg)) {
            return "";
        }
        return pkg;
    }

    private String getApplicationDisplayName(PackageManager pm, String pkg) {
        if (pkg == null || pkg.isEmpty()) return "";
        try {
            ApplicationInfo appInfo = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? pm.getApplicationInfo(pkg, PackageManager.ApplicationInfoFlags.of(0))
                : pm.getApplicationInfo(pkg, 0);
            CharSequence label = pm.getApplicationLabel(appInfo);
            if (label != null && label.length() > 0) {
                return label.toString();
            }
        } catch (PackageManager.NameNotFoundException ignored) {
            // Fall through to package name.
        }
        return pkg;
    }

    private boolean isExportedPublicActivity(PackageManager pm, String pkg, String className) {
        try {
            ComponentName cn = new ComponentName(pkg, className);
            ActivityInfo info = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? pm.getActivityInfo(cn, PackageManager.ComponentInfoFlags.of(0))
                : pm.getActivityInfo(cn, 0);
            return info != null && info.exported && info.enabled && info.permission == null;
        } catch (PackageManager.NameNotFoundException | SecurityException ignored) {
            return false;
        }
    }

    private String findExportedActivityByName(
        PackageManager pm,
        String pkg,
        String[] keywords,
        boolean excludeLauncherHome
    ) {
        try {
            PackageInfo pkgInfo = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(PackageManager.GET_ACTIVITIES))
                : pm.getPackageInfo(pkg, PackageManager.GET_ACTIVITIES);
            if (pkgInfo == null || pkgInfo.activities == null) return null;
            for (ActivityInfo ai : pkgInfo.activities) {
                if (ai == null || !ai.exported || !ai.enabled || ai.permission != null || ai.name == null) {
                    continue;
                }
                int dot = ai.name.lastIndexOf('.');
                String simpleName = (dot >= 0 ? ai.name.substring(dot + 1) : ai.name).toLowerCase(Locale.ROOT);
                if (excludeLauncherHome && (simpleName.endsWith("launcher") || simpleName.endsWith("homeactivity"))) {
                    continue;
                }
                for (String kw : keywords) {
                    if (simpleName.contains(kw)) {
                        return ai.name;
                    }
                }
            }
        } catch (PackageManager.NameNotFoundException | SecurityException ignored) {
            // Launcher package may not expose activities or may lack visibility.
        }
        return null;
    }

    private boolean tryStartExportedIntent(PackageManager pm, Intent intent, boolean enforcePublicExported) {
        ResolveInfo resolved = pm.resolveActivity(intent, 0);
        if (resolved == null || resolved.activityInfo == null) {
            return false;
        }
        if (enforcePublicExported) {
            ActivityInfo ai = resolved.activityInfo;
            if (!ai.exported || !ai.enabled || ai.permission != null) {
                return false;
            }
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            return true;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private JSObject resolveLauncherSummary(PackageManager pm) {
        String homePkg = resolveActiveHomePackage(pm);
        LauncherProfile profile = homePkg.isEmpty() ? null : KNOWN_LAUNCHERS.get(homePkg);
        String displayName = profile != null
            ? profile.displayName
            : (homePkg.isEmpty() ? "System Launcher" : getApplicationDisplayName(pm, homePkg));
        String hint = profile != null
            ? profile.hint
            : "Open your launcher settings -> App drawer -> Hidden apps";
        JSObject info = new JSObject();
        info.put("packageName", homePkg);
        info.put("name", displayName);
        info.put("known", profile != null);
        info.put("hint", hint);
        return info;
    }

    @PluginMethod
    public void getActiveLauncher(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        call.resolve(resolveLauncherSummary(pm));
    }

    @PluginMethod
    public void openHiddenAppsMenu(PluginCall call) {
        String targetPackage = call.getString("packageName", "");
        PackageManager pm = getContext().getPackageManager();
        String homePkg = resolveActiveHomePackage(pm);
        LauncherProfile profile = homePkg.isEmpty() ? null : KNOWN_LAUNCHERS.get(homePkg);
        JSObject summary = resolveLauncherSummary(pm);
        String launcherName = summary.getString("name", "System Launcher");
        String hint = summary.getString("hint", "");

        JSObject res = new JSObject();
        res.put("launcherName", launcherName);
        res.put("launcherPackage", homePkg);
        res.put("hint", hint);

        if (!homePkg.isEmpty()) {
            // Tier 1: Curated exported Hidden Apps activities for the active launcher.
            if (profile != null) {
                for (String cls : profile.hiddenAppsActivities) {
                    if (isExportedPublicActivity(pm, homePkg, cls)) {
                        Intent direct = new Intent();
                        direct.setComponent(new ComponentName(homePkg, cls));
                        if (tryStartExportedIntent(pm, direct, true)) {
                            res.put("opened", true);
                            res.put("target", "launcher-hidden-apps:" + homePkg + "/" + cls);
                            call.resolve(res);
                            return;
                        }
                    }
                }
            }

            // Tier 2: Dynamic exported Hidden Apps activity discovery on the active launcher.
            String discoveredHidden = findExportedActivityByName(pm, homePkg, HIDDEN_ACTIVITY_KEYWORDS, false);
            if (discoveredHidden != null) {
                Intent discoveredIntent = new Intent();
                discoveredIntent.setComponent(new ComponentName(homePkg, discoveredHidden));
                if (tryStartExportedIntent(pm, discoveredIntent, true)) {
                    res.put("opened", true);
                    res.put("target", "discovered-hidden-apps:" + homePkg + "/" + discoveredHidden);
                    call.resolve(res);
                    return;
                }
            }

            // Tier 3: Standard Android application preferences scoped to the active launcher.
            Intent prefsIntent = new Intent(Intent.ACTION_APPLICATION_PREFERENCES);
            prefsIntent.setPackage(homePkg);
            if (tryStartExportedIntent(pm, prefsIntent, true)) {
                res.put("opened", true);
                res.put("target", "home-launcher-preferences:" + homePkg);
                call.resolve(res);
                return;
            }

            // Tier 4: Curated or discovered launcher Settings activity (then follow on-screen hint).
            if (profile != null) {
                for (String cls : profile.settingsActivities) {
                    if (isExportedPublicActivity(pm, homePkg, cls)) {
                        Intent settingsAct = new Intent();
                        settingsAct.setComponent(new ComponentName(homePkg, cls));
                        if (tryStartExportedIntent(pm, settingsAct, true)) {
                            res.put("opened", true);
                            res.put("target", "launcher-settings:" + homePkg + "/" + cls);
                            call.resolve(res);
                            return;
                        }
                    }
                }
            }

            String discoveredSettings = findExportedActivityByName(pm, homePkg, SETTINGS_ACTIVITY_KEYWORDS, true);
            if (discoveredSettings != null) {
                Intent settingsIntent = new Intent();
                settingsIntent.setComponent(new ComponentName(homePkg, discoveredSettings));
                if (tryStartExportedIntent(pm, settingsIntent, true)) {
                    res.put("opened", true);
                    res.put("target", "discovered-settings:" + homePkg + "/" + discoveredSettings);
                    call.resolve(res);
                    return;
                }
            }
        }

        // Tier 5: Android Home Settings.
        Intent homeSettings = new Intent(Settings.ACTION_HOME_SETTINGS);
        if (tryStartExportedIntent(pm, homeSettings, false)) {
            res.put("opened", true);
            res.put("target", "android-home-settings");
            call.resolve(res);
            return;
        }

        // Tier 6: Installed app details screen if a package was supplied.
        if (targetPackage != null && !targetPackage.isEmpty()) {
            Intent details = new Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + targetPackage)
            );
            if (tryStartExportedIntent(pm, details, false)) {
                res.put("opened", true);
                res.put("target", "app-details:" + targetPackage);
                call.resolve(res);
                return;
            }
        }

        res.put("opened", false);
        res.put("target", "unavailable");
        call.resolve(res);
    }

    @PluginMethod
    public void listDownloads(PluginCall call) {
        ensureLoaded();
        JSObject res = new JSObject();
        res.put("tasks", tasksArrayJson());
        call.resolve(res);
    }

    @PluginMethod
    public void pauseDownload(PluginCall call) {
        ensureLoaded();
        TaskState task = byId.get(call.getString("taskId", ""));
        if (task != null) {
            if ("queued".equals(task.stage)) {
                task.stage = "paused";
                task.stageMessage = "Paused";
                persistTasks();
                broadcastTasks(true);
            } else if ("downloading".equals(task.stage)) {
                task.pendingStopStage = "paused";
                task.stopRequested.set(true);
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void resumeDownload(PluginCall call) {
        ensureLoaded();
        TaskState task = byId.get(call.getString("taskId", ""));
        if (task != null && ("paused".equals(task.stage) || "failed".equals(task.stage))) {
            task.stage = "queued";
            task.stageMessage = "Resuming...";
            task.error = null;
            persistTasks();
            broadcastTasks(true);
            pumpQueue();
        }
        call.resolve();
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        ensureLoaded();
        TaskState task = byId.get(call.getString("taskId", ""));
        if (task != null) {
            if ("queued".equals(task.stage) || "paused".equals(task.stage)) {
                new File(task.installDir, task.fileName + ".part").delete();
                task.stage = "cancelled";
                task.stageMessage = "Cancelled";
                task.downloadedBytes = 0L;
                persistTasks();
                broadcastTasks(true);
            } else if ("downloading".equals(task.stage)) {
                task.pendingStopStage = "cancelled";
                task.stopRequested.set(true);
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void removeDownload(PluginCall call) {
        ensureLoaded();
        TaskState task = byId.remove(call.getString("taskId", ""));
        if (task != null) {
            task.pendingStopStage = "cancelled";
            task.stopRequested.set(true);
            tasks.remove(task);
            persistTasks();
            broadcastTasks(true);
        }
        call.resolve();
    }

    @PluginMethod
    public void clearCompleted(PluginCall call) {
        ensureLoaded();
        tasks.removeIf(task -> {
            String st = task.stage;
            boolean done = "completed".equals(st) || "failed".equals(st) || "cancelled".equals(st);
            if (done) byId.remove(task.id);
            return done;
        });
        persistTasks();
        broadcastTasks(true);
        call.resolve();
    }

    @PluginMethod
    public void reorderDownload(PluginCall call) {
        ensureLoaded();
        String id = call.getString("taskId", "");
        String dir = call.getString("direction", "up");
        synchronized (stateLock) {
            int idx = -1;
            for (int i = 0; i < tasks.size(); i++) {
                if (tasks.get(i).id.equals(id)) {
                    idx = i;
                    break;
                }
            }
            if (idx >= 0) {
                int targetIdx = "up".equals(dir) ? idx - 1 : idx + 1;
                if (targetIdx >= 0 && targetIdx < tasks.size()) {
                    TaskState cur = tasks.get(idx);
                    tasks.set(idx, tasks.get(targetIdx));
                    tasks.set(targetIdx, cur);
                    persistTasks();
                    broadcastTasks(true);
                }
            }
        }
        call.resolve();
    }

    private boolean isUnderDownloadsRoot(File target) {
        try {
            String root = getDownloadsRoot().getCanonicalPath() + File.separator;
            return target.getCanonicalPath().startsWith(root);
        } catch (IOException ex) {
            return false;
        }
    }

    private PackageInfo getArchiveInfo(File apkFile) {
        PackageManager pm = getContext().getPackageManager();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return pm.getPackageArchiveInfo(
                apkFile.getAbsolutePath(),
                PackageManager.PackageInfoFlags.of(0)
            );
        }
        return pm.getPackageArchiveInfo(apkFile.getAbsolutePath(), 0);
    }

    private static void extractZipSafely(File archive, File destDir) throws IOException {
        String canonicalDest = destDir.getCanonicalPath() + File.separator;
        byte[] buf = new byte[32_768];
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(archive)))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                File outFile = new File(destDir, entry.getName());
                if (!outFile.getCanonicalPath().startsWith(canonicalDest)) {
                    throw new IOException("Blocked unsafe zip entry path: " + entry.getName());
                }
                if (entry.isDirectory()) {
                    outFile.mkdirs();
                } else {
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.exists()) parent.mkdirs();
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        int n;
                        while ((n = zis.read(buf)) != -1) {
                            fos.write(buf, 0, n);
                        }
                    }
                }
                zis.closeEntry();
            }
        }
    }

    private static void collectApkFiles(File dir, List<File> out) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isDirectory()) {
                collectApkFiles(f, out);
            } else if (f.getName().toLowerCase(Locale.ROOT).endsWith(".apk")) {
                out.add(f);
            }
        }
    }

    private static File pickPrimaryApk(List<File> apks) {
        for (File f : apks) {
            if ("base.apk".equalsIgnoreCase(f.getName())) return f;
        }
        Collections.sort(apks, (a, b) -> Long.compare(b.length(), a.length()));
        return apks.get(0);
    }

    private static String extractFilenameFromDisposition(String header) {
        String lower = header.toLowerCase(Locale.ROOT);
        int idx = lower.indexOf("filename=");
        if (idx < 0) return null;
        String raw = header.substring(idx + 9).trim();
        if (raw.startsWith("\"")) {
            int end = raw.indexOf('"', 1);
            if (end > 1) raw = raw.substring(1, end);
        } else {
            int semi = raw.indexOf(';');
            if (semi > 0) raw = raw.substring(0, semi);
        }
        return raw.trim();
    }

    private static String sanitizeSlug(String raw) {
        if (raw == null) return "";
        return raw.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9_-]", "");
    }

    private static String sanitizeFileName(String raw, String fallback) {
        if (raw == null || raw.isEmpty()) return fallback;
        String base = raw.replace('\\', '/');
        int slash = base.lastIndexOf('/');
        if (slash >= 0) base = base.substring(slash + 1);
        base = base.replaceAll("[^A-Za-z0-9._-]", "_");
        if (base.isEmpty() || base.equals(".") || base.equals("..")) return fallback;
        return base;
    }

    private static void writeBytes(File file, byte[] bytes) throws IOException {
        File parent = file.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();
        try (FileOutputStream fos = new FileOutputStream(file)) {
            fos.write(bytes);
        }
    }

    private static String readTextFile(File file) throws IOException {
        try (FileInputStream fis = new FileInputStream(file);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = fis.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }

    private static void deleteRecursive(File target) {
        if (target == null || !target.exists()) return;
        File[] children = target.listFiles();
        if (children != null) {
            for (File child : children) {
                deleteRecursive(child);
            }
        }
        target.delete();
    }
}
