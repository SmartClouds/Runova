import { describe, expect, it } from 'vitest';
import { prepareSearch, searchFiles, toAbsolutePath } from './fileSearch';

/**
 * What the explorer's search box puts at the top. The order is the whole feature: a name that
 * matches beats a folder that happens to contain the letters.
 */

const FILES = [
  'README.md',
  'apps/desktop/src/renderer/src/stores/workspaceStore.ts',
  'apps/desktop/src/renderer/src/stores/workspaceStore.test.ts',
  'apps/desktop/src/renderer/src/components/workspace/git/GitPanel.tsx',
  'apps/desktop/src/main/ipc/explorer.ts',
  'packages/core/src/workspace/fileOps.ts',
  'docs/store.md',
];

function paths(query: string): string[] {
  return searchFiles(FILES, query).hits.map((hit) => hit.path);
}

describe('searchFiles', () => {
  it('finds nothing for an empty query', () => {
    expect(searchFiles(FILES, '   ')).toEqual({ hits: [], total: 0 });
  });

  it('puts the exact file name first', () => {
    expect(paths('store.md')[0]).toBe('docs/store.md');
  });

  it('prefers a name match over a folder match', () => {
    expect(paths('fileOps')[0]).toBe('packages/core/src/workspace/fileOps.ts');
    expect(paths('workspacestore')[0]).toBe(
      'apps/desktop/src/renderer/src/stores/workspaceStore.ts',
    );
  });

  it('ignores case and spaces', () => {
    expect(paths('git panel')[0]).toBe(
      'apps/desktop/src/renderer/src/components/workspace/git/GitPanel.tsx',
    );
  });

  it('matches scattered letters when nothing matches outright', () => {
    expect(paths('gtpnl')[0]).toBe(
      'apps/desktop/src/renderer/src/components/workspace/git/GitPanel.tsx',
    );
  });

  it('matches a folder and a name together when the query has a slash', () => {
    expect(paths('ipc/explorer')).toEqual(['apps/desktop/src/main/ipc/explorer.ts']);
  });

  it('marks the letters that matched', () => {
    const [hit] = searchFiles(['src/stores/workspaceStore.ts'], 'workspacestore').hits;
    const marked = hit.ranges.map(([from, to]) => hit.path.slice(from, to)).join('');
    expect(marked).toBe('workspaceStore');
  });

  it('counts every match but hands back only the first few', () => {
    const many = Array.from({ length: 30 }, (_, index) => `src/thing${index}.ts`);
    const result = searchFiles(many, 'thing', { limit: 5 });
    expect(result.total).toBe(30);
    expect(result.hits).toHaveLength(5);
  });

  it('says where each hit sits in the list it was given', () => {
    const [hit] = searchFiles(FILES, 'fileOps').hits;
    expect(FILES[hit.index]).toBe(hit.path);
  });

  it('orders equal matches the same way every time', () => {
    const first = paths('workspacestore');
    expect(paths('workspacestore')).toEqual(first);
    expect(first).toEqual([
      'apps/desktop/src/renderer/src/stores/workspaceStore.ts',
      'apps/desktop/src/renderer/src/stores/workspaceStore.test.ts',
    ]);
  });
});

/**
 * What the Go to All dialog got wrong: a long query found unrelated files because its letters
 * happened to sit in order somewhere along a long path, while words typed in another order, or
 * a path typed with backslashes, found nothing.
 */
