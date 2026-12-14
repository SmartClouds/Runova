# E161 Runova Mail: the Mail section of the desktop app

Milestone: standalone (Runova Mail). Depends on: E12, E14, E158, E159, E160.

## Goal

Somebody with a server in Runova gets an email server on it with one press, adds each domain with one
press, and runs all of it from the app. No terminal, no port, no DNS record typed by hand.

## Decisions

- **One form, then the app does the rest**: the server, the domain the mail server is reached at, and the
  owner's name, address and password. Each step shows as it happens. Every step first looks whether it is
  done already, so pressing Try again goes on and breaks nothing.
- **The App Store installs it** (E12, E158), so it is an app like any other on the server: the same
  pinned images, the same update, the same place to remove it.
- **The app reaches the new server through SSH** until it has its own address, and again whenever that
  address does not answer. Nobody has to open a port or wait for DNS.
- **The server gets a Cloudflare token of its own**, made with the account token of this computer and limited
  to the account the domain is in: its zones, DNS, email routing, zone settings, Workers and tunnels. The
  account token stays here. When it may not make tokens, the guide of E160 asks for one, once.
- **What cannot be done by itself is left to the guide** and stops nothing: a name that is in use at
  Cloudflare, no Cloudflare account, no sending service yet.
- **The panel's own screens** (`AdminScreens`) are drawn here. Their requests go to the main process, which
  holds the sign-in. The page never has a token, and can only ask the mail API of a server that is
  connected here.
- **The sign-in is sealed with the Servers vault**, like every other secret of the app.
- **A server can be connected without installing it**: address, email, password and a code.
- **Updates are one press.** A backup first, then the App Store's update. When the new version does not
  start, the old one comes back. Its database does too: a new version keeps the old database until it
  runs, and an old version that finds one puts it back by itself.

## Tasks

- [x] T1 Going back after an update that never ran (mail server).
- [x] T2 Connections: kept sealed, signed in, refreshed, over the address or over SSH.
- [x] T3 The Cloudflare token of a mail server.
- [x] T4 Installing, step by step and again.
- [x] T5 Updating, with a backup and a way back.
- [x] T6 The Mail section: install, connect, the list of servers, the panel.
- [x] T7 Menu, palette, help article, end-to-end test on the real mail server.

## Acceptance criteria

- AC1 From a server in Runova to the panel with a first domain offered, with one form and one press.
- AC2 A step that fails says why in plain words, and trying again repeats nothing that is done.
- AC3 No token, password or setup code reaches the page, a log or a process argument.
- AC4 The page can ask for nothing but the mail API of a server that is connected.
- AC5 An update that does not start leaves the old version running with all mail there.

## Status

Done. The end-to-end test installs with one press on a real server core (its Docker is pretended) and a
real mail server, with a stand-in for Cloudflare, and adds a domain with another press.

Not proven yet: a real Cloudflare account, which has to accept the permission groups and resources of the
new token, and an install through SSH on a real server. Both need the accounts named in E155.
