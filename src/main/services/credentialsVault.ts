/**
 * Host credential vault: optional API keys/cookies for file hosts
 * (Pixeldrain API key, Gofile account token, FileKnot/Transfaze
 * cookies), encrypted at rest via async `safeStorage` into the
 * adapter's config dir. When encryption is unavailable, credentials
 * are kept in memory only for the session and never touch disk.
 */
import { safeStorage } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { HostVaultSummary } from '../../shared/types';
import { getAppDirectories } from './appDirectories';
import { getPlatform } from '../platform';

export type VaultCredentialKey =
  | 'pixeldrainApiKey'
  | 'gofileToken'
  | 'fileknotCookie'
  | 'transfazeCookie';

type VaultData = Partial<Record<VaultCredentialKey, string>>;

let cachedVault: VaultData | null = null;
let loadPromise: Promise<VaultData> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function vaultFilePath(): string {
  return path.join(getAppDirectories().configDir, 'host-vault.bin');
}

async function canEncrypt(): Promise<boolean> {
  try {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
    if (getPlatform().id === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text') return false;
    return true;
  } catch {
    return false;
  }
}

async function ensureVaultLoaded(): Promise<VaultData> {
  if (cachedVault) return cachedVault;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    if (!(await canEncrypt())) {
      cachedVault = {};
      return cachedVault;
    }
    const file = vaultFilePath();
    try {
      const encrypted = await fsp.readFile(file);
      const decrypted = await safeStorage.decryptStringAsync(encrypted);
      cachedVault = JSON.parse(decrypted.result) as VaultData;
    } catch {
      cachedVault = {};
    }
    return cachedVault;
  })();

  try {
    return await loadPromise;
  } finally {
    loadPromise = null;
  }
}

export async function initCredentialsVault(): Promise<void> {
  await ensureVaultLoaded();
}

async function scheduleVaultSave(data: VaultData): Promise<void> {
  if (!(await canEncrypt())) {
    throw new Error('OS credential encryption (safeStorage) is unavailable on this system.');
  }
  const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(data));
  cachedVault = data;

  const job = async () => {
    const file = vaultFilePath();
    await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.tmp`;
    await fsp.writeFile(tmp, encrypted, { mode: 0o600 });
    if (getPlatform().id !== 'windows') {
      await fsp.chmod(tmp, 0o600).catch(() => undefined);
    }
    await fsp.rename(tmp, file);
  };

  const next = writeQueue.then(job, job);
  writeQueue = next.catch(() => undefined);
  return next;
}

export async function flushCredentialsVault(): Promise<void> {
  await writeQueue;
}

export async function getHostVaultSummary(): Promise<HostVaultSummary> {
  const data = await ensureVaultLoaded();
  return {
    encryptionAvailable: await canEncrypt(),
    configuredHosts: {
      pixeldrainApiKey: Boolean(data.pixeldrainApiKey),
      gofileToken: Boolean(data.gofileToken),
      fileknotCookie: Boolean(data.fileknotCookie),
      transfazeCookie: Boolean(data.transfazeCookie),
    },
  };
}

export async function getVaultCredential(key: VaultCredentialKey): Promise<string | undefined> {
  const data = await ensureVaultLoaded();
  return data[key];
}

export async function setVaultCredential(
  key: VaultCredentialKey,
  value: string
): Promise<HostVaultSummary> {
  const trimmed = value.trim();
  const data = { ...(await ensureVaultLoaded()) };
  if (!trimmed) delete data[key];
  else data[key] = trimmed;
  await scheduleVaultSave(data);
  return getHostVaultSummary();
}

export async function clearVaultCredential(key: VaultCredentialKey): Promise<HostVaultSummary> {
  const data = { ...(await ensureVaultLoaded()) };
  delete data[key];
  if (await canEncrypt()) await scheduleVaultSave(data);
  else cachedVault = data;
  return getHostVaultSummary();
}
