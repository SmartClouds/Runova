import {
  type ForgeKind,
  type ForgeLinks,
  type ForgeRef,
  type ForgeWords,
  forgeLinks,
  forgeRefOf,
  forgeWords,
} from '@runova/core';
import type { ForgeFields } from '@shared/apiTypes';
import { createContext, useContext, useMemo } from 'react';

/**
 * Which host the views below are about (E137). The source control screens are the same for GitHub
 * and GitLab; what differs is what things are called, the mark, and where the links go, and they
 * ask for those here. Without a provider a view is about GitHub, as all of them once were.
 */
export interface ForgeView {
  kind: ForgeKind;
  words: ForgeWords;
  /** `owner/repo` or `group/project`, or null before the project is known. */
  repo: string | null;
  links: ForgeLinks | null;
  forge: ForgeRef | null;
}

function viewOf(forge: ForgeRef | null, kind: ForgeKind): ForgeView {
  return {
    kind,
    words: forgeWords(kind),
    repo: forge?.label ?? null,
    links: forge ? forgeLinks(forge) : null,
    forge,
  };
}

const ForgeContext = createContext<ForgeView>(viewOf(null, 'github'));

export function ForgeProvider({
  forge,
  kind,
  children,
}: {
  forge: ForgeRef | null;
  /** For when only the host is known, such as a run in a list. */
  kind?: ForgeKind;
  children: React.ReactNode;
}): React.JSX.Element {
  const host = forge?.kind ?? kind ?? 'github';
  const view = useMemo(() => viewOf(forge, host), [forge, host]);
  return <ForgeContext.Provider value={view}>{children}</ForgeContext.Provider>;
}

export function useForge(): ForgeView {
  return useContext(ForgeContext);
}

/** The project a status is about, whichever host it is on. */
export function forgeOf(
  status:
    | (Pick<ForgeFields, 'forge'> & { github: { owner: string; repo: string } | null })
    | null
    | undefined,
): ForgeRef | null {
  if (status?.forge) return status.forge;
  return status?.github ? forgeRefOf({ kind: 'github', ...status.github }) : null;
}
