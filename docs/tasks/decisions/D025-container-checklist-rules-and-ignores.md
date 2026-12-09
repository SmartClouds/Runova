---
id: D025
title: Container checklist items, their weights, and ignoring with a reason
status: accepted
task: T040
---

## Context

The Security checklist judged the host only. Docker publishes ports through its own iptables rules,
so ufw does not stop them, and a container holding the Docker socket, running privileged or adding
escape capabilities can take the whole server. T040 adds these as checklist items with a safe fix
for ports and a way to ignore what the user has accepted.

## Decision

- **Five items, each listing its containers.** `container-ports` (weight 3),
  `container-docker-socket` (3), `container-host-access` (2), `container-capabilities` (2) and
  `container-root` (1). A container's row is Fail or Warn by the table in the task; a stopped
  container is Warn, since the setting comes back when it starts. A container the core could not
  inspect makes its item Unknown only when nothing else fails it. Docker not installed passes
  every item; Docker not answering leaves them Unknown.
- **Docker ports are judged once.** When the container facts were read, `exposure` leaves Docker's
  ports to `container-ports` (`containersJudgedElsewhere`), so one port does not cost weight 5.
- **One source for the risky lists.** Socket paths and capability severities come from
  `ComposeConfigLint` (`ReachesDockerSocket`, `CapabilitySeverity`), shared with the deploy lint.
- **A row's subject** is `project/service` for a compose container and the container name
  otherwise, so an ignore survives a recreate.
- **Ignores** are rows of `ChecklistIgnores` (ItemId, Subject, Reason up to 200 characters on one
  line, who and when; unique on ItemId and Subject). Container items are ignored a container at a
  time; other items as a whole (Subject empty). An item whose open rows are all ignored, or that is
  ignored as a whole, carries `Ignored` and leaves the score, like Unknown. An ignore of a passing
  item changes nothing. Admins and Owners ignore; every ignore, refusal and unignore is audited.
- **The port fix** is "make private" (E13) with a preview: Compose's own reading of the live
  revision, planned by `ContainerPortFix.Plan`. It refuses ports the core's site needs (80, 443,
  the direct TLS port, the `UpstreamPolicy` reserved ports), host networking, and services with
  nothing public. When no site in Websites serves a published port, the apply needs
  `AcceptDirectUse`. Operators and up, audited as `checklist.port-fix`.

## Consequences

- A new container item needs an id in `ChecklistRules.ItemIds` and `ContainerItemIds`, or its
  ignores are refused.
- Apps that need the Docker socket on purpose (Portainer, Watchtower, a CI runner) fail
  `container-docker-socket` until ignored; see Q002.
- The score of a server with containers changes: the five weights join the total.
