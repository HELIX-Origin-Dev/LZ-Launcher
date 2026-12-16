import type { MirrorPlatform, PlatformFilter } from './types';

export type HostOS = 'win32' | 'darwin' | 'linux' | 'android' | 'other';

export function detectHostOS(nodePlatform?: string): HostOS {
  const p = (nodePlatform || '').toLowerCase();
  if (p === 'android' || p.includes('android')) return 'android';
  if (p === 'win32' || p.includes('win')) return 'win32';
  if (p === 'darwin' || p.includes('mac')) return 'darwin';
  if (p === 'linux') return 'linux';
  return 'other';
}

export function hostOSToPlatformFilter(os: HostOS): PlatformFilter {
  switch (os) {
    case 'win32':
      return 'PC';
    case 'darwin':
      return 'Mac';
    case 'linux':
      return 'Linux';
    case 'android':
      return 'Android';
    default:
      return 'All';
  }
}

export function hostOSToMirrorPlatform(os: HostOS): MirrorPlatform {
  switch (os) {
    case 'win32':
      return 'windows';
    case 'darwin':
      return 'mac';
    case 'linux':
      return 'linux';
    case 'android':
      return 'android';
    default:
      return 'windows';
  }
}

export function platformFilterToMirrorPlatform(filter: PlatformFilter | undefined): MirrorPlatform {
  switch (filter) {
    case 'PC':
      return 'windows';
    case 'Mac':
      return 'mac';
    case 'Linux':
      return 'linux';
    case 'Android':
      return 'android';
    default:
      return 'windows';
  }
}

export function getExecutablePickerFilters(os: HostOS): { name: string; extensions: string[] }[] {
  if (os === 'win32') {
    return [
      { name: 'Windows Games, HTML & Android APKs', extensions: ['exe', 'bat', 'html', 'htm', 'apk'] },
      { name: 'All Files', extensions: ['*'] },
    ];
  }
  if (os === 'darwin') {
    return [
      { name: 'macOS Apps, Scripts, HTML & APKs', extensions: ['app', 'sh', 'dmg', 'html', 'htm', 'apk'] },
      { name: 'All Files', extensions: ['*'] },
    ];
  }
  return [
    { name: 'Linux Binaries, Scripts, HTML & APKs', extensions: ['sh', 'AppImage', 'x86_64', 'x86', 'html', 'htm', 'apk'] },
    { name: 'All Files', extensions: ['*'] },
  ];
}
