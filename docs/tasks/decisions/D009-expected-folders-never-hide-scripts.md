---
id: D009
title: An expected folder never hides a new script; only its exact path does
status: accepted
task: T032
---

## Context

Upload folders change all the time, so an Admin needs to say "anything new in here is fine". The
same folder is where a web shell is usually dropped, so a blanket rule would hide exactly the file
the check exists to find.

## Decision

An expectation is a path with a source (disk or containers) and a folder flag. A folder hides the
changes under it, except a new script (one added or renamed that the script detector flags). Only an
exact path hides a script, after an Admin looked at that file. A disk file marked expected keeps its
hash and shows again when its content changes. The container noise list follows the same rule:
a script in `/tmp` still shows. Every mark and unmark is audited with its reason.

## Consequences

The expect dialog offers "also expect anything new in their folders (a new script still shows)".
The alert can only be silenced for a script by naming that script.
