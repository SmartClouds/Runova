import { parse } from 'yaml';

/** One value a pipeline can be started with. The same shape a GitHub workflow's inputs have. */
export interface CiVariable {
  name: string;
  description: string;
  required: boolean;
  type: 'string' | 'choice';
  default: string;
  options: string[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : '';

/**
 * The variables a `.gitlab-ci.yml` wants filled in when somebody starts a pipeline by hand. GitLab
 * offers the top-level ones that have a description, so this does too. Files it includes from
 * elsewhere are not read, and a file that can't be parsed simply asks for nothing.
 */
export function parseGitlabCiVariables(source: string): CiVariable[] {
  let root: unknown;
  try {
    // `!reference` is GitLab's own tag, which the parser would otherwise warn about out loud.
    root = parse(source, { logLevel: 'silent' });
  } catch {
    return [];
  }
  const variables = isObject(root) ? root.variables : undefined;
  if (!isObject(variables)) return [];
  return Object.entries(variables).flatMap(([name, value]): CiVariable[] => {
    if (!isObject(value) || !text(value.description)) return [];
    const options = Array.isArray(value.options) ? value.options.map(text).filter(Boolean) : [];
    return [
      {
        name,
        description: text(value.description),
        required: false,
        type: options.length > 0 ? 'choice' : 'string',
        default: text(value.value),
        options,
      },
    ];
  });
}
