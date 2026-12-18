// LZ Launcher installer renderer — wizard state machine.
// Engine work (install/uninstall) happens in the embedded NSIS engine
// driven by the main process; this file owns presentation only.
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const pages = Object.fromEntries($$('.page').map((el) => [el.dataset.page, el]));
const backBtn = $('#backBtn');
const nextBtn = $('#nextBtn');
const cancelBtn = $('#cancelBtn');

let S = null; // get-state payload
let current = 'welcome';
let mode = 'install'; // install | update | repair | uninstall
let finishedOk = false;
let engineStatus = { state: 'ready', percent: 100, message: '' };

function syncNextDisabled() {
  if (current === 'welcome') {
    nextBtn.disabled = engineStatus.state !== 'ready';
  } else if (current === 'license') {
    nextBtn.disabled = !licenseAccepted();
  } else {
    nextBtn.disabled = false;
  }
}

function updateWelcomePrep() {
  const box = $('#prepBox');
  if (!box) return;
  if (engineStatus.state === 'ready') {
    box.hidden = true;
    syncNextDisabled();
    return;
  }
  box.hidden = false;
  const pct = Math.max(0, Math.min(100, Number(engineStatus.percent || 0)));
  const isError = engineStatus.state === 'error';
  $('#prepText').textContent =
    engineStatus.message ||
    (isError ? 'Failed to prepare installation files.' : 'Preparing installation files…');
  $('#prepPct').hidden = isError;
  $('#prepPct').textContent = `${pct}%`;
  $('#prepBar').hidden = isError;
  $('#prepBar').setAttribute('aria-valuenow', String(pct));
  $('#prepFill').style.width = `${pct}%`;
  $('#prepRetry').hidden = !isError;
  syncNextDisabled();
}

function setTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const logo = `assets/logo-${dark ? 'dark' : 'light'}.png`;
  $$('[data-logo]').forEach((img) => (img.src = logo));
  const art = $('#sidebarArt');
  if (art) art.src = `assets/sidebar-${dark ? 'dark' : 'light'}.jpg`;
}

