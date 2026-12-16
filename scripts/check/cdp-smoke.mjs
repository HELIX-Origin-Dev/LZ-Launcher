#!/usr/bin/env node
/**
 * CDP smoke driver — launches the built app (or a packaged exe) with
 * `--remote-debugging-port` and an isolated data root, drives the renderer
 * over the Chrome DevTools Protocol, runs scenario assertions, and captures
 * a screenshot. Local verification only (needs a display); not part of CI.
 *
 * Usage:
 *   node scripts/check/cdp-smoke.mjs [--entry=<path to dist-electron/main/index.js>]
 *                                     [--exe=<path to packaged exe>]
 *                                     [--port=9223] [--screenshot=<path>]
 *                                     [--dry-run]
 *   npm run check:cdp
 *
 * Defaults: entry `dist-electron/main/index.js`, port 9223,
 * screenshot `build/cdp-smoke.png`. The data root is a fresh temp dir
 * (via LZ_DATA_ROOT) removed afterwards; the app process tree is killed.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT_DIR, DRY_RUN, announceMode, parseFlag, log, fail, killTree } from '../_common.mjs';

const SCOPE = 'cdp-smoke';
const ENTRY = parseFlag('entry', path.join(ROOT_DIR, 'dist-electron', 'main', 'index.js'));
const EXE = parseFlag('exe', '');
const PORT = Number(parseFlag('port', '9223'));
const SCREENSHOT = parseFlag('screenshot', path.join(ROOT_DIR, 'build', 'cdp-smoke.png'));
const DATA_ENV = 'LZ_DATA_ROOT';
const DATA_ROOT = path.join(os.tmpdir(), `cdp-smoke-lz-${Date.now()}`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForPageTarget(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      if (res.ok) {
        const targets = await res.json();
        const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page;
      }
    } catch {
      // not up yet
    }
    await sleep(250);
  }
  throw new Error('CDP target never appeared');
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (!msg.id || !this.pending.has(msg.id)) return;
      const { resolve, reject } = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    });
  }
  call(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const result = await this.call('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text || 'evaluation failed');
    }
    return result.result.value;
  }
}

async function waitFor(cdp, expression, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await cdp.evaluate(expression)) return;
    } catch {
      // page may be navigating; keep polling
    }
    await sleep(300);
  }
  throw new Error(`timed out waiting for: ${label}`);
}

const failures = [];
function check(condition, label) {
  if (condition) log.ok(SCOPE, label);
  else {
    failures.push(label);
    log.error(SCOPE, `FAIL: ${label}`);
  }
}

async function scenario(cdp) {
  // Phase 3a shell: window renders with sidebar + Dashboard, brand
  // and caption controls present, preload bridge answers app info.
  // Per-page scenarios extend with their chunks (3b+).
  await waitFor(cdp, `document.querySelector('h1')?.textContent?.includes('Dashboard') === true`, 'dashboard heading');
  check(true, 'dashboard rendered');

  const brand = await cdp.evaluate(`document.querySelector('header')?.textContent?.includes('LZ Launcher') === true`);
  check(brand === true, 'titlebar brand present');

  const navLabels = await cdp.evaluate(
    `[...document.querySelectorAll('nav button')].map((b) => b.getAttribute('aria-label'))`
  );
  check(
    Array.isArray(navLabels) && navLabels.includes('Dashboard') && navLabels.includes('Catalog'),
    'dock nav present'
  );

  const info = await cdp.evaluate(`window.desktop?.app.getInfo().then((i) => ({ name: i.name, version: i.version, platform: i.platform })) || null`);
  log.info(SCOPE, `app info: ${JSON.stringify(info)}`);
  check(info?.name === 'LZ Launcher', 'bridge app info name');
  check(typeof info?.version === 'string' && info.version.length > 0, 'bridge app info version');

  // Phase 2 service surface: every bridge group answers without a
  // renderer reload. Storefront fetching is exercised by the parser
  // fixture lane instead (no network dependency in this smoke).
  const services = await cdp.evaluate(
    `(async () => {
       const d = window.desktop;
       if (!d) return null;
       const [settings, downloads, library, auth, hostOS, vault, sevenzip, adblock] = await Promise.all([
         d.settings.get().then((v) => ({ ok: true, keys: Object.keys(v).length })).catch((e) => ({ ok: false, error: String(e) })),
         d.downloads.list().then((v) => ({ ok: true, count: v.length })).catch((e) => ({ ok: false, error: String(e) })),
         d.library.list().then((v) => ({ ok: true, count: v.length })).catch((e) => ({ ok: false, error: String(e) })),
         d.auth.getState().then((v) => ({ ok: true, authed: v.isAuthenticated })).catch((e) => ({ ok: false, error: String(e) })),
         d.system.getHostOS().then((v) => ({ ok: true, hostOS: v })).catch((e) => ({ ok: false, error: String(e) })),
         d.vault.getSummary().then((v) => ({ ok: true, hosts: Object.keys(v.configuredHosts || {}).length })).catch((e) => ({ ok: false, error: String(e) })),
         d.sevenzip.getStatus().then((v) => ({ ok: true, available: v.available })).catch((e) => ({ ok: false, error: String(e) })),
         d.adblock.getStats().then((v) => ({ ok: true, enabled: v.enabled })).catch((e) => ({ ok: false, error: String(e) })),
       ]);
       return { settings, downloads, library, auth, hostOS, vault, sevenzip, adblock };
     })()`
  );
  log.info(SCOPE, `services: ${JSON.stringify(services)}`);
  check(services?.settings?.ok === true && services.settings.keys > 5, 'bridge settings.get');
  check(services?.downloads?.ok === true, 'bridge downloads.list');
  check(services?.library?.ok === true, 'bridge library.list');
  check(services?.auth?.ok === true && services.auth.authed === false, 'bridge auth.getState (guest)');
  check(services?.hostOS?.ok === true && typeof services.hostOS.hostOS === 'string', 'bridge system.getHostOS');
  check(services?.vault?.ok === true, 'bridge vault.getSummary');
  check(services?.sevenzip?.ok === true, 'bridge sevenzip.getStatus');
  check(services?.adblock?.ok === true, 'bridge adblock.getStats');

  // Phase 3b Catalog: navigate via the sidebar and confirm the live
  // catalog renders game cards (or the explicit error state).
  await cdp.evaluate(`[...document.querySelectorAll('nav button')].find((b) => b.getAttribute('aria-label') === 'Catalog')?.click()`);
  await waitFor(cdp, `document.querySelector('h1')?.textContent?.includes('Browse Catalog') === true`, 'catalog heading');
  await waitFor(
    cdp,
    `document.body.textContent.includes('Catalog request failed') === true || document.querySelectorAll('main button[class*=card]').length > 0`,
    'catalog results or error state',
    30_000
  );
  check(true, 'catalog rendered results or error state');
  const gameCards = await cdp.evaluate(`document.querySelectorAll('main button[class*=card]').length`);
  log.info(SCOPE, `catalog game cards: ${gameCards}`);

  // Phase 3c GameDetail: open the first card and confirm the detail
  // page renders its install CTAs (live fetch; error state is also
  // an explicit pass path on network flakes).
  await cdp.evaluate(`document.querySelector('main button[class*=card]')?.click()`);
  await waitFor(
    cdp,
    `document.body.textContent.includes('Unable to load game') === true || document.body.textContent.includes('Mirrors (') === true || document.body.textContent.includes('Play Online') === true`,
    'game detail CTAs or error state',
    30_000
  );
  check(true, 'game detail rendered');
  const detailTitle = await cdp.evaluate(`document.querySelector('main h1')?.textContent?.trim() || ''`);
  log.info(SCOPE, `detail title: ${detailTitle}`);

  // Phase 3d Library + Downloads: dock navigation renders both pages
  // (empty states on the isolated test profile).
  await cdp.evaluate(`[...document.querySelectorAll('nav button')].find((b) => b.getAttribute('aria-label') === 'Library')?.click()`);
  await waitFor(cdp, `document.querySelector('h1')?.textContent?.includes('My Library') === true`, 'library heading');
  check(true, 'library rendered');
  await cdp.evaluate(`[...document.querySelectorAll('nav button')].find((b) => b.getAttribute('aria-label') === 'Downloads')?.click()`);
  await waitFor(cdp, `document.querySelector('h1')?.textContent?.includes('Downloads') === true`, 'downloads heading');
  check(true, 'downloads rendered');

  // Phase 3e Settings + Profile: both pages render their account /
  // configuration surfaces on the isolated profile.
  await cdp.evaluate(`[...document.querySelectorAll('nav button')].find((b) => b.getAttribute('aria-label') === 'Settings')?.click()`);
  await waitFor(cdp, `document.querySelector('h1')?.textContent?.includes('Settings') === true && document.body.textContent.includes('AdShield')`, 'settings sections');
  check(true, 'settings rendered');
  await cdp.evaluate(`[...document.querySelectorAll('nav button')].find((b) => b.getAttribute('aria-label') === 'Profile')?.click()`);
  await waitFor(cdp, `document.querySelector('h1')?.textContent?.includes('Profile') === true && document.body.textContent.includes('Sign In')`, 'profile sign-in');
  check(true, 'profile rendered with sign-in');

  // Custom caption controls render on frameless platforms (Windows
  // dev box included); native-chrome platforms skip by design.
  const controls = await cdp.evaluate(
    `[...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')).filter(Boolean)`
  );
  const isCustom = await cdp.evaluate(`window.desktop?.app.getInfo().then((i) => i.windowControls === 'custom')`);
  if (isCustom === true) {
    check(controls.includes('Minimize') && controls.includes('Maximize') && controls.includes('Close'), 'caption buttons present');
  } else {
    log.info(SCOPE, 'native window controls on this platform — caption buttons skipped');
  }
}
async function main() {
  announceMode(SCOPE);
  if (EXE) {
    if (!fs.existsSync(EXE)) throw new Error(`--exe must exist (got: ${EXE})`);
  } else if (!fs.existsSync(ENTRY)) {
    throw new Error(`entry not found (got: ${ENTRY}) — build first or pass --exe`);
  }
  if (DRY_RUN) {
    log.info(SCOPE, `would launch ${EXE || ENTRY} on port ${PORT} with ${DATA_ENV}=${DATA_ROOT}, screenshot to ${SCREENSHOT}`);
    return;
  }

  let child;
  const launchedAt = Date.now();
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  if (EXE) {
    child = spawn(EXE, [`--remote-debugging-port=${PORT}`], {
      stdio: 'ignore',
      env: { ...process.env, [DATA_ENV]: DATA_ROOT },
    });
  } else {
    const electronCli = path.join(ROOT_DIR, 'node_modules', 'electron', 'cli.js');
    if (!fs.existsSync(electronCli)) throw new Error(`electron cli not found at ${electronCli}`);
    child = spawn(process.execPath, [electronCli, ENTRY, `--remote-debugging-port=${PORT}`], {
      stdio: 'ignore',
      env: { ...process.env, [DATA_ENV]: DATA_ROOT },
    });
  }
  log.info(SCOPE, `launched pid ${child.pid}, port ${PORT}, profile ${DATA_ROOT}`);

  try {
    const target = await waitForPageTarget();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const cdp = new CdpClient(ws);
    await cdp.call('Runtime.enable');
    await cdp.call('Page.enable');

    await scenario(cdp);
    // Startup metric (logged, not gated): spawn → first heading asserted.
    log.info(SCOPE, `startup: heading ready in ${Date.now() - launchedAt}ms`);

    const shot = await cdp.call('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(path.dirname(SCREENSHOT), { recursive: true });
    fs.writeFileSync(SCREENSHOT, Buffer.from(shot.data, 'base64'));
    log.info(SCOPE, `screenshot: ${SCREENSHOT}`);
    ws.close();
  } finally {
    killTree(child);
    // Windows: profile files stay locked briefly after the kill —
    // retry the removal instead of failing an otherwise green run.
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        fs.rmSync(DATA_ROOT, { recursive: true, force: true });
        break;
      } catch {
        await sleep(300);
      }
    }
  }

  if (failures.length) throw new Error(`CDP smoke assertions failed: ${failures.join('; ')}`);
  log.ok(SCOPE, 'PASS');
}

main().catch(fail(SCOPE));
