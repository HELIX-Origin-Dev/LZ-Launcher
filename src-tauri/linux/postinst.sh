#!/bin/sh
# Post-install / post-upgrade hook for Debian (.deb) and RPM (.rpm) packages.
# Removes stale user-local holiday desktop-entry shadows so updated package
# metadata (Categories, Keywords, Exec, Icon) takes effect immediately across
# all Linux distributions and desktop environments, then refreshes system caches.
set -u

APP_NAME="LZ Launcher"
STEM="LZLauncher"

clean_data_dir() {
  data_dir="$1"
  [ -n "$data_dir" ] || return 0
  case "$data_dir" in
    /*) ;;
    *) return 0 ;;
  esac
  apps_dir="$data_dir/applications"
  entry="$apps_dir/$STEM.desktop"
  if [ -f "$entry" ] && [ ! -L "$entry" ]; then
    IFS= read -r first_line < "$entry" || first_line=""
    case "$first_line" in
      "# Managed by $APP_NAME holiday icons."*)
        rm -f "$entry" || true
        if command -v update-desktop-database >/dev/null 2>&1 && [ -d "$apps_dir" ]; then
          update-desktop-database "$apps_dir" >/dev/null 2>&1 || true
        fi
        ;;
    esac
  fi
}

clean_home() {
  home_dir="$1"
  [ -n "$home_dir" ] && [ -d "$home_dir" ] || return 0
  case "$home_dir" in
    /|/nonexistent|/var/empty|/bin|/sbin|/usr/sbin|/dev/null) return 0 ;;
  esac
  clean_data_dir "$home_dir/.local/share"
}

if [ -n "${XDG_DATA_HOME:-}" ]; then
  clean_data_dir "$XDG_DATA_HOME"
fi

clean_home "/root"

if [ -n "${HOME:-}" ]; then
  clean_home "$HOME"
fi

if [ -n "${SUDO_USER:-}" ] && command -v getent >/dev/null 2>&1; then
  sudo_home="$(getent passwd "$SUDO_USER" 2>/dev/null | cut -d: -f6)" || sudo_home=""
  clean_home "$sudo_home"
fi

if command -v getent >/dev/null 2>&1; then
  getent passwd 2>/dev/null | cut -d: -f6 | while IFS= read -r pw_home; do
    clean_home "$pw_home"
  done
elif [ -r /etc/passwd ]; then
  cut -d: -f6 /etc/passwd 2>/dev/null | while IFS= read -r pw_home; do
    clean_home "$pw_home"
  done
fi

for dir in /home/*; do
  [ -d "$dir" ] || continue
  clean_home "$dir"
done

if command -v update-desktop-database >/dev/null 2>&1; then
  for sys_apps in /usr/share/applications /usr/local/share/applications; do
    if [ -d "$sys_apps" ]; then
      update-desktop-database "$sys_apps" >/dev/null 2>&1 || true
    fi
  done
fi

if command -v gtk-update-icon-cache >/dev/null 2>&1 && [ -d /usr/share/icons/hicolor ]; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor >/dev/null 2>&1 || true
fi

exit 0
