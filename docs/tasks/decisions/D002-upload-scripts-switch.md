---
id: D002
title: The upload scripts switch lives in the site's JSON settings and renders first
status: accepted
task: T030
---

## Context

T030 adds a per-site switch that makes nginx refuse scripts in upload folders. The task expected an
EF migration for it, and a rule that wins over any PHP or proxy location.

## Decision

`SiteSettings.BlockUploadScripts` is a `bool?` appended with a default of null, which reads as
off. Site settings are stored as JSON in `Site.Settings`, so existing sites read it as off and no
migration is needed; being nullable, it is optional in the TypeScript contract, so an older core
that leaves it out still fits the type.

The rule is a regex location written in `WriteServerBody` before the server snippet and any other
location, so it covers port 80, 443 and the tunnel and wins over `location /` and over a PHP
location a snippet adds. The upload folders and script extensions are one list shared by the
detector and the renderer. The core marks a site as WordPress (`SiteInfo.WordPress`) when its
upstream's service label says WordPress (the App Store names it after the app and service), or the
service of a running app revision that publishes the site's port is named after WordPress. It reads
only the database, never Docker; the core has no PHP site type of its own.

## Consequences

A later per-site option of the same kind follows the same path (contract, model, validator,
renderer). Sites that really serve scripts from `/images/` or `/files/` must leave it off, which is
why it is off by default.
