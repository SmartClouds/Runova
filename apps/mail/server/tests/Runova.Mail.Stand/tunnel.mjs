// Pretends to be cloudflared with a tunnel that works. The mail server starts it and asks /ready.
import { createServer } from 'node:http';

const [, port] = process.argv[process.argv.indexOf('--metrics') + 1].split(':');
createServer((_, response) => response.end('{}')).listen(Number(port), '127.0.0.1');
