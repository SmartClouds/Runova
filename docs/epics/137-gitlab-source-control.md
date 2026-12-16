# E137 GitLab in source control

Milestone: standalone (Build). Depends on: E24 (the saved-connection pattern).

## Goal

A project whose code lives on GitLab, on gitlab.com or on a company's own server, gets the same
source control features a GitHub project has. The person picks the host when they connect or
clone a project, and from then on the app follows the project's remote and speaks that host's
language: merge requests with `!12`, CI/CD pipelines, the To-Do list.

## Design

- **Sign-in:** a personal access token per GitLab server, sealed with the Servers vault
  (`main/gitlab/`). Several servers can be connected at once. GitHub stays on the `gh` CLI.
- **Which host:** read from the project's remote, never a setting. `gitlab.com` and hosts with a
  `gitlab` label are recognised before they are connected, any other host after.
- **One seam:** `main/forge/` holds the `Forge` interface. The GitHub one hands over to the
  modules that were there before, the GitLab one talks to REST v4 and GraphQL and answers in the
  same shapes, so the screens are shared. The `Github*` type names and channels stay, since the
  phone bridge uses them.
- **Repository ids:** GitHub keeps `owner/repo`. GitLab is `gitlab:<host>/<group>/<project>`.
- **Git over HTTPS:** network commands to a connected server get a credential helper scoped to
  that server, which reads the token from that one process's environment. The token is never in
  the arguments, in `.git/config` or in a log.
- **Pipelines:** GitLab has no list of workflows, so a project has one row for its CI
  configuration. Jobs are grouped by stage and log sections become log groups.
- **Recognising a server nobody connected yet:** an address on an unknown host is asked, without
  a token, whether it is a GitLab. `GET /api/v4/version` answers 401 with GitLab's own body (or
  200 with a version, or an `x-gitlab-meta` header), then `GET /api/v4/projects/<path>` answers
  GitLab's 404 or the project. Redirects are not followed and nothing secret is sent. The verdict
  is kept for a day (a "no" for ten minutes, an unreachable host for one). From then on the clone
  shows the GitLab mark, the project offers to connect the server, and the panel, the Pipelines
  button and the dashboard card speak GitLab's words.
- **The phone:** the bridge sends the host with the git state, the merge request, pipelines and
  the status list, and the phone's core turns it into words ("Merge request", `!12`, "Run
  pipeline", "Open on GitLab"). A GitLab server that is not connected, is locked or needs a new
  token says so, never "GitHub CLI isn't signed in". Connected servers get their own row in the
  phone's list of what the computer has.
- **Dev Tools:** the GitLab CLI (`glab`, winget `GLab.GLab`) and its sign-in sit next to the
  GitHub CLI, both optional. Runova itself talks to GitLab with the server's token and does not
  need `glab`.

## Acceptance criteria

1. A gitlab.com or self-hosted server connects with a token. A token that lacks a scope, has
   expired or belongs to a blocked user says so before anything is saved.
2. A folder can be published to a new or existing GitLab project in any group the person can
   create projects in, and an existing project can be cloned over HTTPS or SSH.
3. On a GitLab project the panel and the large view create, review, comment on, approve and merge
   merge requests, list and file issues, show releases and to-dos, and read, start, stop and
   retry pipelines down to a job's log.
4. The same screens on a GitHub project behave as they did before.
5. The token never reaches the renderer, another host, the git command line or `.git/config`.

## Not in this epic

- GitHub billing, installing or cleaning runners, and the contribution chart stay GitHub only.
- Deploy's release picker and registries stay as they are.
- GitLab connections are kept on this computer and are not synced.
