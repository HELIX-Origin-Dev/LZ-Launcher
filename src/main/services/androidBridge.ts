/**
 * Android APK sideloading (ADB) is a deferred rebuild section
 * (approved scope). This seam always reports unavailable so the
 * launcher falls back to revealing the APK in the file manager.
 */
export async function installApkViaAdb(_apkPath: string): Promise<{ ok: boolean; message: string }> {
  return {
    ok: false,
    message: 'Android APK install (ADB) is not available yet in this build.',
  };
}
