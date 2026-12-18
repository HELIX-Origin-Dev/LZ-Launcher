#!/usr/bin/env node
/**
 * Build and sync the standalone Android (Capacitor) app.
 *
 * Phases:
 *   1. Build the Vite production renderer bundle (`dist/`).
 *   2. Sync web assets and native plugins into `android/` via Capacitor CLI.
 *   3. Optionally invoke Gradle (`--apk` / `--aab`, debug or `--release`).
 *
 * Usage:
 *   node scripts/build/android.mjs [--sync-only] [--apk] [--aab] [--release] [--dry-run]
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  DRY_RUN,
  IS_WIN,
  ROOT_DIR,
  announceMode,
  exists,
  fail,
  fromRoot,
  log,
  parseFlag,
  run,
  runPhaseScript,
  timed,
} from '../_common.mjs';

const SCOPE = 'build:android';

function findJavaBinary() {
  const exe = IS_WIN ? 'java.exe' : 'java';
  if (process.env.JAVA_HOME) {
    const candidate = path.join(process.env.JAVA_HOME, 'bin', exe);
    if (fs.existsSync(candidate)) return candidate;
  }
  const probe = spawnSync(IS_WIN ? 'where' : 'which', ['java'], {
    encoding: 'utf8',
    shell: false,
  });
  if (probe.status === 0 && probe.stdout.trim()) {
    return probe.stdout.trim().split(/\r?\n/)[0];
  }
  return null;
}

function findAndroidSdk() {
  const candidates = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

async function main() {
  const syncOnly = Boolean(parseFlag('sync-only', false));
  const wantApk = Boolean(parseFlag('apk', false));
  const wantAab = Boolean(parseFlag('aab', false));
  const release = Boolean(parseFlag('release', false));

  const androidDir = fromRoot('android');
  const capCli = fromRoot('node_modules', '@capacitor', 'cli', 'bin', 'capacitor');

  log.section(SCOPE, 'Android Capacitor build');
  log.step(SCOPE, `mode: ${syncOnly ? 'sync-only' : wantAab ? 'aab' : wantApk ? 'apk' : 'sync-only'}`);
  log.step(SCOPE, `variant: ${release ? 'release' : 'debug'}`);
  announceMode(SCOPE);

  if (!exists(capCli)) {
    throw new Error('Capacitor CLI not found in node_modules. Run `npm install` first.');
  }
  if (!exists(androidDir)) {
    throw new Error('android/ project directory is missing. Run `npx cap add android` first.');
  }

  await runPhaseScript('scripts/build/renderer.mjs');

  await timed(SCOPE, 'sync web assets & native plugins (cap sync android)', async () => {
    await run(process.execPath, [capCli, 'sync', 'android'], { cwd: ROOT_DIR });
  });

  if (syncOnly || (!wantApk && !wantAab)) {
    log.ok(SCOPE, 'Android web assets and plugins synced');
    return;
  }

  const javaBin = findJavaBinary();
  if (!javaBin) {
    throw new Error(
      'JDK not found (`JAVA_HOME` unset or `java` missing from PATH). Install JDK 21+ and set `JAVA_HOME` before building APK/AAB.'
    );
  }
  const androidSdk = findAndroidSdk();
  if (!androidSdk) {
    throw new Error(
      'Android SDK not found (`ANDROID_HOME` and `ANDROID_SDK_ROOT` are unset or missing). Install Android SDK command-line tools and set `ANDROID_HOME`.'
    );
  }

  const gradleTask = wantAab
    ? release
      ? 'bundleRelease'
      : 'bundleDebug'
    : release
      ? 'assembleRelease'
      : 'assembleDebug';

  const gradlew = IS_WIN ? 'cmd.exe' : './gradlew';
  const gradleArgs = IS_WIN ? ['/d', '/c', 'gradlew.bat', gradleTask] : [gradleTask];

  if (!IS_WIN && !DRY_RUN) {
    const gradlewPath = path.join(androidDir, 'gradlew');
    if (fs.existsSync(gradlewPath)) {
      fs.chmodSync(gradlewPath, 0o755);
    }
  }

  await timed(SCOPE, `Gradle ${gradleTask}`, async () => {
    await run(gradlew, gradleArgs, {
      cwd: androidDir,
      env: {
        ANDROID_HOME: androidSdk,
        ANDROID_SDK_ROOT: androidSdk,
      },
    });
  });

  if (!DRY_RUN) {
    if (wantApk) {
      const apkDir = path.join(androidDir, 'app', 'build', 'outputs', 'apk');
      const candidates = release
        ? [
            path.join(apkDir, 'release', 'app-release.apk'),
            path.join(apkDir, 'release', 'app-release-unsigned.apk'),
          ]
        : [path.join(apkDir, 'debug', 'app-debug.apk')];
      const builtApk = candidates.find((p) => fs.existsSync(p));
      if (!builtApk) {
        throw new Error(`APK output not found under ${apkDir}`);
      }
      const outDir = fromRoot('build', 'app');
      fs.mkdirSync(outDir, { recursive: true });
      const destApk = path.join(outDir, 'lz-launcher-android.apk');
      fs.copyFileSync(builtApk, destApk);
      const sizeBytes = fs.statSync(destApk).size;
      log.ok(SCOPE, `Android APK ready: build/app/lz-launcher-android.apk (${sizeBytes} bytes)`);
    } else {
      log.ok(SCOPE, `Android ${gradleTask} completed`);
    }
  }
}

main().catch(fail(SCOPE));
