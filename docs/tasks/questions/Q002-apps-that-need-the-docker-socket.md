---
id: Q002
title: Should Runova-deployed apps that need the Docker socket on purpose be exempt from the checklist?
status: open
task: T040
---

## Question

Some apps only work with the Docker socket: Portainer, Watchtower, Traefik's Docker provider, a CI
runner. T040 fails "No container holds the Docker socket" for each of them, and the user ignores
the container with a reason. Should Runova recognise such apps (for example the App Store's own
catalog entries that declare they need the socket, or a flag set when the app is deployed) and
judge them as Warn or leave them out, or is an explicit ignore with a reason the safer default,
since whoever runs code in such a container controls the server anyway?

## Answer
