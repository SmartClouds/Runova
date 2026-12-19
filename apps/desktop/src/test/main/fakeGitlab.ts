import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A small GitLab on loopback (E137), for the unit tests and the e2e alike, so it uses nothing but
 * Node. It holds one project whose state really changes: a merge request that is merged stays
 * merged, an issue that is filed shows up in the list. The answers are shaped after GitLab's REST
 * API v4, the token is checked the way GitLab does, and every request is kept for a test to read.
 *
 * `override` lets one test answer a path its own way.
 *
 * Like a GitLab behind Apache with its default `AllowEncodedSlashes Off`, which is common for
 * self-hosted servers, an address with an encoded slash in its path gets Apache's HTML 404 and
 * never reaches GitLab. So a test that passes here proves the app names projects, files and tags
 * without one. `encodedSlashes: 'accepted'` turns that off, and `graphql: false` stands for a
 * server whose GraphQL API is switched off.
 */

export const GITLAB_TOKEN = 'glpat-fake.user.token.must.never.leak';
export const PROJECT_PATH = 'team/sub/app';
export const PROJECT_ID = 5;

type Json = Record<string, unknown>;

export interface FakeGitlabRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: Json;
  headers: IncomingMessage['headers'];
}

export interface FakeGitlabState {
  project: Json;
  languages: Record<string, number>;
  contributors: Json[];
  mergeRequests: Json[];
  approvals: Record<number, Json>;
  reviewers: Record<number, Json[]>;
  discussions: Record<number, Json[]>;
  notes: { iid: number; id: number; body: string }[];
  drafts: Json[];
  published: Json[];
  diff: string;
  rawDiffs: boolean;
  issues: Json[];
  releases: Json[];
  todos: Json[];
  pipelines: Json[];
  jobs: Record<number, Json[]>;
  traces: Record<number, string>;
  commits: Json[];
  branches: string[];
  tags: string[];
  files: Record<string, string>;
  groups: Json[];
  created: Json[];
  scopes: string[];
  /** Whether `/request_changes` works, as it does not on every server. */
  requestChanges: 'works' | 'refused' | 'text';
  /** Whether a proxy in front lets an encoded slash in a path through (see above). */
  encodedSlashes: 'refused' | 'accepted';
  /** Whether `/api/graphql` answers. */
  graphql: boolean;
  override: ((request: FakeGitlabRequest, response: ServerResponse) => boolean) | null;
}

export const FAKE_DIFF = [
  'diff --git a/src/start.ts b/src/start.ts',
  '--- a/src/start.ts',
  '+++ b/src/start.ts',
  '@@ -1,3 +1,4 @@',
  ' import { boot } from "./boot";',
  '+import { trace } from "./trace";',
  ' ',
  '-boot();',
  '+trace(boot);',
  '',
].join('\n');

export const FAKE_CI = [
  'variables:',
  '  TARGET:',
  '    value: staging',
  '    options: [staging, production]',
  '    description: Where to deploy',
  'test:',
  '  script: npm test',
].join('\n');

const iso = (minutesAgo: number): string =>
  new Date(Date.now() - minutesAgo * 60_000).toISOString();

