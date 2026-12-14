import type { FolderDto, LabelDto, MailboxDto, Query } from '@runova/mail-ui';

/** What a list can show, by its name in the address bar: a folder, a label, or a look at all mail. */
export interface Place {
  slug: string;
  title: string;
  kind: 'folder' | 'label' | 'starred' | 'all' | 'search';
  folder?: FolderDto;
  label?: LabelDto;
  query: Query;
}

const NAMES: Record<string, string> = {
  inbox: 'Inbox',
  drafts: 'Drafts',
  sent: 'Sent',
  archive: 'Archive',
  spam: 'Spam',
  trash: 'Trash',
};

/** Mail in these is not looked at every day, and is deleted from here. */
export const isAway = (place: Place): boolean =>
  place.folder?.kind === 'spam' || place.folder?.kind === 'trash';

export const folderName = (folder: FolderDto): string => NAMES[folder.kind] ?? folder.name;

export const slugOf = (folder: FolderDto): string =>
  folder.kind in NAMES ? folder.kind : `f-${folder.id}`;

export const labelSlug = (label: LabelDto): string => `l-${label.id}`;

export function findPlace(slug: string, mailbox: MailboxDto, words = ''): Place | null {
  if (slug === 'starred')
    return { slug, title: 'Starred', kind: 'starred', query: { view: 'starred' } };
  if (slug === 'all') return { slug, title: 'All mail', kind: 'all', query: {} };
  if (slug === 'search')
    return { slug, title: words ? `"${words}"` : 'Search', kind: 'search', query: { q: words } };
  const folder = mailbox.folders.find((one) => slugOf(one) === slug);
  if (folder) {
    const query = { folder: folder.id };
    return { slug, title: folderName(folder), kind: 'folder', folder, query };
  }
  const label = mailbox.labels.find((one) => labelSlug(one) === slug);
  if (label) return { slug, title: label.name, kind: 'label', label, query: { label: label.id } };
  return null;
}

/** The folders a person made, each below the one it is in. */
export function ownFolders(folders: FolderDto[]): { folder: FolderDto; depth: number }[] {
  const own = folders.filter((one) => one.kind === 'custom');
  const below = (parent: string | null, depth: number): { folder: FolderDto; depth: number }[] =>
    own
      .filter((one) => one.parentId === parent)
      .sort((a, b) => a.name.localeCompare(b.name))
      .flatMap((folder) => [{ folder, depth }, ...below(folder.id, depth + 1)]);
  return below(null, 0);
}
