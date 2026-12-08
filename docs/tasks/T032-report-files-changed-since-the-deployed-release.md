---
id: T032
title: Report files changed since the deployed release, with docker diff
status: done
depends: [T030]
specs:
  - docs/epics/105-deploy-sources.md
  - docs/epics/110-attack-detection.md
  - docs/epics/27-deploy-file-manager.md
  - docs/epics/07-compose-stacks.md
priority: p1
size: xl
started: 2026-12-07T23:31:00Z
finished: 2026-12-08T01:29:19Z
---

## Goal

Each site has a "Changed files" check that compares what is on disk and in its containers with what Runova deployed, and raises a Critical alert when a new script or executable appears.

## Context

Runova deploys releases itself (apps/server-core/src/Runova.ServerCore/Releases, Stacks/StackOperations.Releases.cs) and runs sites as compose stacks. Docker access goes through Docker/IDockerEngine.cs with InMemoryDockerEngine as the fake. Files/ has the path helpers used by the file manager. Alerts go through Alerts/AlertCenter.cs, and scheduled work lives in Jobs/. T030 adds the "possible shell installed" alert, which should start this check at once. Some sites have no Runova release (image-only stacks, app store installs). For those only the container changes apply, and the card must say so.

## Approach

At every release deploy, build a manifest (relative path, size, SHA-256, mode, and symlink target recorded without following it) and save it in the core database. A per-release compressed row keeps large trees cheap; the epic records the choice. Diffing is pure functions over two manifests or a manifest and a disk walk: added, changed, deleted, renamed (same hash), mode change. The scheduled check (hourly by default, through the existing job system) compares size and mtime first and hashes only what differs. The on-demand check reports progress. Container changes use a new IDockerEngine method for GET /containers/{id}/changes (with the in-memory fake), filtered by a default noise list (/tmp, /var/run, /var/log, caches, pid and socket files) and a per-site expected-folders list. Script detection is a pure function using extension, shebang and the exec bit, and it always reports a new script, even inside an expected folder. A new script raises a Critical alert (new AlertKind, resource site:<id>, Telegram title "Files changed on a website"). Path safety rejects any path that resolves outside the site folder and never follows a symlink out. Previews are read-only, capped in size, returned as text, and for changed files diffed against the release copy. "This is expected" adds a path to the expected list with a required reason and an audit entry.

## Interfaces and files

Releases/ and Stacks/StackOperations.Releases.cs (write the manifest on deploy), new FileIntegrity area in the core (manifest builder, differ, checker, job), Docker/IDockerEngine.cs plus DockerEngine.cs and InMemoryDockerEngine (container changes), Contracts/AlertContracts.cs (new kind), new contracts and endpoints (status, check now with progress, changes, preview, expected list), EF migration, Mapperly mapper, AlertCenter and Telegram, a T030 hook that starts a check, DevHost endpoint that plants a file, desktop site view (new Files card), watcher.ts, problems.ts, help article deploy-websites-certificates.md or deploy-files.md, and an e2e spec.

## Scope

The manifest on deploy, the scheduled and on-demand check, docker diff with the noise filter and expected list, script detection and the Critical alert, path and symlink safety, previews and text diffs, the Files card (status pill, last checked, Check now with progress, Added, Changed and Deleted groups, script rows in red, Open in Files, "This is expected" with a reason, bulk select, empty and error states), and the start trigger from T030.

## Out of scope

Reading file contents for malware patterns, and quarantine (T036). Manifests for releases deployed before this part (the card says "no manifest for this release" until the next deploy). Phone screens.

## Acceptance criteria

- [ ] Every release deploy saves a manifest, and a test proves its rows match the release folder
- [ ] Pure diff tests cover added, changed, deleted, renamed, a mode change, a symlink pointing outside, path traversal names and unicode names
- [ ] The scheduled check hashes only files whose size or mtime differ, and a test proves it
- [ ] Container changes are parsed from the Docker changes API with the in-memory engine, and the default noise and the per-site expected folders are dropped
- [ ] A new script or executable is reported even inside an expected folder, detected by extension and by shebang
- [ ] A new script raises one Critical alert with resource site:<id> and Telegram title "Files changed on a website"
- [ ] No path outside the site folder can be read or previewed, and no symlink is followed out. Hostile path tests prove it
- [ ] Previews are read-only, capped in size, shown as escaped text, and changed files show a text diff against the release
- [ ] The Files card shows the status pill ("Matches release N, deployed ..." or "K files changed since release N"), Check now with progress, the grouped list, script rows in red, Open in Files, and "This is expected" with a required reason that is audited, plus bulk select
- [ ] A T030 installed alert starts a check on that site
- [ ] An e2e flow plants a file through the DevHost, sees the alert, sees the card list it, and marks it as expected

## Test plan

Write the pure manifest and diff tests first, then noise filter and script detection tests, then path safety tests with hostile names and symlinks, then Docker changes parsing with InMemoryDockerEngine, then checker tests with a fake clock and file system, then mapper and endpoint tests. Then Vitest tests for the Files card states, the preview and the expected dialog, and one Playwright spec using the DevHost plant endpoint.

## Risks

Big sites (tens of thousands of files) make manifests heavy, so the epic must measure them. mtime churn from builds or rsync triggers needless hashing. Image-only sites have no release folder and give only partial coverage. The rename heuristic may pair the wrong files. Bind mounts and volumes are left to T036, so the card must not claim full coverage.
