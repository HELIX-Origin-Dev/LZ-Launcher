import type { App, BrowserWindow, Session } from 'electron';

const hardenedSessions = new WeakSet<Session>();

/**
 * Denies all sensitive browser/device permissions (camera, microphone, geolocation,
 * USB, HID, Serial, clipboard, notifications, display-capture) on an Electron session.
 */
export function hardenSessionPermissions(ses: Session): void {
  if (hardenedSessions.has(ses)) return;
  hardenedSessions.add(ses);

  ses.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });

  ses.setPermissionCheckHandler(() => false);

  if (typeof ses.setDevicePermissionHandler === 'function') {
    ses.setDevicePermissionHandler(() => false);
  }
}

/**
 * Global WebContents guard applied to every window/session in the app:
 * prevents any renderer or embedded page from attaching `<webview>` tags.
 */
export function installGlobalWebContentsSecurity(app: App): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => {
      event.preventDefault();
    });
  });
}

/**
 * Locks the primary launcher window strictly to local app origins so no script
 * or clicked link can hijack the main BrowserWindow to a remote origin.
 */
export function lockMainWindowNavigation(win: BrowserWindow, devServerUrl?: string): void {
  let devOrigin = '';
  if (devServerUrl) {
    try {
      devOrigin = new URL(devServerUrl).origin;
    } catch {
      devOrigin = '';
    }
  }

  win.webContents.on('will-navigate', (event, targetUrl) => {
    try {
      const parsed = new URL(targetUrl);
      if (parsed.protocol === 'file:') return;
      if (devOrigin && parsed.origin === devOrigin) return;
      event.preventDefault();
    } catch {
      event.preventDefault();
    }
  });
}

/**
 * Strict URL validation before passing a URL to OS `shell.openExternal` or an in-app web window.
 * Rejects dangerous protocols such as `file:`, `javascript:`, `smb:`, `ms-msdt:`, etc.
 */
export function isSafeExternalHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
