---
id: D007
title: A website's release is the stack revision that publishes its upstream port
status: accepted
task: T032
---

## Context

The file check compares a website with "the release Runova deployed". The core has no release
entity for websites: a site is an nginx row with a string id and an upstream, and apps are stacks
with numbered revisions in `stacks/<id>/revisions/<n>/`. `Releases/` only handles GitHub release
image downloads.

## Decision

A release is a stack revision (`StackRevisionRecord`, key `(StackId, Number)`). A site is linked to
one through its upstream: a `ServicePort` upstream whose port equals the published port of a live
revision's binding. The binding names the service, and the site's containers are those with that
compose project and service. When two apps publish the same port, the first by stack name wins.
Sites that point at a URL, an endpoint, a redirect or the core have no release.

## Consequences

`FileIntegrity/SiteReleases.cs` holds the lookup. Changing a site's port or redeploying moves the
check to the new release at once; a check of an older release is shown with a note to check again.
If sites ever get a direct stack link, only `SiteReleases` changes.
