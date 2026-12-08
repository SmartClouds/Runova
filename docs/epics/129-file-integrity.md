# E129 Files changed since the deployed release

Milestone: standalone (Deploy). Depends on: E07 (stacks and releases), E10 (websites), E30
(Telegram alerts), E110 and T030 (web shell detection). Task: T032.

## Goal

A web shell or a planted script is the usual sign that a website was broken into. The core keeps a
manifest of every release it deploys, compares the release folder and the app's containers with it
every hour (and at once when a web shell answered), and raises a critical alert when a new script
appears. Each website gets a Files tab that lists what changed, shows a file, and lets an Admin
mark files as expected with a reason.

## Design

- **Release and site (D007).** A release is a stack revision. A site has no stack link of its own;
  it is resolved through its upstream port, the live revision that publishes that port, and the
  service behind the binding. Sites that point at an address, an endpoint or a redirect have no
  release and nothing to compare.
- **Manifest (D008).** Saved by the deploy job right before a revision goes live (deploy, rollback,
  revise); a failure only logs a job line. One row per release: gzipped JSON of path, kind, size,
  SHA-256, mode, mtime and link target. Text originals up to 256 KB (32 MB a release, never `.env`)
  are kept content-addressed under `stacks/<id>/originals/<sha>.gz` for diffs.
- **Scan.** Walks the release folder without following links, skips the core's own files, never
  opens an empty file (FIFOs), and hashes only files whose size or mtime moved since the manifest
  or the last check.
- **Containers.** Docker's changes API (`GET /containers/<id>/changes`) for each container of the
  site's service, less a noise list (`/tmp`, `/run`, `/var/log`, caches, `*.pid`, `*.sock`...).
- **Scripts.** By extension (the T030 list plus shell, Python, Ruby, binaries), by `#!` and by the
  exec bit. A new script is an added or renamed one.
- **Alert.** `AlertKind.FilesChanged`, critical, resource `site:<id>`, Telegram title "Files changed
  on a website". Raised again only for a new script it did not name before; resolved when a check
  finds none.
- **Expected (D009).** Rows of site, source, path, folder flag, reason, who and when, and the hash
  for a disk file (it shows again when the content changes). A folder hides changes under it except
  new scripts; only an exact path hides a script. Audited with the reason.
- **Schedule.** Checks are jobs (`JobKind.FileCheck`, lock `files:<site>`); an hourly round checks
  every site and sweeps manifests of releases that are gone. A `WebShellAnswered` alert starts the
  site's check through an alert subscription, so T030's monitor is untouched.
- **Hub.** `GetSiteFiles` (Viewer), `CheckSiteFiles` (Operator), `PreviewSiteFile`,
  `ExpectSiteFiles`, `RemoveSiteFileExpectation` (Admin, audited). A preview is read only for a path
  the last check listed, through a resolver that walks name by name and refuses any link.

## Tasks

- [x] T1 Pure parts: diff, script detector, change filter, path rules; tests with hostile and
  unicode names.
- [x] T2 Manifest at deploy, scanner, originals, migration `FileIntegrity`; tests.
- [x] T3 Docker changes API in the engine and the fake; checker, alert, expectations, jobs,
  schedule, web shell trigger; tests.
- [x] T4 Hub methods, contracts, mapper; DevHost endpoints `/dev/sites/release` and
  `/dev/sites/files`.
- [x] T5 Desktop: Files tab, preview with diff, expect dialog, alert title and route, Telegram
  kind, Files section folder links, T030 banner link, help; tests and an e2e on the DevHost.

## Acceptance criteria

- AC1 A manifest is saved for every release deploy and its rows match the folder.
- AC2 The diff reports added, changed, deleted, renamed and mode changes, links that leave the
  folder, and keeps hostile and unicode names as written.
- AC3 The scheduled check hashes only files whose size or mtime moved.
- AC4 Container changes come from the changes API, less noise and expected folders; a new script
  or executable shows even inside an expected folder.
- AC5 A new script raises one critical alert for `site:<id>` with the Telegram title above.
- AC6 No read outside the release folder, no link followed, previews capped and plain text.
- AC7 The Files tab: status, Check now with progress, grouped list with scripts in red, Open in
  Files, This is expected with a required reason, bulk select.
- AC8 A web shell that answered starts a check; the e2e plants a file and marks it expected.

## Desktop notes

- The tab is `components/deploy/sites/files/SiteFilesTab.tsx` on saved sites. The alert routes to
  `/deploy?server=<id>&view=websites&site=<site>&tab=files`; `SitesPanel` reads `site` and `tab`.
- Open in Files links to `view=files` with `path=<folder>`; the Files section opens it once its file
  manager has listed its first folder. A disk file needs the SSH disk, so the DevHost has none.
- Phone screens are out of scope; the phone hears the alert as one for the server.
