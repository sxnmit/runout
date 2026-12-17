#!/usr/bin/env bash
# The local gate: the official check before any merge into dev (LEAD.md, "The local gate";
# decision 0025). GitHub Actions runs only for pull requests into main.
#
#   .github/scripts/local-gate.sh <pr-number | sha> [options]
#
# It makes a clean checkout of that exact commit in a new temporary worktree (never a tree
# someone is working in), installs from the lockfile with `npm ci`, and runs the full gate
# from that checkout:
#   1. build      npx turbo run build      (every app, against a stand-in database address)
#   2. checks     npx turbo run lint typecheck test   (unit and PGlite tests in every package)
#   3. gate       node --test .github/scripts/*.test.mjs
#   4. races      the race files exactly as that commit's .github/workflows/ci.yml lists them,
#                 on a throwaway local Postgres 16
# Turbo runs with --force (no cache replayed from other worktrees) and --concurrency=2. The
# heavy steps run under `flock /tmp/team/heavy.lock` when that lock file exists.
#
# It needs no secrets: every step runs with a scrubbed environment (only PATH, HOME, locale,
# temp dir and the proxy and certificate settings that npm needs), and the checkout has no
# .env files because git never tracks them.
#
# The log's first lines give the sha, the time, the node, npm, git and Postgres versions and
# every command. At the end it prints a block to paste as a pull request comment:
#   Sign-off: Local gate: passed|failed
#   Head: <40-character sha>
#   <counts>, Log: <path>
#
# Options:
#   --post             post the block as a comment on the pull request (needs a PR number and
#                      `gh`; refuses when the PR's head moved during the run)
#   --keep             keep the temporary worktree (default: removed after the run)
#   --log-dir <dir>    where logs go (default /tmp/team/gate-logs, else $TMPDIR/local-gate)
#   --concurrency <n>  turbo tasks at once (default 2)
#   --skip-build       leave out step 1 (iterating only; the block then says "build: skipped"
#                      and never "passed")
# Environment: LOCAL_GATE_REPO (a clone of sxnmit/runout; default the clone you run it from),
#              RUNOUT_PG_BIN (Postgres 16 bin folder; default /usr/lib/postgresql/16/bin).
# Exit: 0 passed, 1 failed, 2 could not start (bad argument, unknown sha, install failed early).

set -u -o pipefail

REPO_SLUG=sxnmit/runout
CONCURRENCY=2
POST=0
KEEP=0
SKIP_BUILD=0
LOG_DIR=""
TARGET=""

usage() { sed -n '2,40p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }

while [ $# -gt 0 ]; do
  case "$1" in
    --post) POST=1 ;;
    --keep) KEEP=1 ;;
    --skip-build) SKIP_BUILD=1 ;;
    --log-dir) LOG_DIR=${2:?--log-dir needs a folder}; shift ;;
    --concurrency) CONCURRENCY=${2:?--concurrency needs a number}; shift ;;
    -h|--help) usage ;;
    -*) echo "local-gate: unknown option $1" >&2; exit 2 ;;
    *) [ -z "$TARGET" ] || { echo "local-gate: give one PR number or sha" >&2; exit 2; }; TARGET=$1 ;;
  esac
  shift
done
[ -n "$TARGET" ] || usage
case "$CONCURRENCY" in ''|*[!0-9]*) echo "local-gate: --concurrency must be a number" >&2; exit 2 ;; esac

REPO=${LOCAL_GATE_REPO:-$(git rev-parse --show-toplevel 2>/dev/null)}
[ -n "$REPO" ] && git -C "$REPO" rev-parse --git-dir >/dev/null 2>&1 || { echo "local-gate: run it inside a clone of $REPO_SLUG or set LOCAL_GATE_REPO" >&2; exit 2; }

