# Builder HQ

Builder HQ is an independent fork of [Agent Orchestrator](https://github.com/OrchestratorInc/agent-orchestrator), licensed under Apache License 2.0. It is not the official app and is not made or supported by Orchestrator.inc.

## What it adds

**Crew.** Each project gets a small team of named agents: a Captain, a Designer, a Builder, QA and a Reviewer to start with, plus any you write yourself. Every member is a full agent with its own session and a clean context. They know who else is on the team, talk to each other in a shared room for each job, and you can watch that room live and join in. Paste a Figma link and the Designer is pulled in; the Captain plans the job and waits for your yes before anyone writes code.

Work in progress. The first piece is the Crew page and room, running on sample data in the browser preview.

## Staying in sync

`main` is this fork's own line. Upstream's `main` is merged into it regularly so fixes keep arriving while fork logic stays isolated in fork files and registered one-line hooks (`FORK-HOOKS.md`).

### Daily sync pull request

`.github/workflows/fork-sync.yml` runs daily (and on manual dispatch) using `scripts/fork/sync-upstream.sh`. It never auto-merges:

- When the merge resolves cleanly, it pushes `sync/<YYYY-MM-DD>` and opens or updates one pull request to `main` labelled `upstream-sync` with `fork/sync-reports/<YYYY-MM-DD>.md` as its body.
- When hooked files conflict, it opens an issue with the same report listing each conflicting file and the upstream commits behind it. Resolve locally with `scripts/fork/sync-upstream.sh`; git `rerere` records each resolution so future runs can reuse it.

Read these sections of the report before merging:

1. **Upstream commits touching hooked files** and **Conflicts and resolutions** — verify every hook stayed intact.
2. **Stable-release fixes now in** — confirms which tagged upstream fixes landed.
3. **Checks** and **Brand-text and locale overlay** — `npm run fork:check` must be clean before merging to `main` (any brand-text miss or unregistered upstream edit fails `fork:check`).

### Stable-release alerts and hotfixes

`.github/workflows/fork-stable-alert.yml` watches upstream `vX.Y.Z` stable tags daily and opens one issue per tag (`Upstream vX.Y.Z: N fixes, M not yet in Builder HQ`), marking commits not yet in `main`, commits touching hooked files, and commits matching high-risk terms (`fail closed`, `crash`, `leak`, `injection`, `auth`, `token`, `permission`, `sandbox`, `webhook`, `data loss`, `revert`).

When an alert lists a fix you need immediately:

- Either run a full sync now (`bash scripts/fork/sync-upstream.sh`), or
- Cherry-pick that commit by its `(#NNNN)` PR commit onto a branch named `sync/hotfix-<n>`, run `npm run fork:check`, and merge it into `main`.

### Conflict rules

- **Generated files** (`backend/internal/httpd/apispec/openapi.yaml`, `frontend/src/api/schema.ts`, `backend/internal/storage/sqlite/gen/*`, `frontend/src/renderer/routeTree.gen.ts`, `frontend/package-lock.json`): take upstream's version and regenerate (`npm run sqlc`, `npm run api`, `scripts/fork/gen-route-tree.mjs`, `npm install --package-lock-only --ignore-scripts`). Never hand-merge them.
- **Locales** (`frontend/src/renderer/i18n/*.json`): never edit upstream's catalogs. All fork strings live in `frontend/src/renderer/i18n/fork/*.json`, so upstream locale files match the merge base and never conflict.
- **SQLite migration ledger** (`backend/internal/storage/sqlite/migrate_burned_versions_test.go`): take the union of both sides' `shippedMigrations` lines sorted by version number, then run `gofmt -w`.
- **Hooked upstream files** (`FORK-HOOKS.md`): keep upstream's change and re-add our hook line. Register any newly touched upstream file in `FORK-HOOKS.md`.
- **Styles** (`frontend/src/renderer/styles.css`): never edit it. Put fork styles in `frontend/src/renderer/fork/fork.css`.

### GitHub Actions setup (`FORK_SYNC_TOKEN`)

GitHub refuses pushes through the default `GITHUB_TOKEN` that touch `.github/workflows/*`, and upstream merges occasionally update workflows. To enable the automated sync workflows on this fork:

1. Enable GitHub Actions and scheduled workflows on the fork (Settings → Actions → General).
2. Disable upstream release/deploy workflows that should not run on this fork (keep `fork-sync.yml`, `fork-stable-alert.yml`, `ci.yml`, `public-boundary.yml`, and `gitleaks.yml`):
   - `gh workflow disable deploy-docs.yml` (otherwise every push to `main` deploys upstream docs to Pages)
   - `gh workflow disable build-artifacts.yml host-packages.yml harness-release-feeds.yml release-latest-guard.yml contributor-project.yml`
3. Protect `main` with branch protection (require pull requests and disallow direct pushes) so a compromised token can never push straight to `main`.
4. Create a **fine-grained personal access token** scoped to **Only select repositories** → this fork repository, with these exact repository permissions:
   - **Contents**: Read and write (push `sync/<date>` branches and commits)
   - **Workflows**: Read and write (push upstream changes under `.github/workflows/*`)
   - **Pull requests**: Read and write (open and update the `upstream-sync` pull request)
   - **Issues**: Read and write (open conflict issues and stable-release alerts)
   - **Metadata**: Read-only (granted automatically)
5. Save the token as the repository secret `FORK_SYNC_TOKEN`. Note that fine-grained PATs expire (maximum 1 year, recommended 90 days): when expired, `fork-sync.yml`'s publish step fails with HTTP `401 Bad credentials` or `403 Resource not accessible by personal access token`; rotate the token and update the secret.

### Building fork vs. upstream control

- Every desktop `start`, `package`, and `make` command builds Builder HQ (`VITE_AO_SHELL=1`) by default.
- To build or run upstream's unmodified control for comparison, pass `VITE_AO_SHELL=0` explicitly (`VITE_AO_SHELL=0 npm --prefix frontend run dev:web`).

### Updating your local dev app after a merge

1. Pull the merged `main` into your dev checkout.
2. Stop the running dev app cleanly (including the Electron main process and dev daemon).
3. Refresh dependencies and generated/native outputs (`cd frontend && npm run dev:warm` or rebuild the daemon and predev outputs).
4. Start the dev app and verify startup, daemon health, and any hooked surfaces touched by the merge.

## Licence

Apache License 2.0, the same as upstream. Files we changed are marked by the git history of `main`. The Orchestrator.inc name and logo belong to their owners; user-facing surfaces in this fork present the Builder HQ name while preserving upstream technical identifiers (bundle IDs, schemes, CLI binary `ao`, and existing Keychain item names) for compatibility.
