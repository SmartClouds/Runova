import { describe, expect, it, vi } from 'vitest';
import type { ApiResponse, Problem } from '../src/lib/admin/api';
import { type BulkAction, ifMatch, runBulk } from '../src/lib/admin/bulk';

const ok: ApiResponse<null> = { ok: true, status: 204, value: null, etag: null };
const refused = (status: number, detail = '', title = 'Refused.'): ApiResponse<null> => ({
  ok: false,
  problem: { status, type: '', title, detail, errors: {} } as Problem,
});

const rows = [1, 2, 3, 4].map((id) => ({ id, name: `Row ${id}` }));
type Row = (typeof rows)[number];

function run(answers: ApiResponse<null>[]) {
  const asked: number[] = [];
  const progress = vi.fn();
  const action: BulkAction<Row> = {
    id: 'archive',
    label: 'Archive',
    progress: 'Archiving',
    done: 'Archived',
    applies: () => true,
    run: async (row) => {
      asked.push(row.id);
      return answers[asked.length - 1] ?? ok;
    },
  };
  const result = runBulk(rows, action, {
    rowKey: (row) => row.id,
    rowName: (row) => row.name,
    onProgress: progress,
  });
  return { asked, progress, result };
}

describe('runBulk', () => {
  it('does the rows one after another and says how far it is', async () => {
    const { asked, progress, result } = run([]);

    expect(await result).toEqual({ done: 4, failed: [], notTried: [] });
    expect(asked).toEqual([1, 2, 3, 4]);
    expect(progress.mock.calls).toEqual([
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 4],
    ]);
  });

  it('carries on past a refusal that is about one row, keeping the reason', async () => {
    const { asked, result } = run([
      refused(409, 'The last Admin can not be disabled.'),
      refused(412, 'The resource changed.'),
      refused(404),
    ]);

    expect(await result).toEqual({
      done: 1,
      failed: [
        { id: 1, name: 'Row 1', message: 'The last Admin can not be disabled.' },
        { id: 2, name: 'Row 2', message: 'Changed since the list loaded. Run it again to retry.' },
        { id: 3, name: 'Row 3', message: 'Refused.' },
      ],
      notTried: [],
    });
    expect(asked).toEqual([1, 2, 3, 4]);
  });

  it.each([0, 401, 403])('stops on %s, which every later row would meet too', async (status) => {
    const { asked, result } = run([ok, refused(status, 'No.')]);

    expect(await result).toEqual({
      done: 1,
      failed: [{ id: 2, name: 'Row 2', message: 'No.' }],
      notTried: [3, 4],
    });
    expect(asked).toEqual([1, 2]);
  });
});

describe('ifMatch', () => {
  it('quotes the version, and never matches anything', () => {
    expect(ifMatch({ version: '12' })).toBe('"12"');
    expect(ifMatch({})).not.toBe('*');
  });
});