# --- Which commit -------------------------------------------------------------------------
PR=""
if printf '%s' "$TARGET" | grep -qE '^[0-9]{1,6}$'; then
  PR=$TARGET
  SHA=$(gh api "repos/$REPO_SLUG/pulls/$PR" --jq .head.sha 2>/dev/null) || { echo "local-gate: could not read PR $PR's head with gh api" >&2; exit 2; }
  git -C "$REPO" fetch -q origin "+refs/pull/$PR/head:refs/local-gate/pr-$PR" || { echo "local-gate: could not fetch PR $PR" >&2; exit 2; }
elif printf '%s' "$TARGET" | grep -qE '^[0-9a-f]{7,40}$'; then
  SHA=$TARGET
  git -C "$REPO" cat-file -e "$SHA^{commit}" 2>/dev/null || git -C "$REPO" fetch -q origin "$SHA" 2>/dev/null || git -C "$REPO" fetch -q origin
else
  echo "local-gate: '$TARGET' is neither a PR number nor a sha" >&2; exit 2
fi
SHA=$(git -C "$REPO" rev-parse --verify -q "$SHA^{commit}") || { echo "local-gate: commit $TARGET not found" >&2; exit 2; }
SHORT=${SHA:0:7}

# --- Where the log goes --------------------------------------------------------------------
if [ -z "$LOG_DIR" ]; then
  if [ -d /tmp/team ]; then LOG_DIR=/tmp/team/gate-logs; else LOG_DIR=${TMPDIR:-/tmp}/local-gate; fi
fi
mkdir -p "$LOG_DIR" || exit 2
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
LOG="$LOG_DIR/${PR:+pr$PR-}$SHORT-$STAMP.log"
: > "$LOG"
log() { printf '%s\n' "$*" >> "$LOG"; }

# --- A clean checkout of exactly that commit -------------------------------------------------
TREE=$(mktemp -d "${TMPDIR:-/tmp}/local-gate-$SHORT-XXXXXX")
rmdir "$TREE"
cleanup() {
  if [ "$KEEP" = 0 ] && [ -d "$TREE" ]; then
    git -C "$REPO" worktree remove --force "$TREE" >/dev/null 2>&1 || rm -rf "$TREE"
    git -C "$REPO" worktree prune >/dev/null 2>&1
  fi
}
trap cleanup EXIT
git -C "$REPO" worktree add -q --detach "$TREE" "$SHA" >>"$LOG" 2>&1 || { echo "local-gate: could not make a worktree at $SHA (see $LOG)" >&2; exit 2; }
CHECKED_OUT=$(git -C "$TREE" rev-parse HEAD)
DIRTY=$(git -C "$TREE" status --porcelain | head -5)
if [ "$CHECKED_OUT" != "$SHA" ] || [ -n "$DIRTY" ]; then
  echo "local-gate: the checkout is not clean at $SHA" >&2; exit 2
fi

# --- Scrubbed environment: no secrets reach any step -----------------------------------------
PG_BIN=${RUNOUT_PG_BIN:-/usr/lib/postgresql/16/bin}
CLEAN_ENV=(env -i)
for v in PATH HOME USER LANG LC_ALL TERM TMPDIR http_proxy https_proxy HTTP_PROXY HTTPS_PROXY no_proxy NO_PROXY \
         NODE_EXTRA_CA_CERTS SSL_CERT_FILE NPM_CONFIG_USERCONFIG npm_config_noproxy npm_config_https_proxy npm_config_proxy npm_config_cafile; do
  [ -n "${!v+x}" ] && CLEAN_ENV+=("$v=${!v}")
done
# The apps build against the same stand-in database address the e2e specs use (no real project).
CLEAN_ENV+=(CI=1 DO_NOT_TRACK=1 TURBO_TELEMETRY_DISABLED=1 NEXT_TELEMETRY_DISABLED=1
            NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=e2e-test-key)

LOCK=()
if [ -e /tmp/team/heavy.lock ]; then LOCK=(flock /tmp/team/heavy.lock); fi

# The race files exactly as this commit's CI lists them.
RACES=$(grep -oE 'node --conditions=react-server --test .*' "$TREE/.github/workflows/ci.yml" 2>/dev/null | head -1 | sed 's/^node --conditions=react-server --test //')

