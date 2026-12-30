# PROJECT KNOWLEDGE BASE

**Generated:** 2026-07-15

## PRIMARY MISSION

This repository is the source of the distributable **1st-pi preset**. Work performed here must improve the preset for its users.

- **Do not treat a local runtime setting as the implementation.** Editing `~/.pi/agent/settings.json`, `~/.pi/workflows/settings.json`, session state, or another machine-local file can be used to reproduce or verify behavior, but it does not complete a repository task.
- When a requested behavior should be a 1st-pi default, implement it in tracked preset source such as `package.json`, `extensions/`, `skills/`, `prompts/`, `themes/`, scripts, or documentation.
- Preset defaults should normally apply only when the user has not made an explicit choice. Preserve explicit user configuration unless the product requirement says otherwise.
- Verify both fresh-install behavior and preservation of existing user preferences where defaults or migrations are involved.

## OVERVIEW

Project: **1st-pi**

A Pi Package that bundles and distributes a curated coding-agent preset: TypeScript extensions, community-extension adapters, skills, prompt templates, and themes.

Stack:

- Node.js with ESM (`"type": "module"`)
- TypeScript Pi extensions loaded directly by Pi
- JavaScript resource-sync tooling
- npm package manifest and lockfile
- Markdown skills and documentation
- JSON Pi themes

There is currently no repository-level compiler, linter, formatter, or unit test suite. Validation is `npm run smoke` (isolated SDK load, ownership, defaults, surface snapshot), resource drift checks, `npm run check:outdated`, npm audit, and package dry-runs.

## STRUCTURE

- `package.json`: npm metadata, dependencies, and the authoritative `pi.extensions`, `pi.skills`, `pi.prompts`, and `pi.themes` inventory.
- `extensions/`: preset-owned Pi extensions and behavior defaults.
- `extensions/packages/`: thin adapters around community packages. Keep adapters small; do not copy upstream implementations.
- `skills/<name>/SKILL.md`: bundled skills. Some are synchronized from dependencies.
- `prompts/`: slash-command prompt templates.
- `themes/`: publishable theme resources synchronized from `pi-everforest-tui`.
- `scripts/sync-package-resources.mjs`: copies/checks dependency-owned static resources required in the tarball.
- `scripts/smoke.mjs` and `scripts/smoke-surface.json`: isolated SDK smoke test and the reviewed tool/command/owner surface snapshot (the authoritative tool-ownership record).
- `extensions/packages/preset-defaults.ts`: persisted preset defaults with the unset-vs-explicit rule; smoke iterates this list for fresh and preserve cases.
- `scripts/check-outdated.mjs`: reports dependencies whose declared range excludes the latest release.
- `docs/`: audits and package-selection research.
- `README.md`: user-facing installation, defaults, ownership, commands, and release documentation.

## COMMANDS

| Action | Command |
|---|---|
| Install dependencies | `npm install` |
| Trial local preset | `pi --no-extensions -e builtin:mcp -e .` |
| Trial a single extension | `pi --no-extensions -e ./extensions/path.ts` |
| Reload during interactive development | `/reload` |
| Synchronize vendored resources | `npm run sync:resources` |
| Check resource drift | `npm run check:resources` |
| Smoke-test the preset (no network/model) | `npm run smoke` |
| Accept an intended tool/command surface change | `npm run smoke -- --update` |
| Find dependencies behind their latest release | `npm run check:outdated` |
| Audit production dependencies | `npm audit --omit=dev` |
| Inspect package contents | `npm run pack:dry-run` |
| Check patch whitespace | `git diff --check` |
| Install local preset | `pi install .` |

No generic `npm test` or `npm run build` command currently exists. `npm run smoke` covers load, ownership, defaults, and the risky readseek path; add persisted defaults to `PERSISTED_PRESET_DEFAULTS` (smoke covers them automatically) and extend `scripts/smoke.mjs` for other default or ownership rules. For other behavioral changes, create a focused smoke test that exercises the observable path; startup-only validation is insufficient for persistence, UI, mutation, native, or network behavior.

## CODING STANDARDS

- Use ESM imports and explicit TypeScript types at Pi API boundaries.
- Prefer small functions and early returns.
- Preserve the style of the file being edited; existing preset-owned UI files commonly use tabs, while thin adapters commonly use two-space indentation.
- Keep community-package adapters thin and use public package exports where possible.
- Do not create duplicate owners for tools, renderers, editor surfaces, tasks, subagents, workflows, goals, context, or memory. Resolve ownership explicitly rather than relying on extension load order.
- Defaults must distinguish an unset preference from an explicit user choice. Do not overwrite persisted `true`/`false` values merely to enforce a fresh-install default.
- Update `README.md` whenever extension inventory, commands, defaults, ownership, persistence, or removal behavior changes.
- Never hand-edit synchronized resources without also updating their source/dependency workflow. Run `npm run check:resources` after dependency changes.
- Do not commit runtime artifacts such as `.pi/tasks/`, `.pi/npm/`, `.agents/`, `.orch/`, logs, tarballs, or `node_modules/`.

## CHANGE WORKFLOW

1. Identify whether the problem belongs to the preset, an upstream dependency, Pi core, or local runtime state.
2. If it belongs to the preset, change tracked repository files. A runtime-only workaround is not completion.
3. Preserve explicit user settings when introducing defaults.
4. Update README and relevant audits when public behavior or ownership changes.
5. Run the narrow behavioral smoke test plus the standard verification commands.
6. Inspect `git status` and the package dry-run to ensure the intended files—not local state—are shipped.

When changing extension dependencies or inventory, follow `skills/add-extension-to-1st-agent/SKILL.md`. Its release gate includes resource checks, audit, tarball inspection, local-source loading, hoisted-install validation, ownership checks, native coverage, and exercising the extension's risky path.

## WHERE TO LOOK

- Preset manifest and load order: `package.json`
- Preset-owned extension behavior: `extensions/`
- Community adapters: `extensions/packages/`
- Resource synchronization: `scripts/sync-package-resources.mjs`
- User-facing behavior and commands: `README.md`
- Dependency/inventory maintenance SOP: `skills/add-extension-to-1st-agent/SKILL.md`
- Package research and audits: `docs/`

## IMPORTANT CURRENT DEFAULTS

- Tool ownership is recorded in `scripts/smoke-surface.json` (`owners`); smoke enforces it. Summary: FFF owns `find`/`grep`/`@` autocomplete, Readseek owns `read`/`edit`/`write`, Pi built-ins keep `bash`/`ls` and native rendering.
- Tasks, Subagents, Workflows, Goal, BTW, Context, and Memory retain their package-owned domain surfaces.
- Persisted defaults (FFF `override` mode, readseek `overrideTools`, subagents `workflowsEnabled: false`, workflow keyword trigger off) live in `extensions/packages/preset-defaults.ts`. They are written into each package's own config only while unset; explicit user choices must be preserved. Readseek's default is skipped while its native dylibs are missing.
- Themes are synchronized publishable resources from `pi-everforest-tui`; `skills/init` is a first-party skill (formerly synced from `pi-init`). Normal npm dependencies are not bundled into the preset tarball.
