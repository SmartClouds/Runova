/**
 * The shapes of the boards API (docs/website/api-contract.md, "Boards"). The website and the desktop
 * app read this file alike, so it imports nothing but its neighbours.
 */

export type BoardAccess = 'name' | 'read' | 'write' | 'manage';
export type BoardVisibility = 'team' | 'private';
export type BoardRole = 'admin' | 'member' | 'viewer';

export interface BoardSummary {
  id: number;
  teamId: number;
  teamName: string;
  name: string;
  description: string | null;
  background: string;
  backgroundFileId: number | null;
  visibility: BoardVisibility;
  access: BoardAccess;
  starred: boolean;
  watching: boolean;
  lastOpenedAt: string | null;
  openCards: number | null;
  isTemplate: boolean;
  shared: boolean;
  createdAt: string;
  closedAt: string | null;
  revision: number;
}

export interface BoardPerson {
  userId: number;
  displayName: string;
  teamRole: string;
  boardRole: BoardRole | null;
  access: BoardAccess;
}

export interface BoardList {
  id: number;
  boardId: number;
  name: string;
  color: string | null;
  position: number;
  wipLimit: number | null;
  archivedAt: string | null;
  revision: number;
}

export interface BoardLabel {
  id: number;
  boardId: number;
  name: string;
  color: string;
  position: number;
  revision: number;
}

export type BoardFieldType = 'text' | 'number' | 'checkbox' | 'date' | 'select';

export interface BoardFieldOption {
  id: string;
  name: string;
  color: string | null;
}

export interface BoardField {
  id: number;
  boardId: number;
  name: string;
  type: BoardFieldType;
  options: BoardFieldOption[];
  onCard: boolean;
  position: number;
  revision: number;
}

export interface BoardButton {
  id: number;
  name: string;
  trigger: 'card-button' | 'board-button';
  color: string | null;
}

export interface CardFieldValue {
  fieldId: number;
  value: string;
}

export interface BoardCard {
  id: number;
  boardId: number;
  listId: number;
  number: number;
  title: string;
  hasDescription: boolean;
  isTemplate: boolean;
  coverColor: string | null;
  coverFileId: number | null;
  location: string | null;
  startAt: string | null;
  dueAt: string | null;
  completedAt: string | null;
  repeats: boolean;
  labelIds: number[];
  memberIds: number[];
  fields: CardFieldValue[];
  checklistItems: number;
  checklistDone: number;
  comments: number;
  attachments: number;
  votes: number;
  position: number;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  revision: number;
}

export interface BoardContent {
  board: BoardSummary;
  lists: BoardList[];
  labels: BoardLabel[];
  fields: BoardField[];
  people: BoardPerson[];
  buttons: BoardButton[];
  cards: BoardCard[];
}

export interface BoardChanges {
  revision: number;
  reload: boolean;
  board: BoardSummary;
  people: BoardPerson[];
  lists: BoardList[];
  labels: BoardLabel[];
  fields: BoardField[];
  /** All of them, or null when no rule changed. */
  buttons: BoardButton[] | null;
  cards: BoardCard[];
  deleted: { kind: 'list' | 'card' | 'label' | 'field'; id: number }[];
}

export interface ChecklistItem {
  id: number;
  checklistId: number;
  text: string;
  position: number;
  completedAt: string | null;
  assigneeId: number | null;
  dueAt: string | null;
}

export interface Checklist {
  id: number;
  cardId: number;
  name: string;
  position: number;
  items: ChecklistItem[];
}

export interface CardAttachment {
  id: number;
  cardId: number | null;
  name: string;
  /** The address of a link. A file has none. */
  url: string | null;
  size: number;
  previewWidth: number | null;
  previewHeight: number | null;
  createdBy: number | null;
  createdByName: string | null;
  createdAt: string;
}

export type RelationKind = 'relates' | 'blocks' | 'blocked-by';

export interface CardRelation {
  cardId: number;
  kind: RelationKind;
  title: string;
  number: number;
  boardId: number;
  boardName: string;
  listName: string;
  completedAt: string | null;
  archivedAt: string | null;
}

export type RepeatUnit = 'day' | 'weekday' | 'week' | 'month' | 'year';

export interface CardDetail {
  card: BoardCard;
  description: string | null;
  createdBy: number | null;
  createdByName: string | null;
  /** The ETag, bare. It changes only with the title and the description. */
  version: string;
  checklists: Checklist[];
  attachments: CardAttachment[];
  relations: CardRelation[];
  voterIds: number[];
  watching: boolean;
  remindMinutes: number | null;
  repeat: { unit: RepeatUnit; every: number } | null;
}

export interface CardComment {
  id: number;
  cardId: number;
  authorId: number | null;
  authorName: string | null;
  via: 'rule' | 'import' | null;
  text: string;
  createdAt: string;
  editedAt: string | null;
  reactions: { name: string; userIds: number[] }[];
}

export interface BoardActivity {
  id: number;
  cardId: number | null;
  actorId: number | null;
  actorName: string | null;
  rule: string | null;
  action: string;
  at: string;
  details: Record<string, unknown> | null;
}

export interface BoardTemplate {
  key: string;
  name: string;
  about: string;
  background: string;
  lists: string[];
  cards: number;
}

export interface BoardPageOf<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

/** Where a row goes: to an end, or right after another. Nothing means the bottom. */
export interface Place {
  place?: 'top' | 'bottom';
  afterId?: number;
}

/** What went wrong with a request, as both clients have it from the API's problem answers. */
export interface BoardProblem {
  /** The HTTP status, or 0 when no answer came. */
  status: number;
  type: string;
  title: string;
  detail: string;
  errors: Record<string, string[]>;
  currentVersion?: string;
}

export type BoardResult<T> =
  | { ok: true; value: T; etag: string | null }
  | { ok: false; problem: BoardProblem };

export type BoardMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** How a client reaches the API. It never throws. */
export interface BoardTransport {
  request<T>(
    path: string,
    init?: { method?: BoardMethod; body?: unknown; ifMatch?: string },
  ): Promise<BoardResult<T>>;
}

export const canWrite = (access: BoardAccess): boolean => access === 'write' || access === 'manage';
export const canManage = (access: BoardAccess): boolean => access === 'manage';

/** One line that says why something did not work: the field's own message when there is one. */
export function problemText(problem: BoardProblem): string {
  const [first] = Object.values(problem.errors).flat();
  return first ?? (problem.detail || problem.title || 'That did not work. Try again.');
}

/** The most a thing can hold, as the server checks it. */
export const BOARD_LIMITS = {
  boardName: 120,
  boardDescription: 5000,
  listName: 120,
  labelName: 50,
  cardTitle: 500,
  cardDescription: 50_000,
  checklistName: 120,
  itemText: 1000,
  comment: 10_000,
  fieldName: 50,
  fieldText: 1000,
  fileName: 200,
  location: 300,
  fileBytes: 25 * 1024 * 1024,
  wipLimit: 999,
} as const;

export const REACTIONS: readonly { name: string; emoji: string; label: string }[] = [
  { name: 'thumbs-up', emoji: '👍', label: 'Thumbs up' },
  { name: 'thumbs-down', emoji: '👎', label: 'Thumbs down' },
  { name: 'heart', emoji: '❤️', label: 'Heart' },
  { name: 'party', emoji: '🎉', label: 'Party' },
  { name: 'laugh', emoji: '😄', label: 'Laugh' },
  { name: 'confused', emoji: '😕', label: 'Confused' },
  { name: 'eyes', emoji: '👀', label: 'Eyes' },
  { name: 'rocket', emoji: '🚀', label: 'Rocket' },
];
