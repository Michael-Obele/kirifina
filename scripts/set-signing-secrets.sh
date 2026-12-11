#!/usr/bin/env bash
# Push the four Android signing secrets to the GitHub "release" environment.
# Reads values from .env.signing; never prints them.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f .env.signing ]; then
  echo "missing .env.signing - copy .env.signing.example and fill it in" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
. ./.env.signing
set +a

for name in ANDROID_KEYSTORE_FILE ANDROID_KEY_ALIAS ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_PASSWORD; do
  if [ -z "${!name:-}" ]; then
    echo "$name is empty in .env.signing" >&2
    exit 1
  fi
done

if [ ! -f "$ANDROID_KEYSTORE_FILE" ]; then
  echo "keystore not found at ANDROID_KEYSTORE_FILE" >&2
  exit 1
fi

repo=$(gh repo view --json nameWithOwner -q .nameWithOwner)
gh api -X PUT "repos/$repo/environments/release" >/dev/null

base64 -w0 "$ANDROID_KEYSTORE_FILE" | gh secret set ANDROID_KEYSTORE_BASE64 --env release
printf '%s' "$ANDROID_KEY_ALIAS" | gh secret set ANDROID_KEY_ALIAS --env release
printf '%s' "$ANDROID_KEYSTORE_PASSWORD" | gh secret set ANDROID_KEYSTORE_PASSWORD --env release
printf '%s' "$ANDROID_KEY_PASSWORD" | gh secret set ANDROID_KEY_PASSWORD --env release

echo "Set 4 secrets on the release environment of $repo"
