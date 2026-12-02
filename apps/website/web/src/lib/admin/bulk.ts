/**
 * One action over several rows of an admin list. Each row gets the API's single item call, one
 * after another, with the version the list loaded, so nothing changed since is overwritten.
 */
import type { ApiResponse, Problem } from './api';

export interface BulkAction<T> {
  id: string;
  /** The button, such as `Disable`. */
  label: string;
  /** While it runs, such as `Disabling`. */
  progress: string;
  /** When it is over, such as `Disabled`. */
  done: string;
  /** Whether it changes anything about this row. */
  applies: (row: T) => boolean;
  run: (row: T) => Promise<ApiResponse<unknown>>;
  /** Asked first, for an action that takes something away. */
  confirm?: (rows: T[]) => { title: string; description: string };
}

export interface BulkFailure {
  id: number;
  name: string;
  message: string;
}

export interface BulkResult {
  done: number;
  failed: BulkFailure[];
  /** The rows left alone after a failure that every later call would have met too. */
  notTried: number[];
}

/** No connection, no session, or no right to do it: the next row would fail the same way. */
const STOPS = new Set([0, 401, 403]);

/** The version of a row as the `If-Match` header takes it. */
export const ifMatch = ({ version }: { version?: string }) => `"${version}"`;

const message = (problem: Problem) =>
  problem.status === 412
    ? 'Changed since the list loaded. Run it again to retry.'
    : problem.detail || problem.title;

export async function runBulk<T>(
  rows: T[],
  action: BulkAction<T>,
  {
    rowKey,
    rowName,
    onProgress,
  }: {
    rowKey: (row: T) => number;
    rowName: (row: T) => string;
    onProgress?: (at: number, of: number) => void;
  },
): Promise<BulkResult> {
  const result: BulkResult = { done: 0, failed: [], notTried: [] };
  for (const [index, row] of rows.entries()) {
    onProgress?.(index + 1, rows.length);
    const response = await action.run(row);
    if (response.ok) {
      result.done += 1;
      continue;
    }
    result.failed.push({ id: rowKey(row), name: rowName(row), message: message(response.problem) });
    if (STOPS.has(response.problem.status)) {
      result.notTried = rows.slice(index + 1).map(rowKey);
      break;
    }
  }
  return result;
}
