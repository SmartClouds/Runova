---
id: D021
title: The process watch's rules, thresholds and what stays quiet
status: accepted
task: T038
---

## Context

T038 lists the rules but leaves their exact edges open: which names count, how long "sustained"
CPU is, which ports are pool ports, and how the image's HEALTHCHECK is told apart from an attack.
Too wide and a normal site raises a Critical alert every minute; too narrow and a miner walks past.

## Decision

A process's names are its `comm`, the base name of `argv[0]` and the base name of its `exe`.
All rules are pure functions in `ProcessWatch/ProcessRules.cs` and `CpuWindow.cs`.

1. **Web runtime starts a shell or a network tool.** The parent is a web runtime (php-fpm, php,
   apache2, httpd, nginx, node, python, java, ruby, dotnet, versioned names included) and the child
   is sh, bash, dash, ash, zsh, nc, ncat, netcat, socat or telnet. "php-fpm started a shell".
2. **Inline code.** The parent is a web runtime, or a shell a web runtime started, and the child is
   `python -c`, `perl -e`/`-E` or `php -r` (`php -c` is a config file and is not counted). Python's
   own multiprocessing helpers (`python -c "from multiprocessing..."` under python) stay quiet.
3. **Download piped to a shell**, anywhere: a shell's `-c` text pipes curl or wget into a shell, or
   one parent has both a curl or wget child and a shell child.
4. **Program file.** Under `/tmp`, `/dev/shm` or `/var/tmp`, or a `memfd:`, anywhere. Deleted (" (deleted)")
   only in a container: on the host an upgrade leaves running daemons on deleted files.
5. **Miner.** A name containing xmrig, kinsing or kdevtmpfsi, or an argument with `stratum+tcp`,
   `stratum+ssl`, `stratum+tls`, `stratum2+tcp` or `--donate-level`.
6. **Sustained CPU**, containers only: at least 80% of one core in every reading for 10 minutes.
   A reading under it starts the window again; a new start time (PID reuse) is a new process. The
   container's main process (its oldest process whose parent is outside the container) and every
   process running the same program file (php-fpm, node or gunicorn workers) are left out.
7. **Pool port.** An established TCP connection to port 3333, 4444, 5555, 7777, 14433, 14444,
   45560 or 45700 on a public address. Private, loopback and link-local peers are other containers
   (Selenium on 4444, Flower on 5555) and stay quiet.

**HEALTHCHECK.** A process whose argv is the image's HEALTHCHECK (`CMD` as given, `CMD-SHELL` as
`<shell> -c <text>`) and whose parent is outside the container (Docker ran it) is skipped with
everything under it. The same text started by a web runtime is still flagged.

**Quiet by construction:** `docker exec` shells (their parent is outside the container), node
starting git, php-fpm and nginx workers.

## Consequences

- An app that starts a shell from its web runtime on purpose (node's `child_process.exec`, a PHP
  `system()` call) raises the alert; the Admin marks it reviewed, and the same process line coming
  back counts on that row instead of a new one (D022). An allow list is a later task.
- Renamed miners get past rule 5 and are left to rules 4, 6 and 7.
- The thresholds live in `ProcessWatchOptions` for the tests; there is no setting in the app.
