---
id: Q001
title: Should server changes made by a package upgrade outside Runova be recognised and kept quiet?
status: open
task: T037
---

## Question

The Server changes check (T037) keeps Runova's own package installs quiet with markers (D018),
but an `apt upgrade` or `dnf update` run by hand, or by unattended-upgrades, adds or changes
systemd units and SUID files, and those show as Warning rows until someone presses "This was me
for all shown". Should a later task attribute such changes to the package manager (for example by
matching the file to `dpkg -S` / `rpm -qf` and its checksum in the package database) and settle
them without a row, or is a Warning the user accepts the safer default, since an attacker can
also drop a file that a package owns?

## Answer