describe('searchFiles relevance', () => {
  const SERVER = 'apps/server-core/tests/Runova.ServerCore.SystemTests';
  const TREE = [
    `${SERVER}/Firewall/ContainerCgroupSystemTests.cs`,
    `${SERVER}/Files/ContainerFilesSystemTests.cs`,
    `${SERVER}/Runova.ServerCore.SystemTests.csproj`,
    `${SERVER}/Acme/AcmeThroughNginxTests.cs`,
    `${SERVER}/Secrets/PreRenameSecretsTests.cs`,
    `${SERVER}/Secrets/RenameSecretsTests.cs`,
    'apps/desktop/src/main/ipc/explorer.ts',
    'apps/desktop/src/main/explorer/fileIndex.ts',
    'apps/desktop/src/renderer/src/stores/workspaceSearchStore.ts',
    'apps/desktop/src/renderer/src/components/workspace/git/GitPanel.tsx',
    'apps/desktop/src/renderer/src/components/workspace/search/SearchPreview.tsx',
  ];

  function found(query: string, files: readonly string[] = TREE): string[] {
    return searchFiles(files, query).hits.map((hit) => hit.path.slice(hit.nameStart));
  }

  function marked(path: string, query: string): string[] {
    const [hit] = searchFiles([path], query).hits;
    return hit ? hit.ranges.map(([from, to]) => path.slice(from, to)) : [];
  }

  it('finds nothing when the name is nowhere, however many letters a path holds', () => {
    const without = TREE.filter((path) => !path.includes('Secrets'));
    expect(found('PreRenameSecrets', without)).toEqual([]);
    expect(found('PreRenameSecrets')).toEqual(['PreRenameSecretsTests.cs']);
  });

  it('does not match letters spread across folders', () => {
    // a(pps) s(erver) e(rver) ... every letter is somewhere in the path, in order.
    expect(found('aserunsysfire')).toEqual([]);
  });

  it('finds a name by the first letters of its words', () => {
    expect(found('PreRenSec')[0]).toBe('PreRenameSecretsTests.cs');
    expect(found('prst')[0]).toBe('PreRenameSecretsTests.cs');
    expect(found('wss')[0]).toBe('workspaceSearchStore.ts');
  });

  it('marks the starts of the words it matched', () => {
    expect(marked(`${SERVER}/Secrets/PreRenameSecretsTests.cs`, 'prst')).toEqual([
      'P',
      'R',
      'S',
      'T',
    ]);
    // Pieces that touch are marked as one.
    expect(marked(`${SERVER}/Secrets/PreRenameSecretsTests.cs`, 'PreRenSec')).toEqual([
      'PreRen',
      'Sec',
    ]);
  });

  it('takes words in any order', () => {
    expect(found('secrets rename')).toEqual(['RenameSecretsTests.cs', 'PreRenameSecretsTests.cs']);
    expect(found('explorer ipc')).toEqual(['explorer.ts']);
  });

  it('still reads words typed apart as one name when they are', () => {
    expect(found('git panel')).toEqual(['GitPanel.tsx']);
  });

  it('reads backslashes as folder separators', () => {
    expect(found('ipc\\explorer')).toEqual(['explorer.ts']);
    expect(found('Secrets\\PreRename')).toEqual(['PreRenameSecretsTests.cs']);
  });

  it('finds a folder and a name by the starts of their words', () => {
    expect(found('ipcexplorer')).toEqual(['explorer.ts']);
  });

  it('puts any match in the name above a match only in the folders', () => {
    const files = ['src/search/index.ts', 'src/stores/searchStore.ts'];
    expect(found('search', files)).toEqual(['searchStore.ts', 'index.ts']);
  });

  it('keeps scattered letters inside one name', () => {
    expect(found('gtpnl')).toEqual(['GitPanel.tsx']);
    expect(found('srchprv')).toEqual(['SearchPreview.tsx']);
  });

  it('finds dotfiles like .env by their full name or a piece of it', () => {
    const files = [
      'apps/website/.env.production',
      'apps/website/src/env.ts',
      '.env',
      '.env.example',
      'apps/website/monitoring-node/.env.production',
      'docs/environment.md',
    ];
    const found = (query: string): string[] =>
      searchFiles(files, query).hits.map((hit) => hit.path);

    expect(found('.env')[0]).toBe('.env');
    expect(found('.env')).toEqual(
      expect.arrayContaining([
        '.env.example',
        'apps/website/.env.production',
        'apps/website/monitoring-node/.env.production',
      ]),
    );
    expect(found('.env.production')).toEqual([
      'apps/website/.env.production',
      'apps/website/monitoring-node/.env.production',
    ]);
    expect(found('env.production')).toContain('apps/website/.env.production');
    expect(found('website .env.prod')[0]).toBe('apps/website/.env.production');
    // With patterns on, as the explorer's box has them, a dotfile query is still a plain search.
    expect(
      searchFiles(files, '.env.production', { patterns: true }).hits.map((hit) => hit.path),
    ).toHaveLength(2);
  });

  it('finds the same thing whether typed at once or a letter at a time', () => {
    const many = Array.from(
      { length: 3000 },
      (_, at) =>
        `src/area${at % 37}/${['user', 'order', 'secret', 'store'][at % 4]}${at % 11 === 0 ? 'Rename' : ''}Service${at}.ts`,
    );
    const prepared = prepareSearch(many);
    for (const query of ['secretrenameservice', 'usse', 'area3/store', 'order serv 1']) {
      for (let length = 1; length <= query.length; length += 1) {
        const typed = query.slice(0, length);
        expect(searchFiles(many, typed, { prepared })).toEqual(searchFiles(many, typed));
      }
    }
  });
});

