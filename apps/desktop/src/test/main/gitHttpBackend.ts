import { execFileSync, spawn } from 'node:child_process';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';

/**
 * Serves bare repositories over HTTP the way a git host does, through git's own CGI program, so a
 * test can clone and push for real. Only Node and git, since the e2e uses it too.
 *
 * Every request has to sign in with the token as its password, which is how GitLab takes one.
 */
export function gitHttpBackend({
  root,
  token,
}: {
  /** The folder the repositories are in, laid out as their paths on the server. */
  root: string;
  token: string;
}): (request: IncomingMessage, response: ServerResponse, body: Buffer) => void {
  const program = join(
    execFileSync('git', ['--exec-path'], { encoding: 'utf-8' }).trim(),
    process.platform === 'win32' ? 'git-http-backend.exe' : 'git-http-backend',
  );
  return (request, response, body) => {
    const [, credentials = ''] = (request.headers.authorization ?? '').split(' ');
    const [user, password] = Buffer.from(credentials, 'base64').toString('utf-8').split(':');
    if (password !== token) {
      response.writeHead(401, { 'www-authenticate': 'Basic realm="GitLab"' });
      response.end('HTTP Basic: Access denied.');
      return;
    }
    const url = new URL(request.url ?? '/', 'http://localhost');
    const child = spawn(program, [], {
      windowsHide: true,
      env: {
        ...process.env,
        GIT_PROJECT_ROOT: root,
        GIT_HTTP_EXPORT_ALL: '1',
        REQUEST_METHOD: request.method,
        PATH_INFO: decodeURIComponent(url.pathname),
        QUERY_STRING: url.search.slice(1),
        CONTENT_TYPE: request.headers['content-type'] ?? '',
        CONTENT_LENGTH: String(body.length),
        HTTP_CONTENT_ENCODING: String(request.headers['content-encoding'] ?? ''),
        HTTP_GIT_PROTOCOL: String(request.headers['git-protocol'] ?? ''),
        REMOTE_USER: user,
        REMOTE_ADDR: '127.0.0.1',
      },
    });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', () => {
      response.writeHead(500);
      response.end();
    });
    child.on('close', () => {
      const output = Buffer.concat(chunks);
      const split = output.indexOf('\r\n\r\n');
      const headers = output.subarray(0, split).toString('utf-8').split('\r\n');
      let status = 200;
      for (const line of headers) {
        const at = line.indexOf(':');
        const name = line.slice(0, at);
        const value = line.slice(at + 1).trim();
        if (name.toLowerCase() === 'status') status = Number.parseInt(value, 10);
        else if (name) response.setHeader(name, value);
      }
      response.writeHead(status);
      response.end(output.subarray(split + 4));
    });
    child.stdin.end(body);
  };
}

/** An empty repository that takes pushes, at `path` under `root`. */
export function createBareRepo(root: string, path: string): string {
  const dir = join(root, ...`${path}.git`.split('/'));
  execFileSync('git', ['init', '--bare', '-b', 'main', dir], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', 'http.receivepack', 'true'], { stdio: 'ignore' });
  return dir;
}
