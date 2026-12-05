#!/usr/bin/env node
// A stand-in for Claude Code in the review requests e2e (e2e/githubHub.e2e.ts). A headless run
// that asks for review findings gets two of them in the JSON shape the app asks for: one on a line
// of the fake diff, one about a file as a whole. Any other headless run gets a short plain answer.
'use strict';

const args = process.argv.slice(2);

if (args[0] === '--version') {
  process.stdout.write('9.9.9 (Claude Code)\n');
  process.exit(0);
}

let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  prompt += chunk;
});
process.stdin.on('end', () => {
  if (!prompt.includes('"findings"')) {
    process.stdout.write('feat: e2e change\n');
    return;
  }
  const answer = {
    summary: 'One real problem, and a small tidy-up.',
    findings: [
      {
        path: 'src/login.ts',
        line: 2,
        severity: 'major',
        title: 'Password is logged',
        body: 'The password goes to the console. Drop the `console.log`.',
      },
      {
        path: 'src/login.css',
        line: null,
        severity: 'nit',
        title: 'Unused class',
        body: 'Nothing uses `.old` any more.',
      },
    ],
  };
  process.stdout.write(
    `Here is the review.\n\`\`\`json\n${JSON.stringify(answer, null, 2)}\n\`\`\`\n`,
  );
});
