import { describe, expect, it } from 'vitest';
import { parseGitlabCiVariables } from './gitlabCi.js';

/** The variables a `.gitlab-ci.yml` asks for when somebody starts a pipeline by hand. */

describe('parseGitlabCiVariables', () => {
  it('lists the ones with a description, the way GitLab fills its own form', () => {
    const source = [
      'variables:',
      '  NODE_ENV: test',
      '  DEPLOY_ENVIRONMENT:',
      '    value: "staging"',
      '    options: ["production", "staging", "canary"]',
      '    description: "Where to deploy"',
      '  VERSION:',
      '    description: "What to release"',
      'build:',
      '  script: [make]',
    ].join('\n');
    expect(parseGitlabCiVariables(source)).toEqual([
      {
        name: 'DEPLOY_ENVIRONMENT',
        description: 'Where to deploy',
        required: false,
        type: 'choice',
        default: 'staging',
        options: ['production', 'staging', 'canary'],
      },
      {
        name: 'VERSION',
        description: 'What to release',
        required: false,
        type: 'string',
        default: '',
        options: [],
      },
    ]);
  });

  it('copes with tags GitLab adds to YAML, and with a file that is not YAML', () => {
    expect(
      parseGitlabCiVariables(
        'variables:\n  A:\n    description: a\nx:\n  script: !reference [y, script]',
      ),
    ).toHaveLength(1);
    expect(parseGitlabCiVariables('{{{{')).toEqual([]);
    expect(parseGitlabCiVariables('')).toEqual([]);
    expect(parseGitlabCiVariables('variables: [a]')).toEqual([]);
  });
});
