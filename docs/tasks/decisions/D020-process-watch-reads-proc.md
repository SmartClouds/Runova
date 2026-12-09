---
id: D020
title: The process watch reads /proc, not Docker top
status: accepted
task: T038
---

## Context

T038 reads the process trees of every running container and of the host once a minute. The task
left the choice between Docker's top API (per container, runs `ps` on the host) and `/proc` with
the cgroup mapped to the container.

## Decision

- **`/proc` only.** One walk covers the host and every container in a single pass, where top costs
  an API call and a `ps` per container per minute. Only `/proc` has what half the rules need: the
  program file (`exe`, its " (deleted)" mark, a `memfd:`), the exact argv bytes (`cmdline`), socket
  inodes (`fd`) and CPU ticks (`stat`). Top would not be enough on its own.
- The container comes from `/proc/<pid>/cgroup` through `ProcNet.ContainerId` (the firewall's
  caller lookup already uses it). Users are names from `/etc/passwd`, the container's own one
  (`/proc/<pid>/root/etc/passwd`) for container processes, the uid when there is none.
- Times: `stat` start ticks over USER_HZ (100) plus `btime`. CPU: the change in `utime + stime`
  between two reads.
- The core is a systemd service on the host, so its PIDs are the host's. When Docker has running
  containers but no process sits in one, the core is in its own PID namespace: the watch says so
  and flags nothing. On a system without `/proc` (Windows during development) it says it needs Linux.
- `IDockerEngine` gains no top call. Inspect now carries the image's HEALTHCHECK test
  (`EngineInspection.Healthcheck`).

## Consequences

- The real reader is tested on Linux CI only; the parsers and everything after them run on any OS
  through `IProcReader` fakes (`FakeProcesses` in the DevHost).
- Reading every process's `fd` folder each minute is a few thousand `readlink` calls on a busy
  server; the walk stops at 20,000 processes.
