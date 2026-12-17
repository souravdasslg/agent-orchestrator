#!/usr/bin/env bash
set -euo pipefail

# Merges upstream/main into a sync/<date> branch, auto-resolves generated files
# and the SQLite migration ledger, runs verification checks, and writes a sync
# report under fork/sync-reports/<YYYY-MM-DD>.md.
#
# Exit codes:
#   0  merge resolved cleanly and checks passed
#   2  unresolved merge conflicts remain
#   3  merge resolved cleanly, but one or more checks failed
#   70 unexpected abort (set -e / ERR trap)

trap 'echo "sync-upstream: unexpected failure at line $LINENO" >&2; exit 70' ERR

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOOL_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

DRY_RUN=0
IN_PLACE=0
NO_CHECKS=0
NO_FETCH=0
NO_TRAIN=0
BASE_REF=""
UPSTREAM_REF="upstream/main"
TRAIN_REF=""
TRAIN_COMMITS=()
REPORT_PATH=""
BRANCH_NAME=""
WORKTREE_DIR=""
DATE_STR="$(date +%Y-%m-%d)"

usage() {
	cat >&2 <<'EOF'
usage: sync-upstream.sh [options]
  --dry-run              Run in a temp worktree; leave no branch or checkout edits behind
  --in-place             Operate in the current checkout (for CI); refuses dirty trees
  --worktree <dir>       Worktree path for local runs (default: sibling ../sync-<date>)
  --base <ref>           Base branch or commit (default: main or HEAD)
  --upstream <ref>       Upstream ref or commit (default: upstream/main)
  --no-fetch             Skip git fetch
  --no-checks            Skip verification checks
  --no-train             Skip rerere training
  --train-ref <ref>      Ref to train rerere from (default: base)
  --train-commit <sha>   Explicit merge commit to train rerere from (repeatable)
  --branch <name>        Sync branch name (default: sync/<YYYY-MM-DD>)
  --report <path>        Report output path
EOF
	exit 2
}

while [ $# -gt 0 ]; do
	case "$1" in
		--dry-run) DRY_RUN=1; shift ;;
		--in-place) IN_PLACE=1; shift ;;
		--worktree) WORKTREE_DIR="${2:-}"; shift 2 ;;
		--no-checks) NO_CHECKS=1; shift ;;
		--no-fetch) NO_FETCH=1; shift ;;
		--no-train) NO_TRAIN=1; shift ;;
		--base) BASE_REF="${2:-}"; shift 2 ;;
		--upstream) UPSTREAM_REF="${2:-}"; shift 2 ;;
		--train-ref) TRAIN_REF="${2:-}"; shift 2 ;;
		--train-commit) TRAIN_COMMITS+=("${2:-}"); shift 2 ;;
		--branch) BRANCH_NAME="${2:-}"; shift 2 ;;
		--report) REPORT_PATH="${2:-}"; shift 2 ;;
		-h|--help) usage ;;
		*) echo "unknown option: $1" >&2; usage ;;
	esac
done

REPO_ROOT="$(git rev-parse --show-toplevel)"
if [ -z "$BASE_REF" ]; then
	if git -C "$REPO_ROOT" rev-parse --verify main >/dev/null 2>&1; then
		BASE_REF="main"
	else
		BASE_REF="HEAD"
	fi
fi
[ -n "$BRANCH_NAME" ] || BRANCH_NAME="sync/${DATE_STR}"

if [ "$DRY_RUN" -eq 0 ] && [ "$IN_PLACE" -eq 1 ]; then
	if [ -n "$(git -C "$REPO_ROOT" status --porcelain)" ]; then
		echo "sync-upstream: refusing to run --in-place on a dirty working tree" >&2
		exit 70
	fi
fi

# 1. Fetch upstream unless skipped or given a raw commit SHA already present locally.
if [ "$NO_FETCH" -eq 0 ]; then
	if [[ "$UPSTREAM_REF" =~ ^[0-9a-f]{7,40}$ ]] && git -C "$REPO_ROOT" cat-file -e "${UPSTREAM_REF}^{commit}" 2>/dev/null; then
		:
	else
		git -C "$REPO_ROOT" fetch upstream main
		git -C "$REPO_ROOT" fetch upstream --tags
		if git -C "$REPO_ROOT" ls-remote --heads upstream stable | grep -q 'refs/heads/stable'; then
			git -C "$REPO_ROOT" fetch upstream stable:refs/remotes/upstream/stable
		fi
	fi
