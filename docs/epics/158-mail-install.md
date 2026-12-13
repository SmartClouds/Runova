# E158 Runova Mail: images, the App Store entry and the installer

Milestone: standalone (Runova Mail). Depends on: E157.

## Goal

Anybody can have the mail server running a few minutes after deciding to. On a server that is in Runova
it is one entry of the App Store. On any other Linux server it is one line in a terminal. Both run the
same two containers, and both can go back when an update goes wrong.

## Decisions

- **Two containers**: the mail server with cloudflared inside, and Garage. Garage has no port outside the
  app's own network. The mail server listens on 127.0.0.1:8480 and nowhere else, as the world reaches it
  through the Cloudflare tunnel it opens itself.
- **The mail image** is built on the chiseled ASP.NET image: no shell, no package manager, not root. It is
  built for amd64 and arm64 without emulation, because nothing runs in its last stage.
- **Garage's configuration is in the Compose file** (`configs` with `content`), so an update brings a new
  one along. The App Store's catalog learns that. Garage takes keys from its environment. The name of the
  key is fixed, as it opens nothing, and its secret is made for each server.
- **One text for both ways in.** The installer's Compose file and the one the catalog renders are compared
  by a test, service by service.
- **The catalog pins a digest, and the digest exists only after the image is pushed.** The release workflow
  pushes the mail image first and writes its digest into the catalog before it builds the desktop app. A
  build without one has no Runova Mail in its catalog instead of one that can not be installed.
- **The installer is one file** for `sh`, made from parts that are checked on their own. Running it again
  repairs or updates an install and keeps every secret.
- **An update makes a backup, then pulls, then waits until the new version is healthy.** When it is not, the
  old one is put back, and the backup with it when the old one can not read the data any more. The server
  itself also keeps its database before it changes it, so an update through Runova has the same way back.
- **A temporary address.** Without Runova there is no way to the setup page before there is a domain. While
  the server has no address of its own it can open a quick tunnel of Cloudflare's, which needs no account.
  The installer turns that on and prints the address with the setup code. It closes when the real one works.

## Tasks

- [x] T1 The image, for both processors, and what it must not have.
- [x] T2 The temporary address.
- [x] T3 The Compose file and the catalog entry, with configuration files in the catalog.
- [x] T4 The installer and the `runova-mail` command: install, update, go back, back up, restore, remove.
- [x] T5 Publishing: images in the release workflow, the digest, the installer's address, CI.
- [x] T6 System tests on clean Ubuntu, Debian and Rocky servers.

## Acceptance criteria

- AC1 On a clean server one line ends with an address that opens and a code that makes the first owner.
- AC2 Nothing of the mail server can be reached from outside the server but through its tunnel.
- AC3 Running the installer again changes no secret and loses no mail.
- AC4 An update to a version that does not start ends with the old version running and all mail there.
- AC5 A backup of one server, restored on another, has its mail.
- AC6 No secret is in the Compose file, in an argument of a process, or on the screen but the setup code.
- AC7 Removing it leaves the data unless asked, and says where it is.

## Status

Built and tested. The installer's system test passes on clean Ubuntu 24.04, Debian 13 and Rocky 9 servers:
install, setup, a newer version, two updates that fail and go back, backup, restore and removal. The servers
are containers on amd64. What only a release can show: the arm64 image on a real machine, the workflow that
pushes the images, and the entry in the App Store. The GitHub package `runova-mail` starts private and has to
be made public once. Until then a release has no Runova Mail in its catalog, and the texts that count the
App Store's apps (README, the feature page) stay at nineteen. A version bump also covers
`apps/mail/server/Directory.Build.props` and `apps/mail/Dockerfile`.
