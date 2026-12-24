#!/usr/bin/env bash
# Ignored Build Step for the runout-dev Vercel project (Root Directory apps/events).
# Vercel runs it from apps/events: exit 0 skips the deployment, exit 1 builds it.
# The Hobby plan allows 100 deployments a day across the team, so pushes to dev
# that change nothing this app is built from (docs, .github, tests, migrations,
# other apps) should not spend a build. A skipped build still counts toward that daily
# deployment limit: skipping saves build time and the build slot, not quota.
# The project's "skip unaffected projects" setting avoids even the deployment for
# pushes that only touch other workspaces.
# The include list below is checked against the workspace dependencies of
# @runout/events by apps/events/tests/vercel-ignore.test.ts.
set -u

# Which branch each project builds (Sunny, Dec 14: previews of pull requests are not
# needed, since QA's browser walk-through runs in GitHub Actions; he looks at dev and main):
#   live (`runout`)          main only.
#   staging (`runout-dev`)   dev only, and only when something the app is built from changed.
#   any other or no name     dev as staging does, and main, so that live keeps building main
#                            even if the project name never reaches this step.
# Every other branch, and a missing branch, is skipped. vercel.json's git.deploymentEnabled
# already stops other branches from deploying at all; this is the second line.
# Once main has the monorepo layout and live reads this vercel.json, this file overrides
# live's own Ignored Build Step, so keep live's rule here.
project="${VERCEL_PROJECT_NAME:-}"
ref="${VERCEL_GIT_COMMIT_REF:-}"
echo "Vercel project: ${project:-not set}, branch: ${ref:-not set}."
if [ "$project" = "runout" ]; then
  if [ "$ref" = "main" ]; then
    echo "Live project on main: building."
    exit 1
  fi
  echo "Live project builds only main: skipping."
  exit 0
fi

if [ "$ref" = "main" ]; then
  if [ "$project" = "runout-dev" ]; then
    echo "runout-dev builds only dev; main is the live project's: skipping."
    exit 0
  fi
  echo "Project name not set or not known, on main: building, so live never stops building main."
  exit 1
fi

# QA only: preview/qa-dev and preview/qa-next (QA hosts; drop this before it merges into dev) builds on runout-dev with the phone web app at /app.
if [ "$project" = "runout-dev" ] && { [ "$ref" = "preview/qa-dev" ] || [ "$ref" = "preview/qa-next" ]; }; then
  echo "runout-dev QA branch $ref: building."
  exit 1
fi

if [ "$ref" != "dev" ]; then
  echo "Only dev and main are built; pull requests are checked in GitHub Actions: skipping."
  exit 0
fi

base="${VERCEL_GIT_PREVIOUS_SHA:-}"
if [ -z "$base" ] || ! git cat-file -e "${base}^{commit}" 2>/dev/null; then
  echo "No earlier deployed commit for this branch in the clone: building."
  exit 1
fi

# A Redeploy of the latest deployment has the same commit as its base. Build it:
# a redeploy is how new NEXT_PUBLIC_ variables get baked in.
if [ "$(git rev-parse "${base}^{commit}")" = "$(git rev-parse HEAD)" ]; then
  echo "Same commit as the last deployment (a redeploy): building."
  exit 1
fi

if git diff --quiet "$base" HEAD -- \
  ':(top)apps/events' \
  ':(top)packages/api' \
  ':(top)packages/db' \
  ':(top)packages/domain' \
  ':(top)packages/ui' \
  ':(top)package.json' \
  ':(top)package-lock.json' \
  ':(top)turbo.json' \
  ':(top,exclude)apps/events/e2e' \
  ':(top,exclude)apps/events/tests' \
  ':(top,exclude,glob)packages/*/tests/**' \
  ':(top,exclude)packages/db/supabase' \
  ':(top,exclude,glob)**/*.md'; then
  echo "Nothing apps/events is built from changed since ${base}: skipping."
  exit 0
fi

echo "apps/events or a package it builds from changed since ${base}: building."
exit 1
