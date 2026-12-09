---
id: T038
title: Watch container processes for shells in use and crypto miners
status: done
specs:
  - docs/epics/07-compose-stacks.md
  - docs/epics/30-telegram-notifications.md
priority: p2
size: l
started: 2026-12-09T07:09:42Z
finished: 2026-12-09T16:05:54Z
---

## Goal

Every minute the core reads the process trees of running containers and the host, flags shells started by web runtimes and crypto miners, keeps evidence, and lets an Admin kill the process or stop the container.

## Context

Docker access is in apps/server-core/src/Runova.ServerCore/Docker (IDockerEngine.cs, DockerEngine.cs, InMemoryDockerEngine). Container alerts follow Alerts/ContainerWatcher.cs and CrashLoopDetector.cs. Container inspect gives the image's HEALTHCHECK, which must not be flagged. Nothing taken from process names or command lines may ever reach a shell.

## Approach

Read processes with the Docker top API (host PIDs, PPIDs, user, CPU, command line), or /proc with cgroup mapping for the host and for richer data. The epic picks one and says why. Build the parent and child tree, then apply pure rules: a web runtime (php-fpm, apache2, nginx, node, python, java, ruby, dotnet) starting sh, bash, dash, nc, ncat, socat or telnet, curl or wget piped to a shell, or python, perl or php with inline code; an executable running from /tmp, /dev/shm or /var/tmp, or with a deleted file; known miner names and arguments (xmrig, kinsing, kdevtmpfsi, stratum+tcp); sustained high CPU from a process that is not the container's main one, over a window; and outbound connections to common pool ports, read from /proc/<pid>/net/tcp and tcp6. The image HEALTHCHECK command is allowed. AlertKind.SuspiciousProcess is Critical and stores an evidence snapshot (tree, command lines, connections) in its own table, so the alert opens even after the process has gone. Kill (signal to the host PID) and Stop container are Admin only, with a confirm that explains what happens to the site, and are audited.

## Interfaces and files

Docker/IDockerEngine.cs (top) plus fakes, a /proc reader behind an interface, new ProcessWatch area (tree builder, rules, CPU window, watcher), Contracts/AlertContracts.cs (SuspiciousProcess), evidence store and migration, contracts and endpoints (process tree per container, evidence, kill, stop), Mapperly mapper, DevHost fake suspicious tree, desktop container view (Processes tree), alert deep link to evidence, watcher.ts, problems.ts, apps/mobile alert and evidence view, help article deploy-containers-stacks.md, and an e2e spec.

## Scope

Reading processes, every rule, the CPU window, evidence snapshots, kill and stop actions, the Processes view (tree, highlighted nodes with reason chips such as "php-fpm started a shell", CPU, user, truncated command line with copy, start time), the alert opening on its evidence, and the phone's alert and evidence view.

## Out of scope

eBPF or audit-subsystem monitoring. Blocking network traffic. Automatic kill.

## Acceptance criteria

- [ ] Each rule fires on its fixture process table
- [ ] Normal trees stay quiet: a node app starting git, php-fpm workers, and the image HEALTHCHECK running sh -c curl
- [ ] Command lines with hostile text (quotes, $(), backticks, newlines) are stored and shown as data and never run, with a test
- [ ] The CPU rule fires only after the window of sustained use, tested with a fake TimeProvider
- [ ] The alert is Critical, keeps an evidence snapshot, and opens on it after the process is gone
- [ ] Kill and Stop are Admin only, need a confirm that explains the effect on the site, are audited, and pass the PID and container id as argv or API values
- [ ] The Processes view shows the tree with reason chips, CPU, user, a truncated command line with copy, and start time, with loading, empty and error states
- [ ] The phone shows the alert and its evidence in a readable form
- [ ] An e2e flow with a fake suspicious tree from the DevHost goes from the alert to the evidence to Kill

## Test plan

Write the tree builder and per-rule fixture tests first (positive and benign), then hostile command line tests, CPU window tests, evidence persistence tests, and role, confirm and audit tests for the actions, then mapper and endpoint tests. Then Vitest tests for the Processes view and the evidence view, phone tests via mobile-dev, and one Playwright spec.

## Risks

Docker top cost with many containers every minute. Mapping PID namespaces when the core runs in a container. Miners rename themselves, so the name rules are weak on their own. Language runtimes that legitimately start shells (build steps, cron in the container) cause false positives.
