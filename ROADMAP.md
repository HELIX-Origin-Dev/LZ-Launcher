# LZ Launcher — repo roadmap

Current-state milestones for this repository. Cross-project sequencing lives
in the workspace-level plan, not here.

## Current state (0.11.0)

- **Engine:** Taurifier (Tauri v2 native webviews, stock platform UA) with the React storefront UI ported onto Taurifier runtime methods (`src/renderer/platform/desktopBridge.ts` over the Taurifier store + Rust commands in `src-tauri/src/commands.rs`). No Electron, no hidden-browser extraction, no CDP.
- **Downloads:** programmatic per-host resolvers only (`src/renderer/hosts/` plugins); no popup/child windows. Streaming transport keeps `.part` files with HTTP Range resume, verifies size and (where the host provides one) SHA-256/MD5, rejects HTML error pages, throttles to the configured speed limit, and extracts archives into the library with the bundled 7-Zip set (all platforms/arches, shipped as Tauri resources) plus launch-target discovery. MEGA streams in-process via megajs (largest-file folder pick, `.part` resume, size verification).
- **Persistence:** SQLite store (write-through + hydrate), per-download sidecar ZIPs with resume restore, `lz-metadata.cbz` library scan. Credentials vault is AES-GCM encrypted at rest with an OS-keystore device key (legacy plaintext read-through).
- **Age gate:** SFW blur is login-gated (no toggle); signed-out clicks outside Settings redirect to the login section.
- **Release:** publish-first Tauri bundle workflows (`release.yml` + hourly `release-scan.yml`); Windows NSIS+MSI, macOS DMG, Linux deb/AppImage/rpm, Android APK+AAB; x64 + arm64.
- **CI:** lab `tauri` gate profile (install, audit, typecheck, frontend build). Validation only — packaging happens in the release workflows.

## Deliberately absent

- Comments and written reviews are removed from the game page (user, 2026-12-22): no real benefit in a launcher/storefront. Star ratings stay (they inform choices); the rating form is score-only now.
- The Community page (developer spotlights, member lists, blog, points leaderboard) and the Requests page are removed entirely (user, 2026-12-22): both are site features, not launcher features. The Dashboard Recently Updated and New Releases rails already surface latest activity, so no separate news surface is needed.

## Next

- Username+password sign-in only: Google/Discord OAuth buttons were intentionally dropped (password login works via credentials POST with an in-app window fallback, without OAuth captcha friction). Future: reintroduce Google/Discord as proper dedicated login provider modules (child-window pass-back against each provider's bot checks), not buttons tied into the password flow.
- Split-archive joining beyond the first volume (extraction uses the bundled 7-Zip set, which handles multi-volume sets when all parts are present).
- Android-native operations (installed-check, launch, uninstall, APK install intents, launcher/hidden-apps queries) are implemented cfg-android in Rust and wired to the bridge; compile-verified by the CI Android leg, pending real-device verification (no local Android SDK).
- NH Reader / R34V Player follow the same Taurifier-template pattern in their own repos.