CMD_INSTALL="npm ci --no-audit --no-fund --prefer-offline"
CMD_BUILD="npx turbo run build --concurrency=$CONCURRENCY --force --continue --cache-dir=.turbo/gate-cache"
CMD_CHECKS="npx turbo run lint typecheck test --concurrency=$CONCURRENCY --force --continue --cache-dir=.turbo/gate-cache"
CMD_GATE="node --test .github/scripts/*.test.mjs"
CMD_RACES="RUNOUT_PG_BIN=$PG_BIN node --conditions=react-server --test --test-concurrency=1 $RACES"

pg_version() { [ -x "$PG_BIN/postgres" ] && "$PG_BIN/postgres" --version || echo "not found at $PG_BIN"; }
log "# Local gate"
log "sha:      $SHA${PR:+ (PR #$PR head)}"
log "time:     $(date -u +%Y-%m-%dT%H:%M:%SZ)"
log "node:     $(node -v)"
log "npm:      $(npm -v)"
log "git:      $(git --version)"
log "postgres: $(pg_version)"
log "host:     $(uname -sr), $(nproc) cores"
log "checkout: $TREE (fresh detached worktree, clean)"
log "env:      scrubbed (env -i plus PATH, HOME, locale, proxy and CA settings); stand-in database address"
log "lock:     ${LOCK[*]:-none (no /tmp/team/heavy.lock)}"
log "commands, in order, from the checkout:"
log "  1. $CMD_INSTALL"
[ "$SKIP_BUILD" = 1 ] && log "  2. (build skipped by --skip-build)" || log "  2. $CMD_BUILD"
log "  3. $CMD_CHECKS"
log "  4. $CMD_GATE"
log "  5. $CMD_RACES"
log ""

run_step() { # name, then the command as one string; appends to the log and records the exit code
  local name=$1 cmd=$2 start rc
  start=$(date +%s)
  log "### $name: $cmd"
  ( cd "$TREE" && "${CLEAN_ENV[@]}" bash -c "$cmd" ) >>"$LOG" 2>&1
  rc=$?
  log "### $name exit=$rc ($(( $(date +%s) - start ))s)"
  log ""
  return $rc
}

echo "local-gate: $SHA${PR:+ (PR #$PR)}; log $LOG" >&2
run_step install "$CMD_INSTALL"; RC_INSTALL=$?
RC_BUILD=skip; RC_CHECKS=skip; RC_GATE=skip; RC_RACES=skip
if [ "$RC_INSTALL" = 0 ]; then
  # Heavy steps share one lock so local Postgres ports and memory never collide with other runs.
  HEAVY=$(mktemp)
  {
    echo 'set +e'
    declare -f log run_step
    declare -p LOG TREE CLEAN_ENV
    [ "$SKIP_BUILD" = 1 ] || echo "run_step build $(printf %q "$CMD_BUILD"); echo R_BUILD=\$? >> $HEAVY.rc"
    echo "run_step checks $(printf %q "$CMD_CHECKS"); echo R_CHECKS=\$? >> $HEAVY.rc"
    echo "run_step gate $(printf %q "$CMD_GATE"); echo R_GATE=\$? >> $HEAVY.rc"
    if [ -n "$RACES" ] && [ -x "$PG_BIN/initdb" ]; then
      echo "run_step races $(printf %q "$CMD_RACES"); echo R_RACES=\$? >> $HEAVY.rc"
    else
      echo "log '### races: not run (no race files in ci.yml or no Postgres 16 at $PG_BIN)'; echo R_RACES=missing >> $HEAVY.rc"
    fi
  } > "$HEAVY"
  : > "$HEAVY.rc"
  "${LOCK[@]}" bash "$HEAVY"
  # shellcheck disable=SC1090
  . "$HEAVY.rc"
  RC_BUILD=${R_BUILD:-skip}; RC_CHECKS=${R_CHECKS:-1}; RC_GATE=${R_GATE:-1}; RC_RACES=${R_RACES:-1}
  rm -f "$HEAVY" "$HEAVY.rc"
