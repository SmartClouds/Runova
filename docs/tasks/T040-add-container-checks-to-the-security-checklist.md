---
id: T040
title: Add container checks to the Security checklist
status: done
specs:
  - docs/epics/15-security-center.md
  - docs/epics/07-compose-stacks.md
  - docs/epics/13-firewall.md
priority: p1
size: l
started: 2026-12-09T18:28:53Z
finished: 2026-12-09T21:23:10Z
---

## Goal

The Security checklist flags risky running containers (privileged, host network or PID, docker.sock, dangerous capabilities, root user, ports published on every address), with a safe Fix for published ports and a "How to fix" for the rest.

## Context

Hardening/ChecklistRules.cs holds pure weighted rules over ChecklistFacts, and Hardening/SecurityCenterServices.cs gathers the facts. Firewall/Exposure.cs is the exposure inventory. Stacks/LoopbackOverride.cs binds published ports to 127.0.0.1. Stacks/ComposeConfigLint.cs already flags privileged, host pid, host network, cap_add and docker.sock at the compose level, so reuse its wording and lists. The desktop side is components/deploy/security/checklist/ChecklistCard.tsx. Ports published on 0.0.0.0 or [::] matter most, because Docker writes its own iptables rules and ufw does not protect them.

## Approach

Add container facts to ChecklistFacts from container inspect (HostConfig.Privileged, NetworkMode, PidMode, mounts of docker.sock, CapAdd, Config.User, PortBindings HostIp), each tied to its stack. Add pure rules with pass, warn, fail and unknown, and weights (published ports and docker.sock high, root user low). Fix only for published ports: build a LoopbackOverride, preview the exact change to the stack, warn when the site is reached directly on that port, and refuse ports the core's own site needs. Every other item shows "How to fix" with the compose lines to change. An item can be ignored with a reason, shown faded and audited. Check first whether the checklist already supports ignoring an item.

## Interfaces and files

Hardening/ChecklistRules.cs, SecurityCenterServices.cs, Docker inspect mapping (DockerMapping.cs, Contracts/DockerContracts.cs), Firewall/Exposure.cs, Stacks/LoopbackOverride.cs, Stacks/ComposeConfigLint.cs (shared text), checklist contracts (items with containers, ignore), EF migration if ignores are new, Mapperly mapper, Audit, desktop security/checklist/ChecklistCard.tsx (expand, fix preview, how to fix, ignore), DevHost fake container on 0.0.0.0, help article deploy-firewall-security.md, and an e2e spec.

## Scope

Five new items with their weights and score, the per-container list with one sentence on the risk each, the safe port Fix with preview, "How to fix" for the rest, and ignore with a reason.

## Out of scope

Changing stacks for any setting other than published ports. Runtime process checks (T038). Exempting Runova's own containers until the user answers that question.

## Acceptance criteria

- [ ] Each rule has inspect fixtures for pass, warn, fail and unknown
- [ ] The score with the new weights is tested, and existing checklist tests still pass
- [ ] The port Fix builds the right LoopbackOverride, previews the exact change, warns when the port is used directly, and refuses ports the core's own site needs
- [ ] Items without a safe fix show "How to fix" with the compose lines
- [ ] Ignoring needs a reason, shows the item faded, and is audited
- [ ] Items expand to list the containers with their stack and a plain sentence on the risk
- [ ] An e2e flow on the DevHost with a fake container published on 0.0.0.0 expands the item, previews the fix and applies it

## Test plan

Write the rule fixture tests first, then score tests, then LoopbackOverride fix tests (including refusal), then ignore and audit tests, then mapper and endpoint tests. Then Vitest tests for expand, fix preview, how to fix and ignore, one Playwright spec, and security.e2e.ts again.

## Risks

Runova's own containers may mount docker.sock or publish ports on purpose (open question). Binding a port to loopback breaks anyone who reaches the site directly on that port. Docker's inspect format differs between engine versions.