function initialState(url: string): FakeGitlabState {
  const web = `${url}/${PROJECT_PATH}`;
  const lin = { id: 2, username: 'lin', name: 'Lin Chen', state: 'active' };
  const me = { id: 1, username: 'me', name: 'Me Myself', state: 'active' };
  const job = (id: number, name: string, stage: string, status: string, extra: Json = {}) => ({
    id,
    name,
    stage,
    status,
    allow_failure: false,
    web_url: `${web}/-/jobs/${id}`,
    started_at: status === 'manual' ? null : iso(9),
    finished_at: status === 'manual' ? null : iso(5),
    runner: { id: 1, description: 'shared-linux' },
    ...extra,
  });
  return {
    project: {
      id: PROJECT_ID,
      name: 'app',
      path_with_namespace: PROJECT_PATH,
      description: 'Agents that ship',
      web_url: web,
      http_url_to_repo: `${web}.git`,
      ssh_url_to_repo: `git@127.0.0.1:${PROJECT_PATH}.git`,
      default_branch: 'main',
      visibility: 'internal',
      archived: false,
      star_count: 12,
      forks_count: 3,
      open_issues_count: 1,
      topics: ['electron'],
      last_activity_at: iso(20),
      license: { key: 'mit', name: 'MIT License' },
      merge_method: 'merge',
      squash_option: 'default_off',
      builds_access_level: 'enabled',
      ci_config_path: '',
    },
    languages: { TypeScript: 80.5, CSS: 19.5 },
    contributors: [
      { name: 'Lin Chen', email: 'lin@example.com', commits: 120 },
      { name: 'Me Myself', email: 'me@example.com', commits: 40 },
    ],
    mergeRequests: [
      {
        id: 108,
        iid: 8,
        project_id: PROJECT_ID,
        title: 'Faster start',
        description: 'Starts twice as fast.',
        state: 'opened',
        draft: false,
        author: lin,
        source_branch: 'perf/start',
        target_branch: 'main',
        sha: 'a'.repeat(40),
        diff_refs: {
          base_sha: 'b'.repeat(40),
          head_sha: 'a'.repeat(40),
          start_sha: 'c'.repeat(40),
        },
        detailed_merge_status: 'mergeable',
        has_conflicts: false,
        user_notes_count: 2,
        changes_count: '1',
        labels: [{ name: 'performance', color: '#428bca' }],
        reviewers: [me],
        web_url: `${web}/-/merge_requests/8`,
        created_at: iso(300),
        updated_at: iso(30),
        head_pipeline: { id: 900, iid: 41, status: 'success' },
        references: { full: `${PROJECT_PATH}!8` },
      },
    ],
    approvals: { 8: { approved: true, approvals_left: 0, approved_by: [] } },
    reviewers: { 8: [{ user: me, state: 'unreviewed' }] },
    discussions: {
      8: [
        {
          id: 'd1',
          individual_note: false,
          notes: [
            {
              id: 501,
              type: 'DiffNote',
              body: 'Is this still needed?',
              author: lin,
              created_at: iso(60),
              system: false,
              resolvable: true,
              resolved: false,
              position: { new_path: 'src/start.ts', new_line: 2, head_sha: 'a'.repeat(40) },
            },
          ],
        },
        {
          id: 'd2',
          individual_note: true,
          notes: [
            { id: 502, body: 'added 1 commit', author: lin, system: true, resolvable: false },
          ],
        },
      ],
    },
    notes: [],
    drafts: [],
    published: [],
    diff: FAKE_DIFF,
    rawDiffs: true,
    issues: [
      {
        id: 130,
        iid: 30,
        title: 'Crash on start',
        state: 'opened',
        author: lin,
        user_notes_count: 2,
        labels: [{ name: 'bug', color: '#d73a4a' }],
        assignees: [me],
        web_url: `${web}/-/issues/30`,
        updated_at: iso(200),
      },
    ],
    releases: [
      {
        name: 'Winter',
        tag_name: 'v4.6.0',
        description: '## Highlights\n\n- Starts twice as fast',
        author: lin,
        created_at: iso(3000),
        released_at: iso(3000),
        upcoming_release: false,
        assets: {
          links: [{ name: 'app-setup.exe', url: `${web}/-/releases/v4.6.0/downloads/setup.exe` }],
          sources: [{ format: 'zip', url: `${web}/-/archive/v4.6.0/app-v4.6.0.zip` }],
        },
        _links: { self: `${web}/-/releases/v4.6.0` },
      },
    ],
    todos: [
      {
        id: 102,
        action_name: 'review_requested',
        target_type: 'MergeRequest',
        target: { title: 'Faster start', iid: 8 },
        target_url: `${web}/-/merge_requests/8`,
        project: { path_with_namespace: PROJECT_PATH },
        body: 'Faster start',
        state: 'pending',
        created_at: iso(40),
        updated_at: iso(40),
      },
    ],
    pipelines: [
      pipeline(web, 901, 42, 'failed', { ref: 'main', sha: 'd'.repeat(40) }),
      pipeline(web, 900, 41, 'success', { ref: 'perf/start', sha: 'a'.repeat(40), ago: 60 }),
    ],
    jobs: {
      900: [job(7001, 'test', 'test', 'success')],
      901: [
        job(7013, 'deploy', 'deploy', 'manual', { allow_failure: true }),
        job(7012, 'unit', 'test', 'failed', { failure_reason: 'script_failure' }),
        job(7011, 'compile', 'build', 'success'),
      ],
    },
    traces: {
      7012: '$ npm test\n1 failing\nERROR: Job failed: exit code 1\n',
      7011: '$ npm run build\nok\n',
      7001: '$ npm test\nok\n',
    },
    commits: [
      { id: 'a'.repeat(40), title: 'Start twice as fast' },
      { id: 'd'.repeat(40), title: 'Bump the runtime' },
    ],
    branches: ['main', 'perf/start'],
    tags: ['v4.6.0'],
    files: { '.gitlab-ci.yml': FAKE_CI },
    groups: [
      { id: 10, full_path: 'team', full_name: 'Team', visibility: 'private' },
      { id: 11, full_path: 'team/sub', full_name: 'Team / Sub', visibility: 'internal' },
    ],
    created: [],
    scopes: ['api', 'write_repository'],
    requestChanges: 'works',
    encodedSlashes: 'refused',
    graphql: true,
    override: null,
  };
}