fi

# --- Counts -------------------------------------------------------------------------------
section() { awk -v s="### $1:" 'index($0,s)==1{on=1;next} /^### /{on=0} on' "$LOG"; }
tasks() { section "$1" | grep -E '^ *Tasks: ' | tail -1 | sed -E 's/^ *Tasks: *//'; }
node_counts() { # pass/total from node --test's summary lines
  local out pass fail total
  out=$(section "$1")
  pass=$(printf '%s\n' "$out" | grep -E '^# pass ' | tail -1 | awk '{print $3}')
  fail=$(printf '%s\n' "$out" | grep -E '^# fail ' | tail -1 | awk '{print $3}')
  total=$(printf '%s\n' "$out" | grep -E '^# tests ' | tail -1 | awk '{print $3}')
  [ -n "$total" ] && echo "${pass:-0}/$total pass, ${fail:-0} fail" || echo "no test summary"
}
pkg_counts() { # per package: name pass/total (skipped) from turbo's prefixed node --test lines
  section checks | sed -nE 's/^(@runout\/[a-z0-9-]+):test: # (tests|pass|fail|skipped) ([0-9]+).*/\1 \2 \3/p' |
    awk '{k=$1; sub("@runout/","",k); v[k" "$2]=$3; seen[k]=1}
         END{for (k in seen){s=k" "v[k" pass"]+0"/"v[k" tests"]+0; if (v[k" skipped"]>0) s=s" ("v[k" skipped"]" skipped)"; if (v[k" fail"]>0) s=s" ("v[k" fail"]" FAIL)"; print s}}' |
    sort | paste -sd, - | sed 's/,/, /g'
}
word() { case "$1" in 0) echo ok ;; skip) echo skipped ;; missing) echo "NOT RUN" ;; *) echo FAILED ;; esac; }

RESULT=passed
for rc in "$RC_INSTALL" "$RC_CHECKS" "$RC_GATE" "$RC_RACES"; do [ "$rc" = 0 ] || RESULT=failed; done
[ "$SKIP_BUILD" = 1 ] && RESULT=failed
[ "$SKIP_BUILD" = 1 ] || [ "$RC_BUILD" = 0 ] || RESULT=failed

if [ "$SKIP_BUILD" = 1 ]; then BUILD_LINE="skipped (--skip-build, so this run cannot pass)"
else BUILD_LINE="$(word "$RC_BUILD"), $(tasks build)"; fi
BLOCK="Sign-off: Local gate: $RESULT
Head: $SHA
Clean checkout at the head, npm ci from the lockfile: $(word "$RC_INSTALL")
Build (turbo build): $BUILD_LINE
Lint, typecheck, tests (turbo, --force): $(word "$RC_CHECKS"), $(tasks checks)
Tests by package: $(pkg_counts)
Gate tests: $(word "$RC_GATE"), $(node_counts gate)
Race tests (Postgres 16): $(word "$RC_RACES"), $(node_counts races)
Node $(node -v), npm $(npm -v), concurrency $CONCURRENCY. Log: $LOG

---
_Generated by [Claude Code](https://claude.ai/code)_"

{ echo ""; echo "### SUMMARY"; printf '%s\n' "$BLOCK"; } >> "$LOG"
printf '%s\n' "$BLOCK"

if [ "$POST" = 1 ]; then
  if [ -z "$PR" ]; then echo "local-gate: --post needs a PR number, not a sha" >&2
  else
    NOW=$(gh api "repos/$REPO_SLUG/pulls/$PR" --jq .head.sha 2>/dev/null)
    if [ "$NOW" != "$SHA" ]; then echo "local-gate: PR $PR's head moved to ${NOW:-?} during the run; not posting. Run again." >&2; exit 1
    else gh api "repos/$REPO_SLUG/issues/$PR/comments" -f body="$BLOCK" --jq .html_url
    fi
  fi
fi

[ "$RESULT" = passed ]
