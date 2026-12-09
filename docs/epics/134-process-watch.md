# E134 Suspicious processes in containers and on the host

Milestone: standalone (Deploy). Depends on: E06 (Docker), E07 (compose stacks), E15 (security
center, audit), E30 (Telegram notifications). Task: T038.

## Goal

A web shell or a crypto miner shows itself in the process table before it shows anywhere else:
php-fpm starting `sh`, a binary running from `/tmp`, `xmrig` talking to a pool. Every minute the
core reads every process on the server, flags the ones that look like that, keeps what it saw as
evidence, and tells the Owner. An Admin can kill the process or stop its container from the app.

## Design

- **Reading** (D020): one walk of `/proc` covers the host and every container. Each process has
  its parent, user, command line (the exact argv), program file (and whether it was deleted or
  lives in memory), start time, CPU time, container (from its cgroup) and its TCP connections
  (socket inodes matched against its network namespace's `net/tcp` and `tcp6`). Docker top is not
  used. `IProcReader` hides `/proc` so the rules run on fixture tables.
- **Rules** (D021) run over the tree of each container and of the host, all pure:
  a web runtime starting a shell or a network tool, a web runtime running inline code, a download
  piped into a shell, a program in a temp folder, deleted or in memory, miner names and arguments,
  sustained CPU from a side process, and connections to common mining pool ports. The image's
  HEALTHCHECK run by Docker is allowed.
- **Evidence** (D022): each flagged process keeps a snapshot of its container's tree (users,
  command lines, CPU, start times, connections) in `ProcessEvidence`, so the alert still opens on
  it after the process is gone. A process that comes back the same way counts on the same row.
- **Alert:** `SuspiciousProcess`, always Critical, one per container (`process:<container>`) or
  `process:host`. Raised again only for new evidence, resolved when an Admin marks every piece of
  its evidence reviewed. The message names the reasons and program names, never a command line.
  Telegram: "Suspicious process on your server".
- **Actions** (Admin, audited, confirm in the app): Kill (SIGKILL through a pidfd after checking
  the start time and container still match), Stop container (Docker API), Mark reviewed with a
  note. Nothing from a process ever reaches a shell.
- **Desktop:** the container drawer's **Processes** tab (live tree, reason chips, CPU, user,
  command line with copy, start time, Kill), Security's **Processes** tab (the evidence, frozen,
  with Kill, Stop container and Mark reviewed). The inbox entry opens the evidence.
- **Phone:** the problem row opens a read-only evidence screen.
- **DevHost:** `FakeProcesses` builds normal trees for the pretend containers;
  `POST /dev/processes/suspicious` plants php-fpm starting a shell and a netcat and runs a check.

## Not in this epic

- eBPF or the audit subsystem, blocking traffic, killing anything by itself.
- An allow list for a container that starts shells on purpose (mark the evidence reviewed).