function formatBytes(n) {
  if (n == null) return null;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = Number(n);
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

async function updateFreeSpace() {
  const dir = $('#dirInput').value.trim();
  if (!dir) return;
  const text = formatBytes(await window.installerApi.freeSpace(dir));
  $('#freeSpaceText').textContent = text ? `Available disk space: ${text}` : '';
}

const maintenanceChoice = () =>
  document.querySelector('input[name="maintenance"]:checked')?.value || 'update';
const licenseAccepted = () =>
  document.querySelector('input[name="license"]:checked')?.value === 'accept';

function renderReady() {
  const label = { install: 'Install', update: 'Update', repair: 'Repair' }[mode] || 'Install';
  $('#readyTitle').textContent = `${label} LZ Launcher`;
  $('#readyIntro').textContent =
    mode === 'repair'
      ? 'Setup is now ready to repair LZ Launcher on your computer.'
      : 'Setup is now ready to begin installing LZ Launcher on your computer.';
  const rows = [];
  if (S.detected) rows.push(['Existing version', S.detected.version || 'unknown']);
  else rows.push(['Destination location', $('#dirInput').value.trim()]);
  rows.push([
    'Additional tasks',
    $('#desktopIconTask').checked ? 'Create a desktop shortcut' : 'None',
  ]);
  const dl = $('#readySummary');
  dl.innerHTML = '';
  for (const [k, v] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = `${k}:`;
    const dd = document.createElement('dd');
    dd.textContent = v;
    dl.append(dt, dd);
  }
}

function showPage(name) {
  current = name;
  for (const [key, el] of Object.entries(pages)) el.hidden = key !== name;

  const hasBack = {
    welcome: false,
    maintenance: true,
    license: true,
    location: true,
    tasks: true,
    ready: true,
    installing: false,
    finished: false,
    error: false,
  }[name];
  backBtn.hidden = !hasBack;
  nextBtn.hidden = name === 'installing' || name === 'error';
  cancelBtn.hidden = name === 'finished';
  cancelBtn.textContent = name === 'error' ? 'Exit' : 'Cancel';
  nextBtn.textContent = name === 'ready' ? 'Install' : name === 'finished' ? 'Finish' : 'Next';
  syncNextDisabled();

  if (name === 'ready') renderReady();
  if (name === 'location') updateFreeSpace();
  if (!nextBtn.hidden && !nextBtn.disabled) nextBtn.focus({ preventScroll: true });
}

function nextPage() {
  if (current === 'welcome') {
    if (engineStatus.state !== 'ready') return;
    showPage(S.detected ? 'maintenance' : 'license');
  } else if (current === 'maintenance') {
    const choice = maintenanceChoice();
    if (choice === 'uninstall') {
      mode = 'uninstall';
      startUninstallFlow();
    } else {
      mode = choice;
      showPage('tasks'); // directory is kept on update/repair
    }
  } else if (current === 'license') {
    if (licenseAccepted()) showPage('location');
  } else if (current === 'location') {
    if ($('#dirInput').value.trim()) showPage('tasks');
  } else if (current === 'tasks') {
    showPage('ready');
  } else if (current === 'ready') {
    startInstallFlow();
  } else if (current === 'finished') {
    if (finishedOk && mode !== 'uninstall' && $('#launchApp').checked) {
      window.installerApi.launchApp($('#dirInput').value.trim());
    }
    window.installerApi.finish(0);
  }
}

function backPage() {
  const prev = {
    maintenance: 'welcome',
    license: 'welcome',
    location: 'license',
    tasks: S?.detected ? 'maintenance' : 'location',
    ready: 'tasks',
  }[current];
  if (prev) showPage(prev);
}

function startInstallFlow() {
  $('#installingTitle').textContent =
    mode === 'update'
      ? 'Updating LZ Launcher'
      : mode === 'repair'
        ? 'Repairing LZ Launcher'
        : 'Installing';
  $('#statusText').textContent = 'Preparing…';
  showPage('installing');
  window.installerApi.startInstall({
    dir: $('#dirInput').value.trim(),
    desktopIcon: $('#desktopIconTask').checked,
  });
}

function startUninstallFlow() {
  $('#installingTitle').textContent = 'Uninstalling LZ Launcher';
  $('#statusText').textContent = 'Preparing…';
  showPage('installing');
  window.installerApi.startUninstall({ removeAll: $('#removeAll').checked });
}

function showFinished(uninstalled) {
  finishedOk = true;
  $('#finishedTitle').textContent = uninstalled
    ? 'LZ Launcher has been uninstalled'
    : 'Completing the LZ Launcher Setup Wizard';
  $('#finishedText').textContent = uninstalled
    ? 'LZ Launcher has been removed from your computer' +
      ($('#removeAll').checked
        ? ', along with all of its files and data.'
        : '. Your settings, library, and downloads were kept.')
    : 'Setup has finished installing LZ Launcher on your computer.';
  $('#launchRow').style.display = uninstalled ? 'none' : '';
  showPage('finished');
}

function showError(title, text, logPath) {
  finishedOk = false;
  $('#errorTitle').textContent = title;
  $('#errorText').textContent = text;
  $('#errorLog').textContent = logPath ? `Setup log: ${logPath}` : '';
  showPage('error');
}

function wireEvents() {
  $('#capMin')?.addEventListener('click', () => window.installerApi.windowMinimize());
  $('#capMax')?.addEventListener('click', () => window.installerApi.windowMaximize());
  $('#capClose')?.addEventListener('click', () => window.installerApi.windowClose());
  nextBtn.addEventListener('click', nextPage);
  backBtn.addEventListener('click', backPage);
  cancelBtn.addEventListener('click', () => {
    if (current === 'installing') {
      $('#statusText').textContent = 'Cancelling…';
      window.installerApi.cancelInstall();
    } else {
      window.installerApi.finish(0);
    }
  });
  $$('input[name="license"]').forEach((r) =>
    r.addEventListener('change', () => {
      nextBtn.disabled = !licenseAccepted();
    }),
  );
  $$('input[name="maintenance"]').forEach((r) =>
    r.addEventListener('change', () => {
      const isUninstall = maintenanceChoice() === 'uninstall';
      $('#removeAll').disabled = !isUninstall;
      if (!isUninstall) $('#removeAll').checked = false;
    }),
  );
  $('#browseBtn').addEventListener('click', async () => {
    const picked = await window.installerApi.browseDir($('#dirInput').value.trim());
    if (picked) {
      $('#dirInput').value = picked;
      updateFreeSpace();
    }
  });
  let freeTimer = null;
  $('#dirInput').addEventListener('input', () => {
    clearTimeout(freeTimer);
    freeTimer = setTimeout(updateFreeSpace, 250);
  });
  document.addEventListener('keydown', (e) => {
    if (
      e.key === 'Enter' &&
      document.activeElement?.tagName !== 'INPUT' &&
      !nextBtn.hidden &&
      !nextBtn.disabled
    ) {
      nextPage();
    }
  });
  window.installerApi.onInstallProgress(({ status }) => {
    if (current === 'installing') $('#statusText').textContent = status;
  });
  window.installerApi.onInstallDone(({ code, error, logPath, cancelled }) => {
    if (cancelled || code === -2) {
      showError(
        'Setup cancelled',
        'Installation was cancelled. A partial installation may remain; run Setup again to repair it.',
        logPath,
      );
    } else if (code === 0) {
      showFinished(false);
    } else {
      showError('Setup failed', error || `The installer exited with code ${code}.`, logPath);
    }
  });
  window.installerApi.onUninstallDone(({ code, error }) => {
    if (code === 0) showFinished(true);
    else showError('Uninstall failed', error || `The uninstaller exited with code ${code}.`, null);
  });
  $('#prepRetry')?.addEventListener('click', () => {
    engineStatus = { state: 'preparing', percent: 0, message: 'Preparing installation files…' };
    updateWelcomePrep();
    window.installerApi.retryEnginePrep();
  });
  window.installerApi.onEngineStatus((next) => {
    const wasReady = engineStatus.state === 'ready';
    engineStatus = next || { state: 'ready', percent: 100, message: '' };
    updateWelcomePrep();
    if (!wasReady && engineStatus.state === 'ready' && current === 'welcome' && !nextBtn.hidden && !nextBtn.disabled) {
      nextBtn.focus({ preventScroll: true });
    }
  });
  window.installerApi.onTheme(({ dark }) => setTheme(dark));
}

async function init() {
  S = await window.installerApi.getState();
  engineStatus = S.engineStatus || { state: 'ready', percent: 100, message: '' };
  setTheme(S.dark);
  $('#versionText').textContent = `Version ${S.version}`;
  $('#licenseBox').textContent = S.licenseText;
  $('#dirInput').value = S.defaultDir;
  // Standard installer copy: identical wording in every HELIX installer,
  // only the app name and versions substitute.
  const APP_NAME = 'LZ Launcher';
  if (!S.detected) {
    // Proper welcome copy — the conversational path sentence belongs to
    // the destination page, not here.
    $('#welcomeText').textContent =
      `Setup will install ${APP_NAME} ${S.version} on your computer.`;
  }
  if (S.detected) {
    const detectedVersion = S.detected.version || 'unknown version';
    $('#detectedNotice').hidden = false;
    $('#detectedText').textContent =
      `${APP_NAME} ${detectedVersion} is already installed. ` +
      'The next page lets you update, repair, or uninstall it.';
    $('#maintenanceText').textContent =
      `An existing installation of ${APP_NAME} ${detectedVersion} was detected. Choose what Setup should do:`;
  }
  wireEvents();
  showPage('welcome');
  updateWelcomePrep();
  document.body.classList.add('ready');
}

init().catch((err) => {
  console.error(err);
  document.body.classList.add('ready');
});
