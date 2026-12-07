#!/usr/bin/env bash
# Runs a command with no network but loopback (plan 86 P2, CI-7): a new network namespace with only
# `lo` up, then back to the calling user. GitHub's Ubuntu runners allow it through passwordless
# sudo; anywhere else it refuses rather than run with the network.
set -euo pipefail
if [ "$(uname -s)" != Linux ] || ! command -v unshare >/dev/null || ! sudo -n true 2>/dev/null; then
  echo "offline.sh: needs Linux, unshare and passwordless sudo (a GitHub runner); not running without them" >&2
  exit 3
fi
exec sudo -n --preserve-env=HOME,LANG,TMPDIR,RUNNER_TEMP,PLAYWRIGHT_BROWSERS_PATH,CI \
  unshare --net -- sh -c 'uid=$0 gid=$1 path=$2; shift 2; ip link set lo up && exec setpriv --reuid="$uid" --regid="$gid" --init-groups -- env PATH="$path" "$@"' \
  "$(id -u)" "$(id -g)" "$PATH" "$@"
