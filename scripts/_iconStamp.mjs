/**
 * Stamp the branding icon + version metadata onto a Windows exe with
 * `resedit` (pure-JS PE resource editor). Shared by the packager
 * (stamps the payload binary) and the dev loop (stamps this repo's
 * node_modules Electron binary so dev taskbar/Explorer show the app
 * icon instead of the stock Electron atom).
 *
 * Runs on the unsigned stock Electron binary; must stay before any
 * Authenticode signing, since resedit regenerates the PE unsigned.
 */
import fs from 'node:fs';
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit';

export function stampWindowsExe(binaryPath, { iconPath, version, productName, companyName, exeName }) {
  const exe = NtExecutable.from(fs.readFileSync(binaryPath));
  const res = NtExecutableResource.from(exe);

  const iconGroups = Resource.IconGroupEntry.fromEntries(res.entries);
  if (iconGroups.length !== 1) {
    throw new Error(
      `cannot stamp icon: expected exactly 1 icon group in ${exeName}, found ${iconGroups.length}`
    );
  }
  const iconFile = Data.IconFile.from(fs.readFileSync(iconPath));
  Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    iconGroups[0].id,
    iconGroups[0].lang,
    iconFile.icons.map((icon) => icon.data)
  );

  const versionInfos = Resource.VersionInfo.fromEntries(res.entries);
  if (versionInfos.length !== 1) {
    throw new Error(
      `cannot stamp version info: expected exactly 1 version resource in ${exeName}, found ${versionInfos.length}`
    );
  }
  const versionInfo = versionInfos[0];
  const languages = versionInfo.getAllLanguagesForStringValues();
  if (languages.length !== 1) {
    throw new Error(
      `cannot stamp version info: expected exactly 1 language in ${exeName}, found ${languages.length}`
    );
  }
  versionInfo.setFileVersion(version);
  versionInfo.setProductVersion(version);
  const strings = {
    CompanyName: companyName,
    FileDescription: productName,
    FileVersion: version,
    InternalName: exeName,
    OriginalFilename: exeName,
    ProductName: productName,
    ProductVersion: version,
  };
  for (const key of Object.keys(strings)) {
    if (!strings[key]) delete strings[key];
  }
  versionInfo.setStringValues(languages[0], strings);
  versionInfo.outputToResourceEntries(res.entries);

  res.outputResource(exe);
  fs.writeFileSync(binaryPath, Buffer.from(exe.generate()));
}

/** Read the stamped ProductName (undefined when binary is unreadable). */
export function readExeProductName(binaryPath) {
  try {
    const exe = NtExecutable.from(fs.readFileSync(binaryPath));
    const res = NtExecutableResource.from(exe);
    const versionInfos = Resource.VersionInfo.fromEntries(res.entries);
    if (versionInfos.length !== 1) return undefined;
    const languages = versionInfos[0].getAllLanguagesForStringValues();
    return languages.length ? versionInfos[0].getStringValues(languages[0])?.ProductName : undefined;
  } catch {
    return undefined;
  }
}
