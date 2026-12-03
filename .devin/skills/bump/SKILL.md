---
name: bump
description: Version bump, changelog entry, and commit. Use when asked to bump the version, cut a release, update the changelog, or commit accumulated changes as a new version.
---

# /bump — version bump, changelog, commit

Release workflow for 3dmm-web. The app version lives only in `package.json`
(the about panel and studio chrome read it from there via
`import { version } from '../../../package.json'`).

## Steps

1. **Inspect what changed.** Run `git log` since the last version commit
   (look for the commit whose subject starts with the current version
   number, e.g. `0.3.0 — ...`) plus `git status`/`git diff` for uncommitted
   work. If there is uncommitted work, it is part of this release — commit
   it first as its own logical commit(s) or fold it into the release per
   the user's instruction.

2. **Pick the new version.** Infer from the changes unless the user
   specified: patch (0.3.x) for fixes/small tweaks, minor (0.x.0) for
   user-facing features. Ask if ambiguous.

3. **Verify before committing anything** (per AGENTS.md):
   - `npm test`
   - `npx tsc --noEmit`
   - `npx vite build`
   - `git diff --check`

4. **Bump the version** with npm so package.json and package-lock.json stay
   in sync (no git tag — the repo does not use them):
   ```sh
   npm version <x.y.z> --no-git-tag-version
   ```

5. **Write the changelog entry** at the top of `CHANGELOG.md` (after the
   `# Changelog` header):
   - Format: `## <x.y.z> — YYYY-MM-DD` (em dash, ISO date; note this
     project's dates use the repo's own clock — match `date +%F`).
   - Match the existing voice: a short intro line naming the theme, then
     dash bullets written for *users* (what they can now do/see), with a
     closing "Behind the scenes:" paragraph for infra/internal changes
     when relevant. Wrap at ~70 columns like existing entries.
   - Read recent commit messages and the actual diff to write accurate
     bullets — don't invent features.

6. **Commit** the version bump + changelog as one commit:
   - Subject style follows the last release: `<x.y.z> — <short theme>`
     (e.g. `0.3.0 — cloud sharing + embed mode`). No conventional-commit
     prefixes.
   - If unrelated working-tree changes exist, keep them out of this
     commit; the release commit should touch `CHANGELOG.md`,
     `package.json`, `package-lock.json` only.

7. **Do not push** unless the user asks.