function pipeline(
  web: string,
  id: number,
  iid: number,
  status: string,
  { ref, sha, ago = 10 }: { ref: string; sha: string; ago?: number },
): Json {
  return {
    id,
    iid,
    project_id: PROJECT_ID,
    status,
    source: 'push',
    ref,
    sha,
    name: null,
    web_url: `${web}/-/pipelines/${id}`,
    created_at: iso(ago),
    updated_at: iso(ago - 5),
  };
}

export interface FakeGitlab {
  url: string;
  state: FakeGitlabState;
  requests: FakeGitlabRequest[];
  /** The requests whose `METHOD path` matches, newest last. */
  seen: (pattern: RegExp) => FakeGitlabRequest[];
  close: () => Promise<void>;
}

interface FakeReply {
  status?: number;
  body?: unknown;
  text?: string;
  total?: number;
}

type Handler = (match: string[], request: FakeGitlabRequest) => FakeReply | undefined;

const NOT_FOUND: FakeReply = { status: 404, body: { message: '404 Not Found' } };

/** Answers everything that is not the API, such as git itself (see gitHttpBackend.ts). */
type GitHandler = (request: IncomingMessage, response: ServerResponse, body: Buffer) => void;

export async function startFakeGitlab(options: { git?: GitHandler } = {}): Promise<FakeGitlab> {
  const requests: FakeGitlabRequest[] = [];
  let state: FakeGitlabState;
  let url = '';
  let nextId = 2000;

  const me = { id: 1, username: 'me', name: 'Me Myself', state: 'active' };
  const list = (items: unknown[]) => ({ body: items, total: items.length });
  const mr = (iid: string) => state.mergeRequests.find((one) => String(one.iid) === iid);
  const isOurs = (id: string) => id === PROJECT_PATH || id === String(PROJECT_ID);
  /** Our project or one made here, by path or id. GitLab matches a path whatever its case. */
  const projectNamed = (id: string): Json | undefined =>
    [state.project, ...state.created].find(
      (one) =>
        String(one.id) === id || String(one.path_with_namespace).toLowerCase() === id.toLowerCase(),
    );
  /** A file's blob id is its path, encoded so it stays one segment that needs no escaping. */
  const blobId = (path: string) => Buffer.from(path).toString('hex');

  /** Filters the way the API does for the parameters the app uses. */
  function filtered(items: Json[], query: URLSearchParams): Json[] {
    const wanted = query.get('state');
    const search = query.get('search')?.toLowerCase();
    const source = query.get('source_branch');
    const reviewer = query.get('reviewer_username');
    return items.filter(
      (item) =>
        (!wanted || wanted === 'all' || item.state === wanted) &&
        (!search || String(item.title).toLowerCase().includes(search)) &&
        (!source || item.source_branch === source) &&
        (!reviewer ||
          ((item.reviewers as Json[] | undefined) ?? []).some((one) => one.username === reviewer)),
    );
  }

  const routes: [RegExp, Handler][] = [
    [/^GET user$/, () => ({ body: me })],
    [
      /^GET personal_access_tokens\/self$/,
      () => ({ body: { scopes: state.scopes, expires_at: '2027-11-30', active: true } }),
    ],
    [/^GET version$/, () => ({ body: { version: '18.6.0' } })],
    [/^GET groups$/, () => list(state.groups)],
    [/^GET projects$/, () => list([state.project])],
    [
      /^POST projects$/,
      (_match, { body }) => {
        const group = state.groups.find((one) => one.id === body.namespace_id);
        const path = `${group ? group.full_path : 'me'}/${body.path}`;
        if (state.created.some((one) => one.path_with_namespace === path)) {
          return { status: 400, body: { message: { path: ['has already been taken'] } } };
        }
        const made = {
          ...state.project,
          id: nextId++,
          path_with_namespace: path,
          web_url: `${url}/${path}`,
          http_url_to_repo: `${url}/${path}.git`,
          visibility: body.visibility,
          default_branch: null,
        };
        state.created.push(made);
        return { status: 201, body: made };
      },
    ],
    [/^GET merge_requests$/, (_match, { query }) => list(filtered(state.mergeRequests, query))],
    [/^GET todos$/, () => list(state.todos.filter((one) => one.state === 'pending'))],
    [
      /^POST todos\/mark_as_done$/,
      () => {
        for (const todo of state.todos) todo.state = 'done';
        return { status: 204 };
      },
    ],
    [
      /^POST todos\/(\d+)\/mark_as_done$/,
      ([, id]) => {
        const todo = state.todos.find((one) => String(one.id) === id);
        if (!todo) return NOT_FOUND;
        todo.state = 'done';
        return { body: todo };
      },
    ],
    [
      /^GET projects\/([^/]+)$/,
      ([, id]) => {
        const found = projectNamed(id);
        return found
          ? { body: found }
          : { status: 404, body: { message: '404 Project Not Found' } };
      },
    ],
    [
      /^POST \/api\/graphql$/,
      (_match, { body }) => {
        if (!state.graphql) return { status: 404, body: { error: '404 Not Found' } };
        const query = String(body.query ?? '');
        const fullPath = (body.variables as Json | undefined)?.fullPath;
        if (!/project\(fullPath: \$fullPath\)/.test(query) || typeof fullPath !== 'string') {
          return { body: { errors: [{ message: 'The fake answers only the project query.' }] } };
        }
        const found = projectNamed(fullPath);
        const project = found ? { id: `gid://gitlab/Project/${found.id}` } : null;
        return { body: { data: { project } } };
      },
    ],
    [
      /^PUT projects\/([^/]+)$/,
      (_match, { body }) => ({ body: Object.assign(state.project, body) }),
    ],
    [/^GET P\/languages$/, () => ({ body: state.languages })],
    [/^GET P\/repository\/contributors$/, () => list(state.contributors)],
    [/^GET P\/repository\/commits$/, () => list(state.commits)],
    [/^GET P\/repository\/branches$/, () => list(state.branches.map((name) => ({ name })))],
    [/^GET P\/repository\/tags$/, () => list(state.tags.map((name) => ({ name })))],
    [
      /^GET P\/repository\/tree$/,
      (_match, { query }) => {
        const folder = query.get('path') ?? '';
        const inside = Object.keys(state.files).filter(
          (path) => path.slice(0, Math.max(0, path.lastIndexOf('/'))) === folder,
        );
        if (folder && inside.length === 0) return NOT_FOUND;
        return list(
          inside.map((path) => ({
            id: blobId(path),
            name: path.slice(path.lastIndexOf('/') + 1),
            type: 'blob',
            path,
            mode: '100644',
          })),
        );
      },
    ],
    [
      /^GET P\/repository\/blobs\/([0-9a-f]+)\/raw$/,
      ([, id]) => {
        const path = Object.keys(state.files).find((one) => blobId(one) === id);
        return path ? { text: state.files[path] } : NOT_FOUND;
      },
    ],
    [
      /^GET P\/repository\/files\/([^/]+)\/raw$/,
      ([, path]) => (state.files[path] ? { text: state.files[path] } : NOT_FOUND),
    ],
    [/^GET P\/releases$/, () => list(state.releases)],
    [
      /^GET P\/releases\/([^/]+)$/,
      ([, tag]) => {
        const release = state.releases.find((one) => one.tag_name === tag);
        return release ? { body: release } : NOT_FOUND;
      },
    ],
    [/^GET P\/issues$/, (_match, { query }) => list(filtered(state.issues, query))],
    [
      /^POST P\/issues$/,
      (_match, { body }) => {
        const iid = nextId++;
        const issue = {
          ...state.issues[0],
          id: iid,
          iid,
          title: body.title,
          description: body.description,
          state: 'opened',
          labels: [],
          assignees: [],
          user_notes_count: 0,
          web_url: `${state.project.web_url}/-/issues/${iid}`,
          updated_at: iso(0),
        };
        state.issues.unshift(issue);
        return { status: 201, body: issue };
      },
    ],
    [
      /^PUT P\/issues\/(\d+)$/,
      ([, iid], { body }) => {
        const issue = state.issues.find((one) => String(one.iid) === iid);
        if (!issue) return NOT_FOUND;
        issue.state = body.state_event === 'close' ? 'closed' : 'opened';
        return { body: issue };
      },
    ],
    [/^GET P\/merge_requests$/, (_match, { query }) => list(filtered(state.mergeRequests, query))],
    [
      /^POST P\/merge_requests$/,
      (_match, { body }) => {
        const taken = state.mergeRequests.find(
          (one) => one.source_branch === body.source_branch && one.state === 'opened',
        );
        if (taken) {
          const message = `Another open merge request already exists for this source branch: !${taken.iid}`;
          return { status: 409, body: { message: [message] } };
        }
        const iid = nextId++;
        const made = {
          ...state.mergeRequests[0],
          ...body,
          id: iid,
          iid,
          state: 'opened',
          draft: /^draft:/i.test(String(body.title)),
          web_url: `${state.project.web_url}/-/merge_requests/${iid}`,
          user_notes_count: 0,
          reviewers: [],
        };
        state.mergeRequests.unshift(made);
        state.discussions[iid] = [];
        return { status: 201, body: made };
      },
    ],
    [
      /^GET P\/merge_requests\/(\d+)$/,
      ([, iid]) => {
        const found = mr(iid);
        return found ? { body: found } : NOT_FOUND;
      },
    ],
    [
      /^PUT P\/merge_requests\/(\d+)$/,
      ([, iid], { body }) => {
        const found = mr(iid);
        if (!found) return NOT_FOUND;
        Object.assign(found, body, { draft: /^draft:/i.test(String(body.title ?? found.title)) });
        return { body: found };
      },
    ],
    [
      /^PUT P\/merge_requests\/(\d+)\/rebase$/,
      ([, iid]) => {
        const found = mr(iid);
        if (!found) return NOT_FOUND;
        found.sha = 'e'.repeat(40);
        found.detailed_merge_status = 'mergeable';
        return { status: 202, body: { rebase_in_progress: true } };
      },
    ],
    [
      /^PUT P\/merge_requests\/(\d+)\/merge$/,
      ([, iid], { body }) => {
        const found = mr(iid);
        if (!found) return NOT_FOUND;
        if (found.detailed_merge_status !== 'mergeable') {
          return { status: 405, body: { message: '405 Method Not Allowed' } };
        }
        if (body.sha && body.sha !== found.sha) {
          return { status: 409, body: { message: 'SHA does not match HEAD of source branch' } };
        }
        found.state = 'merged';
        return { body: found };
      },
    ],
    [
      /^GET P\/merge_requests\/(\d+)\/approvals$/,
      ([, iid]) => ({ body: state.approvals[Number(iid)] ?? { approved_by: [] } }),
    ],
    [
      /^POST P\/merge_requests\/(\d+)\/approve$/,
      ([, iid], { body }) => {
        if (body.sha && body.sha !== mr(iid)?.sha) {
          return { status: 409, body: { message: 'SHA does not match HEAD of source branch' } };
        }
        state.approvals[Number(iid)] = { approvals_left: 0, approved_by: [{ user: me }] };
        return { status: 201, body: state.approvals[Number(iid)] };
      },
    ],
    [
      /^GET P\/merge_requests\/(\d+)\/reviewers$/,
      ([, iid]) => list(state.reviewers[Number(iid)] ?? []),
    ],
    [/^GET P\/merge_requests\/(\d+)\/commits$/, () => list([{ id: 'a'.repeat(40) }])],
    [
      /^GET P\/merge_requests\/(\d+)\/raw_diffs$/,
      () =>
        state.rawDiffs ? { text: state.diff } : { status: 404, body: { error: '404 Not Found' } },
    ],
    [
      /^GET P\/merge_requests\/(\d+)\/diffs$/,
      () =>
        list([
          {
            old_path: 'src/start.ts',
            new_path: 'src/start.ts',
            a_mode: '100644',
            b_mode: '100644',
            new_file: false,
            renamed_file: false,
            deleted_file: false,
            diff: state.diff.slice(state.diff.indexOf('@@')),
          },
        ]),
    ],
    [
      /^GET P\/merge_requests\/(\d+)\/discussions$/,
      ([, iid]) => list(state.discussions[Number(iid)] ?? []),
    ],
    [
      /^POST P\/merge_requests\/(\d+)\/discussions\/([^/]+)\/notes$/,
      ([, iid, id], { body }) => {
        const thread = state.discussions[Number(iid)]?.find((one) => one.id === id);
        if (!thread) return NOT_FOUND;
        const note = {
          id: nextId++,
          body: body.body,
          author: me,
          created_at: iso(0),
          system: false,
        };
        (thread.notes as Json[]).push(note);
        return { status: 201, body: note };
      },
    ],
    [
      /^PUT P\/merge_requests\/(\d+)\/discussions\/([^/]+)$/,
      ([, iid, id], { body }) => {
        const thread = state.discussions[Number(iid)]?.find((one) => one.id === id);
        if (!thread) return NOT_FOUND;
        for (const note of thread.notes as Json[]) note.resolved = body.resolved;
        return { body: thread };
      },
    ],
    [
      /^POST P\/merge_requests\/(\d+)\/notes$/,
      ([, iid], { body }) => {
        const text = String(body.body);
        if (text === '/request_changes' && state.requestChanges !== 'text') {
          if (state.requestChanges === 'refused') {
            return { status: 400, body: { message: 'Failed to apply commands.' } };
          }
          state.reviewers[Number(iid)] = [{ user: me, state: 'requested_changes' }];
          return { status: 202, body: { commands_changes: {}, summary: ['Changes requested.'] } };
        }
        const note = { iid: Number(iid), id: nextId++, body: text };
        state.notes.push(note);
        return { status: 201, body: note };
      },
    ],
    [
      /^DELETE P\/merge_requests\/(\d+)\/notes\/(\d+)$/,
      ([, , id]) => {
        state.notes = state.notes.filter((one) => String(one.id) !== id);
        return { status: 204 };
      },
    ],
    [
      /^POST P\/merge_requests\/(\d+)\/draft_notes$/,
      (_match, { body }) => {
        const position = body.position as Json | undefined;
        if (position && Number(position.new_line) > 4) {
          return { status: 400, body: { message: { line_code: ["can't be blank"] } } };
        }
        const draft = { id: nextId++, ...body };
        state.drafts.push(draft);
        return { status: 201, body: draft };
      },
    ],
    [
      /^PUT P\/merge_requests\/(\d+)\/draft_notes\/(\d+)\/publish$/,
      ([, , id]) => {
        const draft = state.drafts.find((one) => String(one.id) === id);
        if (!draft) return NOT_FOUND;
        state.drafts = state.drafts.filter((one) => one !== draft);
        state.published.push(draft);
        return { status: 204 };
      },
    ],
    [
      /^DELETE P\/merge_requests\/(\d+)\/draft_notes\/(\d+)$/,
      ([, , id]) => {
        state.drafts = state.drafts.filter((one) => String(one.id) !== id);
        return { status: 204 };
      },
    ],
    [
      /^POST P\/merge_requests\/(\d+)\/pipelines$/,
      ([, iid]) => ({ status: 201, body: started(`refs/merge-requests/${iid}/head`) }),
    ],
    [
      /^GET P\/pipelines$/,
      (_match, { query }) => {
        const status = query.get('status');
        return list(state.pipelines.filter((one) => !status || one.status === status));
      },
    ],
    [
      /^POST P\/pipeline$/,
      (_match, { body }) => ({ status: 201, body: started(String(body.ref)) }),
    ],
    [
      /^GET P\/pipelines\/(\d+)$/,
      ([, id]) => {
        const found = state.pipelines.find((one) => String(one.id) === id);
        return found ? { body: found } : NOT_FOUND;
      },
    ],
    [/^GET P\/pipelines\/(\d+)\/jobs$/, ([, id]) => list(state.jobs[Number(id)] ?? [])],
    [/^GET P\/pipelines\/(\d+)\/bridges$/, () => list([])],
    [
      /^POST P\/pipelines\/(\d+)\/(retry|cancel)$/,
      ([, id, what]) => {
        const found = state.pipelines.find((one) => String(one.id) === id);
        if (!found) return NOT_FOUND;
        found.status = what === 'retry' ? 'running' : 'canceled';
        return { status: 201, body: found };
      },
    ],
    [
      /^GET P\/jobs\/(\d+)\/trace$/,
      ([, id]) => {
        const trace = state.traces[Number(id)];
        return trace === undefined ? NOT_FOUND : { text: trace };
      },
    ],
    [
      /^POST P\/jobs\/(\d+)\/play$/,
      ([, id]) => {
        for (const jobs of Object.values(state.jobs)) {
          const job = jobs.find((one) => String(one.id) === id);
          if (job?.status === 'manual') {
            job.status = 'pending';
            return { body: job };
          }
        }
        return { status: 400, body: { message: '400 Bad request - Unplayable Job' } };
      },
    ],
  ];

  function started(ref: string): Json {
    const id = nextId++;
    const made = pipeline(String(state.project.web_url), id, id - 1900, 'pending', {
      ref,
      sha: 'd'.repeat(40),
      ago: 0,
    });
    state.pipelines.unshift(made);
    state.jobs[id] = [];
    return made;
  }

  function answer(request: FakeGitlabRequest, response: ServerResponse): void {
    if (state.override?.(request, response)) return;
    const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(status === 204 ? undefined : JSON.stringify(body));
    };
    if (request.headers['private-token'] !== GITLAB_TOKEN) {
      reply(401, { message: '401 Unauthorized' });
      return;
    }
    // The project's own paths are matched as `P/...`, whichever way the project was named.
    const parts = request.path.split('/').map(decodeURIComponent);
    const inProject = parts[0] === 'projects' && parts.length > 2 && isOurs(parts[1]);
    const encoded = request.path.split('/');
    const path = inProject ? ['P', ...encoded.slice(2)].join('/') : request.path;
    for (const [pattern, handle] of routes) {
      const match = pattern.exec(`${request.method} ${path}`);
      if (!match) continue;
      const result =
        handle(
          match.map((one) => decodeURIComponent(one ?? '')),
          request,
        ) ?? NOT_FOUND;
      if (result.text !== undefined) {
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end(result.text);
        return;
      }
      const total = result.total;
      reply(
        result.status ?? 200,
        result.body,
        total === undefined ? {} : { 'x-total': String(total), 'x-next-page': '' },
      );
      return;
    }
    reply(404, { error: '404 Not Found' });
  }

  const server = createServer((incoming, response) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
    incoming.on('end', () => {
      const at = new URL(incoming.url ?? '/', 'http://localhost');
      const bytes = Buffer.concat(chunks);
      if (options.git && !at.pathname.startsWith('/api/')) {
        options.git(incoming, response, bytes);
        return;
      }
      if (state.encodedSlashes === 'refused' && /%2f/i.test(at.pathname)) {
        requests.push({
          method: incoming.method ?? 'GET',
          path: at.pathname.replace(/^\/api\/v4\//, ''),
          query: at.searchParams,
          body: {},
          headers: incoming.headers,
        });
        response.writeHead(404, { 'content-type': 'text/html; charset=iso-8859-1' });
        response.end(
          '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01//EN">\n<html><head><title>404 Not Found</title></head><body><h1>Not Found</h1></body></html>\n',
        );
        return;
      }
      const raw = bytes.toString('utf-8');
      let body: Json = {};
      try {
        body = raw ? (JSON.parse(raw) as Json) : {};
      } catch {
        // Not JSON, which no route of this server takes anyway.
      }
      const request: FakeGitlabRequest = {
        method: incoming.method ?? 'GET',
        path: at.pathname.replace(/^\/api\/v4\//, ''),
        query: at.searchParams,
        body,
        headers: incoming.headers,
      };
      requests.push(request);
      answer(request, response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  state = initialState(url);

  return {
    url,
    state,
    requests,
    seen: (pattern) => requests.filter((one) => pattern.test(`${one.method} ${one.path}`)),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
