# @pedro_klein/pi-memory

## 1.0.1

### Patch Changes

- d2f42b8: Separate default memory storage by Pi agent directory while preserving the standard agent's existing database and trusted project overrides. Add explicit SDK factory configuration, startup storage diagnostics, fail-closed initialization, and bounded concurrent SQLite startup with legacy-database and real multi-process regression tests.
- 5460bd5: Treat project slugs literally in scoped memory queries, escaping SQL LIKE metacharacters so underscores cannot match other projects. Match pinned memories against the complete project prefix so repository names containing dots are injected consistently with memory tools.

## 1.0.0

### Major Changes

- 1930a43: Replace automatic session mining with a curated fact store featuring scoped search, pinned context, pagination, and credential rejection.

## Unreleased

### Major Changes

- Replace automatic session mining with an explicit curated fact store.
- Scope searches to global plus current-repository facts by default, with opt-in cross-repository search and pagination.
- Reject credential-shaped values before persistence.
- Inject only pinned global and current-project facts.
- Remove Dream, session consolidation, lesson tools, category-map behavior, and nested model calls. Legacy database tables remain untouched during upgrades.

## 0.2.1

### Patch Changes

- pi-task: Improve tool usability for agents with 6 new actions:

  - `add` — append tasks to existing plan (no more recreating the whole plan)
  - `start` — mark task as in-progress
  - `add-subtasks` — clearer alias for `expand`
  - `bulk-complete` / `bulk-skip` — complete/skip multiple tasks at once
  - `delete-plan` — permanently remove a plan from disk

  Also improved promptGuidelines to teach agents the full lifecycle.

  pi-memory: Add `dev` watch script.

## 0.2.0

### Minor Changes

- fb8198c: Standardize all packages for npm publishing

  Every package now follows the same canonical structure:

  - Source moved to `src/` directory (pi loads TypeScript directly)
  - All `@mariozechner/*` imports replaced with `@earendil-works/*`
  - Added `tsconfig.json`, `tsup.config.ts`, `vitest.config.ts` to each package
  - Normalized `package.json`: proper `exports`, `files: ["src"]`, `pi.extensions`, `repository`, `homepage`
  - README rewritten with structured sections (Install → What it provides → Config → How it works → Development)
  - Added unit tests to every package (531 tests total across 14 packages)
  - Fixed `pi.skills` manifest in pi-repos, `pi.prompts` manifest in pi-modes
  - Fixed pi-readonly-bash (was missing version, main, files, scripts)
  - Added `mkdir` to bash policy denylist (pi-readonly-bash bug fix)