/**
 * Patterns are opt-in: `*.md` is a glob, `/regex/` is a regular expression, and anything else
 * is searched as before. The other callers of searchFiles do not turn this on.
 */
describe('searchFiles with patterns', () => {
  const TREE = [
    'README.md',
    'notesmd',
    'notes.mdx',
    'archive.md.bak',
    'my notes.md',
    'docs/store.md',
    'docs/guide/intro.md',
    'drafts/notes(1).md',
    'src/index.ts',
    'src/app.test.ts',
    'src/components/Button.tsx',
    'src/components/Button.test.tsx',
  ];

  function matches(query: string): string[] {
    return searchFiles(TREE, query, { patterns: true })
      .hits.map((hit) => hit.path)
      .sort();
  }

  function marked(path: string, query: string): string {
    const [hit] = searchFiles([path], query, { patterns: true }).hits;
    return hit.ranges.map(([from, to]) => hit.path.slice(from, to)).join('');
  }

  describe('globs', () => {
    it('finds every file with an extension, in any folder', () => {
      expect(matches('*.md')).toEqual([
        'README.md',
        'docs/guide/intro.md',
        'docs/store.md',
        'drafts/notes(1).md',
        'my notes.md',
      ]);
    });

    it('ignores case', () => {
      expect(matches('*.MD')).toEqual(matches('*.md'));
      expect(matches('readme.*')).toEqual(['README.md']);
    });

    it('takes the dot literally and the whole name, not a piece of it', () => {
      expect(matches('*.md')).not.toContain('notesmd');
      expect(matches('*.md')).not.toContain('notes.mdx');
      expect(matches('*.md')).not.toContain('archive.md.bak');
    });

    it('lets ? stand for exactly one character that is not a slash', () => {
      expect(matches('index.t?')).toEqual(['src/index.ts']);
      expect(matches('index.?')).toEqual([]);
      expect(matches('docs?store.md')).toEqual([]);
    });

    it('stops * at a folder boundary', () => {
      expect(matches('docs/*.md')).toEqual(['docs/store.md']);
    });

    it('lets ** run through folders, or through none', () => {
      expect(matches('docs/**/*.md')).toEqual(['docs/guide/intro.md', 'docs/store.md']);
      expect(matches('docs/**')).toEqual(['docs/guide/intro.md', 'docs/store.md']);
    });

    it('finds a folder in the pattern at any depth', () => {
      expect(matches('components/*.tsx')).toEqual([
        'src/components/Button.test.tsx',
        'src/components/Button.tsx',
      ]);
    });

    it('does not read a folder name in the middle of a word', () => {
      expect(matches('ocs/*.md')).toEqual([]);
    });

    it('takes brackets and other regex characters literally', () => {
      expect(matches('*(1).md')).toEqual(['drafts/notes(1).md']);
      expect(matches('*.[md]')).toEqual([]);
    });

    it('keeps spaces, since file names have them', () => {
      expect(matches('my *.md')).toEqual(['my notes.md']);
    });

    it('matches the parts in between the wildcards', () => {
      expect(matches('*.test.*')).toEqual(['src/app.test.ts', 'src/components/Button.test.tsx']);
    });

    it('marks the fixed parts of the pattern, not the wildcards', () => {
      expect(marked('docs/store.md', '*.md')).toBe('.md');
      expect(marked('docs/store.md', 'st*.md')).toBe('st.md');
    });
  });

  describe('regular expressions', () => {
    it('reads what sits between two slashes as a regular expression', () => {
      expect(matches('/\\.test\\.tsx?$/')).toEqual([
        'src/app.test.ts',
        'src/components/Button.test.tsx',
      ]);
    });

    it('ignores case', () => {
      expect(matches('/^readme/')).toEqual(['README.md']);
    });

    it('matches against the whole path, folders included', () => {
      expect(matches('/^docs\\/.*\\.md$/')).toEqual(['docs/guide/intro.md', 'docs/store.md']);
    });

    it('supports alternation and groups', () => {
      expect(matches('/\\.(mdx|bak)$/')).toEqual(['archive.md.bak', 'notes.mdx']);
    });

    it('marks what the expression matched', () => {
      expect(marked('docs/store.md', '/stor./')).toBe('store');
    });

    it('marks nothing for an expression that matches the empty string', () => {
      const [hit] = searchFiles(['a.md'], '/^/', { patterns: true }).hits;
      expect(hit.ranges).toEqual([]);
    });

    it('reports an expression that cannot be compiled, and finds nothing', () => {
      expect(searchFiles(TREE, '/(/', { patterns: true })).toEqual({
        hits: [],
        total: 0,
        invalid: true,
      });
    });

    it('does not flag an ordinary search as invalid', () => {
      expect(searchFiles(TREE, 'store', { patterns: true }).invalid).toBeUndefined();
      expect(searchFiles(TREE, '*.md', { patterns: true }).invalid).toBeUndefined();
    });
  });

  describe('everything else', () => {
    it('still searches by name when the query has no wildcard', () => {
      expect(searchFiles(TREE, 'store', { patterns: true }).hits[0]?.path).toBe('docs/store.md');
      expect(searchFiles(TREE, 'ipc/store', { patterns: true }).hits).toEqual([]);
    });

    it('treats a wildcard as plain text when patterns are not asked for', () => {
      expect(searchFiles(TREE, '*.md')).toEqual({ hits: [], total: 0 });
    });

    it('lists shorter paths first, then alphabetical', () => {
      const [first, second] = searchFiles(TREE, '*.md', { patterns: true }).hits;
      expect(first.path).toBe('README.md');
      expect(second.path).toBe('my notes.md');
    });

    it('counts every match but hands back only the first few', () => {
      const many = Array.from({ length: 30 }, (_, index) => `src/thing${index}.ts`);
      const result = searchFiles(many, 'thing*.ts', { limit: 5, patterns: true });
      expect(result.total).toBe(30);
      expect(result.hits).toHaveLength(5);
    });

    it('says where each hit sits in the list it was given', () => {
      const [hit] = searchFiles(TREE, 'index.*', { patterns: true }).hits;
      expect(TREE[hit.index]).toBe(hit.path);
      expect(hit.nameStart).toBe('src/'.length);
    });
  });
});

describe('toAbsolutePath', () => {
  it('uses the separator the project root came with', () => {
    expect(toAbsolutePath('E:\\work\\app', 'src/index.ts')).toBe('E:\\work\\app\\src\\index.ts');
    expect(toAbsolutePath('/home/me/app/', 'src/index.ts')).toBe('/home/me/app/src/index.ts');
  });
});
