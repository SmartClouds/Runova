# E186 Secure access: domain, tunnel and firewall with one button

Milestone: standalone (Deploy). Depends on: E13, E44, E95.

## Goal

Reaching a server through a domain behind the Cloudflare Tunnel, with no open port left, takes one
name and one button. No mistake along the way can lock anyone out.

## Why

Before this, the same result took two pages (Security, Connection and Firewall), five dialogs, a
typed phrase and a 60 second countdown, in the right order. Three gaps could leave a server with no
way in:

1. The core domain could be turned off or moved while SSH was closed.
2. The reopening of SSH (break-glass) was off by default and only watched cloudflared, so a deleted
   DNS record went unnoticed.
3. When SSH did reopen, the app kept to the Cloudflare route and never tried the open port.

## Design

- **One card**, Secure access, on top of Security, Connection. It asks for a name (already filled in
  with a free one), a zone of a connected Cloudflare account, and whether SSH closes too (on by
  default). The core domain and Direct TLS cards move under Advanced. The Firewall page's tunnel
  panel points at the card and keeps its manual steps.
- **One run in the main process** (`main/deploy/secureAccess/`), so it goes on when the page is
  closed and a phone can start and follow it (E187). Each step looks at what is already done, so
  trying again goes on from where it stopped.
- **Order.** Checks, nginx, the tunnel with its DNS record (written before anything looks the name
  up), then the core domain through Cloudflare, then the proof: a signed check and a real sign-in
  through the domain. The tunnel comes first because the core refuses to start one beside a core
  domain that answers straight at the server. Only after the proof is the firewall turned on if it
  was off, ports 80 and 443 close, and SSH closes last. Each firewall change is kept over a new
  connection or put back at once; the core's own timer is the second net.
- **Names.** One label under an active zone, since Cloudflare's free certificate covers no more. A
  name that has a record for something else is refused, never overwritten.
- **SSH.** With the Access permission it moves behind the tunnel, so terminals and files keep
  working. Without it, it closes, and the card says so before anything starts.
- **Sites at risk.** A site on the server that would stop answering (its name is not in the
  tunnel's account, mail points at it, or another web server holds the port) keeps the ports open,
  unless the person ticks that they want to go ahead.
- **Core.** Turning the domain off, moving it or limiting who may use it is refused while SSH is
  closed. The watchdog asks the domain from outside (`CoreDomainReach`) and opens SSH when it stops
  answering for the chosen delay. `WatchesCoreDomain` in the tunnel status tells the app the core
  does this; the app leaves SSH open on a core that does not.
- **SSH pool.** A route that does not open is tried once at the server's own address.

## Tasks

- [x] T1 The core refuses to give up the only way in, and watches the domain
- [x] T2 SSH falls back to the server's own address
- [x] T3 The run: turning on, resuming, undoing, turning off
- [x] T4 The card, and Advanced
- [x] T5 Help, docs and the e2e run

## Acceptance

- [x] AC1 A failure at any step leaves the firewall as it was
- [x] AC2 The record is in Cloudflare before anything looks the name up
- [x] AC3 With SSH closed, a domain that stops answering opens SSH after the delay