fi

BASE_SHA="$(git -C "$REPO_ROOT" rev-parse "${BASE_REF}^{commit}")"
UPSTREAM_SHA="$(git -C "$REPO_ROOT" rev-parse "${UPSTREAM_REF}^{commit}")"

# 2. Train rerere before attempting the merge.
if [ "$NO_TRAIN" -eq 0 ]; then
	if [ ${#TRAIN_COMMITS[@]} -gt 0 ]; then
		bash "$SCRIPT_DIR/rerere-train.sh" "${TRAIN_COMMITS[@]}"
	else
		bash "$SCRIPT_DIR/rerere-train.sh" --ref "${TRAIN_REF:-$BASE_REF}" --upstream "$UPSTREAM_REF"
	fi
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/bhq-sync-run.XXXXXX")"
RESOLUTIONS_FILE="$TMP_DIR/resolutions.tsv"
CHECKS_FILE="$TMP_DIR/checks.tsv"
BACKUP_DIR="$TMP_DIR/conflict-backups"
: > "$RESOLUTIONS_FILE"
: > "$CHECKS_FILE"
mkdir -p "$BACKUP_DIR"

WORK_DIR="$REPO_ROOT"
TEMP_WT=""
DRY_REPORT_TMP=""

cleanup() {
	if [ -n "$TEMP_WT" ]; then
		git -C "$REPO_ROOT" worktree remove --force "$TEMP_WT" >/dev/null 2>&1 || rm -rf "$TEMP_WT"
	fi
	rm -rf "$TMP_DIR"
}
trap cleanup EXIT

if [ "$DRY_RUN" -eq 1 ]; then
	TEMP_WT="$TMP_DIR/worktree"
	git -C "$REPO_ROOT" worktree add --detach "$TEMP_WT" "$BASE_SHA" >/dev/null 2>&1
	WORK_DIR="$TEMP_WT"
	if [ -z "$REPORT_PATH" ]; then
		DRY_REPORT_TMP="$TMP_DIR/dry-run-report.md"
		REPORT_PATH="$DRY_REPORT_TMP"
	fi
elif [ "$IN_PLACE" -eq 1 ]; then
	if git -C "$REPO_ROOT" show-ref --verify --quiet "refs/heads/${BRANCH_NAME}"; then
		git -C "$REPO_ROOT" checkout "$BRANCH_NAME"
	else
		git -C "$REPO_ROOT" checkout -b "$BRANCH_NAME" "$BASE_SHA"
	fi
	WORK_DIR="$REPO_ROOT"
	[ -n "$REPORT_PATH" ] || REPORT_PATH="${WORK_DIR}/fork/sync-reports/${DATE_STR}.md"
else
	[ -n "$WORKTREE_DIR" ] || WORKTREE_DIR="$(dirname "$REPO_ROOT")/sync-${DATE_STR}"
	if git -C "$REPO_ROOT" show-ref --verify --quiet "refs/heads/${BRANCH_NAME}"; then
		git -C "$REPO_ROOT" worktree add "$WORKTREE_DIR" "$BRANCH_NAME"
	else
		git -C "$REPO_ROOT" worktree add -b "$BRANCH_NAME" "$WORKTREE_DIR" "$BASE_SHA"
	fi
	WORK_DIR="$WORKTREE_DIR"
	[ -n "$REPORT_PATH" ] || REPORT_PATH="${WORK_DIR}/fork/sync-reports/${DATE_STR}.md"
fi

# Offline guards apply locally; CI may fetch updated dependencies.
GO_ENV=(GOPROXY=off)
NPM_ENV=(npm_config_offline=true)
if [ "${CI:-}" = "true" ]; then
	GO_ENV=()
	NPM_ENV=()
fi

# 3. Merge upstream with rerere enabled and explicit 2-way conflict markers.
MERGE_OUT="$TMP_DIR/merge.out"
MERGE_STATUS=0
LC_ALL=C git -C "$WORK_DIR" -c rerere.enabled=true -c rerere.autoupdate=true -c merge.conflictStyle=merge merge --no-commit --no-ff "$UPSTREAM_SHA" >"$MERGE_OUT" 2>&1 || MERGE_STATUS=$?
cat "$MERGE_OUT"

UNMERGED_NOW="$(git -C "$WORK_DIR" diff --name-only --diff-filter=U)"
MERGE_HEAD_PATH="$(git -C "$WORK_DIR" rev-parse --path-format=absolute --git-path MERGE_HEAD)"
if [ "$MERGE_STATUS" -ne 0 ] && [ ! -f "$MERGE_HEAD_PATH" ] && [ -z "$UNMERGED_NOW" ]; then
	echo "sync-upstream: git merge failed before entering a merge state" >&2
	exit 70
fi

is_unmerged() {
	grep -Fxq "$1" <<< "$(git -C "$WORK_DIR" diff --name-only --diff-filter=U)"
}

record_resolution() {
	printf '%s\t%s\n' "$1" "$2" >> "$RESOLUTIONS_FILE"
}

while IFS= read -r resolved_file; do
	[ -n "$resolved_file" ] || continue
	record_resolution "$resolved_file" "auto-resolved (git rerere)"
done < <(sed -nE "s/^(Resolved|Staged) '(.+)' using previous resolution\./\2/p" "$MERGE_OUT")

UPSTREAM_CHANGED_FILES="$(git -C "$WORK_DIR" diff --name-only "$BASE_SHA" "$UPSTREAM_SHA" || true)"
upstream_touched() {
	grep -Eq "$1" <<< "$UPSTREAM_CHANGED_FILES"
}

# 4a. Migration ledger union.
LEDGER="backend/internal/storage/sqlite/migrate_burned_versions_test.go"
if is_unmerged "$LEDGER"; then
	node "$SCRIPT_DIR/resolve-ledger.mjs" "$WORK_DIR/$LEDGER"
	git -C "$WORK_DIR" add -- "$LEDGER"
	record_resolution "$LEDGER" "auto-resolved (union sorted by migration version + gofmt)"
fi

# 4b. sqlc generated files (when conflicted OR when upstream changed migrations/queries).
SQLC_CONFLICTED="$(git -C "$WORK_DIR" diff --name-only --diff-filter=U -- 'backend/internal/storage/sqlite/gen/' || true)"
if [ -n "$SQLC_CONFLICTED" ] || upstream_touched '^backend/internal/storage/sqlite/(migrations|queries|sqlc\.yaml)'; then
	if [ -n "$SQLC_CONFLICTED" ]; then
		while IFS= read -r f; do
			[ -n "$f" ] || continue
			git -C "$WORK_DIR" checkout --theirs -- "$f"
		done <<< "$SQLC_CONFLICTED"
	fi
	SQLC_OK=1
	if [ "${CI:-}" = "true" ]; then
		(cd "$WORK_DIR" && npm run sqlc) || SQLC_OK=0
	else
		(cd "$WORK_DIR" && GOPROXY="file:///Volumes/Felix/.go-cache/mod/cache/download" GOSUMDB=off npm_config_offline=true npm run sqlc) || SQLC_OK=0
	fi
	if [ "$SQLC_OK" -eq 1 ]; then
		git -C "$WORK_DIR" add -- backend/internal/storage/sqlite/gen/
		if [ -n "$SQLC_CONFLICTED" ]; then
			while IFS= read -r f; do
				[ -n "$f" ] || continue
				record_resolution "$f" "auto-resolved (regenerated with sqlc)"
			done <<< "$SQLC_CONFLICTED"
		fi
	fi
fi

# 4c. OpenAPI spec + frontend API schema (when conflicted OR when upstream changed apispec/controllers).
OPENAPI="backend/internal/httpd/apispec/openapi.yaml"
SCHEMA_TS="frontend/src/api/schema.ts"
if is_unmerged "$OPENAPI" || is_unmerged "$SCHEMA_TS" || upstream_touched '^backend/internal/httpd/(apispec|controllers)/'; then
	is_unmerged "$OPENAPI" && git -C "$WORK_DIR" checkout --theirs -- "$OPENAPI"
	is_unmerged "$SCHEMA_TS" && git -C "$WORK_DIR" checkout --theirs -- "$SCHEMA_TS"

	SWAPPED_GO=()
	while IFS= read -r gf; do
		[ -n "$gf" ] || continue
		mkdir -p "$BACKUP_DIR/$(dirname "$gf")"
		cp "$WORK_DIR/$gf" "$BACKUP_DIR/$gf"
		git -C "$WORK_DIR" show ":2:$gf" > "$WORK_DIR/$gf" 2>/dev/null || true
		SWAPPED_GO+=("$gf")
	done < <(git -C "$WORK_DIR" diff --name-only --diff-filter=U -- 'backend/*.go' 'backend/**/*.go' || true)

	API_OK=1
	if ! (cd "$WORK_DIR/backend" && env ${GO_ENV[@]+"${GO_ENV[@]}"} go generate ./internal/httpd/apispec/...); then
		API_OK=0
	fi

	for gf in ${SWAPPED_GO[@]+"${SWAPPED_GO[@]}"}; do
		cp "$BACKUP_DIR/$gf" "$WORK_DIR/$gf"
	done

	if [ "$API_OK" -eq 1 ]; then
		OPENAPI_TS_BIN="$WORK_DIR/node_modules/.bin/openapi-typescript"
		[ -x "$OPENAPI_TS_BIN" ] || OPENAPI_TS_BIN="$TOOL_ROOT/node_modules/.bin/openapi-typescript"
		"$OPENAPI_TS_BIN" "$WORK_DIR/$OPENAPI" -o "$WORK_DIR/$SCHEMA_TS"
		git -C "$WORK_DIR" add -- "$OPENAPI" "$SCHEMA_TS"
		record_resolution "$OPENAPI" "auto-resolved (regenerated via go generate)"
		record_resolution "$SCHEMA_TS" "auto-resolved (regenerated via openapi-typescript)"
	fi
fi

# 4d. TanStack route tree (when conflicted OR when upstream changed routes/).
ROUTE_TREE="frontend/src/renderer/routeTree.gen.ts"
if is_unmerged "$ROUTE_TREE" || upstream_touched '^frontend/src/renderer/routes/'; then
	is_unmerged "$ROUTE_TREE" && git -C "$WORK_DIR" checkout --theirs -- "$ROUTE_TREE"
	SWAPPED_ROUTES=()
	while IFS= read -r rf; do
		[ -n "$rf" ] || continue
		mkdir -p "$BACKUP_DIR/$(dirname "$rf")"
		cp "$WORK_DIR/$rf" "$BACKUP_DIR/$rf"
		git -C "$WORK_DIR" show ":2:$rf" > "$WORK_DIR/$rf" 2>/dev/null || true
		SWAPPED_ROUTES+=("$rf")
	done < <(git -C "$WORK_DIR" diff --name-only --diff-filter=U -- 'frontend/src/renderer/routes/' || true)

	ROUTE_OK=1
	if ! node "$SCRIPT_DIR/gen-route-tree.mjs" "$WORK_DIR/frontend"; then
		ROUTE_OK=0
	fi

	for rf in ${SWAPPED_ROUTES[@]+"${SWAPPED_ROUTES[@]}"}; do
		cp "$BACKUP_DIR/$rf" "$WORK_DIR/$rf"
	done

	if [ "$ROUTE_OK" -eq 1 ]; then
		git -C "$WORK_DIR" add -- "$ROUTE_TREE"
		record_resolution "$ROUTE_TREE" "auto-resolved (regenerated via @tanstack/router-generator)"
	fi
fi

# 4e. Frontend package-lock.json.
LOCKFILE="frontend/package-lock.json"
PKG_JSON="frontend/package.json"
if is_unmerged "$LOCKFILE"; then
	node --input-type=module -e '
		import { execFileSync } from "node:child_process";
		import { writeFileSync } from "node:fs";
		const [workDir, rel, outPath] = process.argv.slice(1);
		const ours = JSON.parse(execFileSync("git", ["-C", workDir, "show", `:2:${rel}`], { encoding: "utf8" }));
		const theirs = JSON.parse(execFileSync("git", ["-C", workDir, "show", `:3:${rel}`], { encoding: "utf8" }));
		if (ours.packages && theirs.packages) {
			for (const [k, v] of Object.entries(ours.packages)) {
				if (k && !(k in theirs.packages)) theirs.packages[k] = v;
			}
		}
		writeFileSync(outPath, `${JSON.stringify(theirs, null, 2)}\n`);
	' "$WORK_DIR" "$LOCKFILE" "$WORK_DIR/$LOCKFILE"
	PKG_SWAPPED=0
	if is_unmerged "$PKG_JSON"; then
		mkdir -p "$BACKUP_DIR/$(dirname "$PKG_JSON")"
		cp "$WORK_DIR/$PKG_JSON" "$BACKUP_DIR/$PKG_JSON"
		node --input-type=module -e '
			import { execFileSync } from "node:child_process";
			import { writeFileSync } from "node:fs";
			const [workDir, rel, outPath] = process.argv.slice(1);
			const ours = JSON.parse(execFileSync("git", ["-C", workDir, "show", `:2:${rel}`], { encoding: "utf8" }));
			const theirs = JSON.parse(execFileSync("git", ["-C", workDir, "show", `:3:${rel}`], { encoding: "utf8" }));
			for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
				if (ours[field] || theirs[field]) theirs[field] = { ...(ours[field] ?? {}), ...(theirs[field] ?? {}) };
			}
			writeFileSync(outPath, `${JSON.stringify(theirs, null, 2)}\n`);
		' "$WORK_DIR" "$PKG_JSON" "$WORK_DIR/$PKG_JSON"
		PKG_SWAPPED=1
	fi
	LOCK_OK=1
	if ! (cd "$WORK_DIR/frontend" && env ${NPM_ENV[@]+"${NPM_ENV[@]}"} npm install --package-lock-only --ignore-scripts --prefer-offline >/dev/null 2>&1); then
		LOCK_OK=0
	fi
	if [ "$PKG_SWAPPED" -eq 1 ]; then
		cp "$BACKUP_DIR/$PKG_JSON" "$WORK_DIR/$PKG_JSON"
	fi
	if [ "$LOCK_OK" -eq 1 ]; then
		git -C "$WORK_DIR" add -- "$LOCKFILE"
		record_resolution "$LOCKFILE" "auto-resolved (upstream lockfile + npm install --package-lock-only)"
	fi
fi

UNRESOLVED="$(git -C "$WORK_DIR" diff --name-only --diff-filter=U)"

# 5. Run checks when requested and no conflicts remain.
run_check() {
	local name="$1"
	shift
	local out rc=0
	out="$("$@" 2>&1)" || rc=$?
	if [ "$rc" -eq 0 ]; then
		local summary
		summary="$(printf '%s\n' "$out" | grep -E 'Test Files|Tests |passed|hook-surface:|brand-text:|catalogs,' | tail -n 1 || true)"
		printf '%s\tPASS\t%s\n' "$name" "$summary" >> "$CHECKS_FILE"
		return 0
	else
		local summary
		summary="$(printf '%s\n' "$out" | tail -n 3 | tr '\n' ' ')"
		printf '%s\tFAIL\t%s\n' "$name" "$summary" >> "$CHECKS_FILE"
		return 1
	fi
}

CHECKS_FAILED=0
if [ "$NO_CHECKS" -eq 0 ] && [ -z "$UNRESOLVED" ]; then
	if [ -d "$WORK_DIR/frontend/node_modules" ]; then
		run_check "frontend typecheck" bash -c "cd '$WORK_DIR/frontend' && env ${NPM_ENV[*]:-} npm run typecheck && env ${NPM_ENV[*]:-} npm run typecheck:e2e" || CHECKS_FAILED=1
		run_check "design-system guard" bash -c "cd '$WORK_DIR/frontend' && env ${NPM_ENV[*]:-} npx --no-install vitest run src/renderer/design-system-guard.test.ts" || CHECKS_FAILED=1
		if [ -f "$WORK_DIR/scripts/fork/fork-check.mjs" ]; then
			run_check "fork:check" bash -c "cd '$WORK_DIR' && env ${GO_ENV[*]:-} ${NPM_ENV[*]:-} node scripts/fork/fork-check.mjs --root '$WORK_DIR' --base '$UPSTREAM_SHA' --no-count-check" || CHECKS_FAILED=1
		fi
	else
		printf '%s\tSKIP\t%s\n' "frontend checks" "frontend/node_modules not present in temp worktree" >> "$CHECKS_FILE"
	fi
	run_check "go build & vet" bash -c "cd '$WORK_DIR/backend' && env ${GO_ENV[*]:-} go build ./... && env ${GO_ENV[*]:-} go vet ./..." || CHECKS_FAILED=1

	HOOKED_GO_PKGS=()
	GO_HOOK_COUNT=0
	if [ -f "$WORK_DIR/FORK-HOOKS.md" ]; then
		while IFS= read -r pkg; do
			[ -n "$pkg" ] || continue
			if [[ "$pkg" == COUNT:* ]]; then
				GO_HOOK_COUNT="${pkg#COUNT:}"
			else
				HOOKED_GO_PKGS+=("$pkg")
			fi
		done < <(
			node --input-type=module -e '
				import { existsSync, readFileSync } from "node:fs";
				import { dirname, resolve } from "node:path";
				import { pathToFileURL } from "node:url";
				const { parseRegistry } = await import(pathToFileURL(process.argv[2]).href);
				const root = process.argv[1];
				const files = parseRegistry(readFileSync(resolve(root, "FORK-HOOKS.md"), "utf8"));
				const pkgs = new Set();
				let goFiles = 0;
				for (const f of files) {
					if (!f.startsWith("backend/") || !f.endsWith(".go")) continue;
					goFiles += 1;
					const dir = dirname(f.slice("backend/".length));
					if (existsSync(resolve(root, "backend", dir))) pkgs.add("./" + dir);
				}
				console.log("COUNT:" + goFiles);
				for (const p of [...pkgs].sort()) console.log(p);
			' "$WORK_DIR" "$SCRIPT_DIR/hook-surface.mjs"
		)
	fi
	if [ "$GO_HOOK_COUNT" -gt 0 ] && [ ${#HOOKED_GO_PKGS[@]} -eq 0 ]; then
		printf '%s\tFAIL\t%s\n' "go test hooked packages" "FORK-HOOKS.md lists $GO_HOOK_COUNT Go files but 0 packages resolved" >> "$CHECKS_FILE"
		CHECKS_FAILED=1
	elif [ ${#HOOKED_GO_PKGS[@]} -gt 0 ]; then
		run_check "go test hooked packages" bash -c "cd '$WORK_DIR/backend' && env ${GO_ENV[*]:-} GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=commit.gpgsign GIT_CONFIG_VALUE_0=false go test ${HOOKED_GO_PKGS[*]}" || CHECKS_FAILED=1
	fi
elif [ "$NO_CHECKS" -eq 0 ] && [ -n "$UNRESOLVED" ]; then
	printf '%s\tSKIP\t%s\n' "checks" "skipped while unresolved conflicts remain" >> "$CHECKS_FILE"
fi

# 6. Write report.
node "$SCRIPT_DIR/sync-report.mjs" \
	--repo "$WORK_DIR" \
	--base "$BASE_SHA" \
	--upstream "$UPSTREAM_SHA" \
	--date "$DATE_STR" \
	--resolutions "$RESOLUTIONS_FILE" \
	--checks "$CHECKS_FILE" \
	--out "$REPORT_PATH"

if [ -n "$DRY_REPORT_TMP" ]; then
	cat "$DRY_REPORT_TMP"
fi

if [ -n "$UNRESOLVED" ]; then
	echo "sync-upstream: unresolved conflicts remain:"
	while IFS= read -r u; do
		[ -n "$u" ] || continue
		printf '  %s\n' "$u"
	done <<< "$UNRESOLVED"
	exit 2
fi

if [ "$CHECKS_FAILED" -ne 0 ]; then
	echo "sync-upstream: merge resolved cleanly, but one or more checks failed (see $REPORT_PATH)"
	exit 3
fi

echo "sync-upstream: merge and checks succeeded (report: $REPORT_PATH)"
