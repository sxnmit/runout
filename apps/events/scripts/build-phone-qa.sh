#!/usr/bin/env bash
# QA only (branch preview/v1-look; drop this before it merges into dev): runout-dev's build command on this
# branch. Builds the phone app's web export with Expo's baseUrl /app and an empty
# EXPO_PUBLIC_RUNOUT_API_URL (calls go to the page's own origin), copies it into
# public/app, then builds this Next app, so one preview serves /app next to /api/v1.
# The Supabase values are this deployment's own (preview = staging), never printed.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
root="$(cd "$here/../.." && pwd)"
echo "Phone web export for /app (same-origin API)."
(
  cd "$root/apps/mobile"
  export EXPO_PUBLIC_RUNOUT_API_URL=""
  export EXPO_PUBLIC_SUPABASE_URL="${NEXT_PUBLIC_SUPABASE_URL:-}"
  export EXPO_PUBLIC_SUPABASE_ANON_KEY="${NEXT_PUBLIC_SUPABASE_ANON_KEY:-}"
  rm -rf dist
  npx --no-install expo export --platform web --output-dir dist
)
rm -rf "$here/public/app"
mkdir -p "$here/public/app"
cp -R "$root/apps/mobile/dist/." "$here/public/app/"
echo "Copied $(find "$here/public/app" -type f | wc -l) files to public/app."
cd "$here"
npx --no-install next build
