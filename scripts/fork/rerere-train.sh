#!/usr/bin/env bash
set -euo pipefail

# Rebuilds git's rerere cache by replaying past upstream-merge commits in a
# disposable worktree. Never modifies the caller's checked-out branch or tree.

usage() {
	echo "usage: rerere-train.sh [--ref <ref>] [--upstream <ref>] [--max <n>] [<merge-sha>...]" >&2
	exit 2
}

REF="main"
UPSTREAM_REF="upstream/main"
MAX_MERGES=10
EXPLICIT_COMMITS=()

while [ $# -gt 0 ]; do
	case "$1" in
		--ref) REF="${2:-}"; shift 2 ;;
		--upstream) UPSTREAM_REF="${2:-}"; shift 2 ;;
		--max) MAX_MERGES="${2:-10}"; shift 2 ;;
		-h|--help) usage ;;
		*) EXPLICIT_COMMITS+=("$1"); shift ;;
	esac
done

REPO_ROOT="$(git rev-parse --show-toplevel)"
TMP_WT="$(mktemp -d "${TMPDIR:-/tmp}/bhq-rerere-train.XXXXXX")"
cleanup() {
	git -C "$REPO_ROOT" worktree remove --force "$TMP_WT" >/dev/null 2>&1 || rm -rf "$TMP_WT"
}
trap cleanup EXIT

COMMITS=()
if [ ${#EXPLICIT_COMMITS[@]} -gt 0 ]; then
	COMMITS=("${EXPLICIT_COMMITS[@]}")
else
	if git -C "$REPO_ROOT" rev-parse --verify "$REF" >/dev/null 2>&1; then
		while IFS= read -r sha; do
			[ -n "$sha" ] || continue
			p2="$(git -C "$REPO_ROOT" rev-parse --verify "${sha}^2" 2>/dev/null || true)"
			[ -n "$p2" ] || continue
			if git -C "$REPO_ROOT" rev-parse --verify "$UPSTREAM_REF" >/dev/null 2>&1; then
				p1="$(git -C "$REPO_ROOT" rev-parse --verify "${sha}^1" 2>/dev/null || true)"
				if git -C "$REPO_ROOT" merge-base --is-ancestor "$p2" "$UPSTREAM_REF" 2>/dev/null &&
					! git -C "$REPO_ROOT" merge-base --is-ancestor "$p1" "$UPSTREAM_REF" 2>/dev/null; then
					COMMITS+=("$sha")
				fi
			else
				COMMITS+=("$sha")
			fi
		done < <(git -C "$REPO_ROOT" rev-list --merges --first-parent --reverse "$REF")
	fi
fi

if [ ${#COMMITS[@]} -eq 0 ]; then
	echo "rerere-train: no upstream merge commits found"
	exit 0
fi

if [ ${#EXPLICIT_COMMITS[@]} -eq 0 ] && [ "$MAX_MERGES" -gt 0 ] && [ ${#COMMITS[@]} -gt "$MAX_MERGES" ]; then
	start=$(( ${#COMMITS[@]} - MAX_MERGES ))
	COMMITS=("${COMMITS[@]:$start}")
fi

git -C "$REPO_ROOT" worktree add --detach "$TMP_WT" "${COMMITS[0]}^1" >/dev/null 2>&1
trained=0
for sha in "${COMMITS[@]}"; do
	p1="$(git -C "$REPO_ROOT" rev-parse "${sha}^1")"
	p2="$(git -C "$REPO_ROOT" rev-parse "${sha}^2")"
	git -C "$TMP_WT" reset --hard "$p1" >/dev/null 2>&1
	git -C "$TMP_WT" clean -fd >/dev/null 2>&1
	if git -C "$TMP_WT" -c rerere.enabled=true merge --no-commit --no-ff "$p2" >/dev/null 2>&1; then
		git -C "$TMP_WT" merge --abort >/dev/null 2>&1 || git -C "$TMP_WT" reset --hard "$p1" >/dev/null 2>&1
		continue
	fi
	unmerged="$(git -C "$TMP_WT" diff --name-only --diff-filter=U)"
	if [ -n "$unmerged" ]; then
		while IFS= read -r file; do
			[ -n "$file" ] || continue
			if git -C "$REPO_ROOT" cat-file -e "${sha}:${file}" 2>/dev/null; then
				git -C "$TMP_WT" checkout "$sha" -- "$file" >/dev/null 2>&1
			else
				git -C "$TMP_WT" rm -f -- "$file" >/dev/null 2>&1 || true
			fi
		done <<< "$unmerged"
		git -C "$TMP_WT" -c rerere.enabled=true rerere >/dev/null 2>&1 || true
		trained=$((trained + 1))
	fi
	git -C "$TMP_WT" reset --hard "$p1" >/dev/null 2>&1
	git -C "$TMP_WT" clean -fd >/dev/null 2>&1
done

echo "rerere-train: replayed ${#COMMITS[@]} merge(s), recorded resolutions from ${trained}"
