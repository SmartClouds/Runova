import type { ComponentType } from 'react';
import {
  AlignLeft,
  AtSign,
  Blocks,
  Copy,
  Eye,
  FileSignature,
  type IconProps,
  Indent,
  iconMaskUrl,
  Link,
  Minus,
  Paste,
  Pencil,
  Plus,
  Scissors,
  Shapes,
  SignIn,
  Sparkles,
  TerminalSquare,
  TextCursor,
  Undo,
  Wrench,
} from '@/components/icons';

/**
 * Icons for Monaco's right-click menus. Monaco has no way to give a menu item one, so each row
 * keeps a slot for it (see index.css) and the rules made here fill it, picked by the item's label.
 * A label that isn't listed leaves its slot empty, so the text still lines up.
 */

type Icon = ComponentType<IconProps>;

const BY_LABEL: [string, Icon][] = [
  ['Discard Selected Lines', Undo],
  ['Stage Selected Lines', Plus],
  ['Unstage Selected Lines', Minus],
  ['Change All Occurrences', TextCursor],
  ['Cut', Scissors],
  ['Copy', Copy],
  ['Paste', Paste],
  ['Command Palette', TerminalSquare],
  ['Go to Definition', SignIn],
  ['Go to Declaration', FileSignature],
  ['Go to Type Definition', Shapes],
  ['Go to Implementations', Blocks],
  ['Go to References', Link],
  ['Go to Symbol...', AtSign],
  ['Peek', Eye],
  ['Peek Definition', SignIn],
  ['Peek Declaration', FileSignature],
  ['Peek Type Definition', Shapes],
  ['Peek Implementations', Blocks],
  ['Peek References', Link],
  ['Rename Symbol', Pencil],
  ['Format Document', AlignLeft],
  ['Format Selection', Indent],
  ['Refactor...', Wrench],
  ['Source Action...', Sparkles],
  ['Revert this change', Undo],
];

/** Items whose label goes on to say how many lines, or which one. */
const BY_LABEL_START: [string, Icon][] = [
  ['Copy deleted line', Copy],
  ['Copy changed line', Copy],
];

const STYLE_ID = 'monaco-menu-icons';

function rule(match: '=' | '^=', label: string, icon: Icon): string {
  return `.context-view.monaco-menu-container .action-label[aria-label${match}"${label}"] { --monaco-menu-icon: ${iconMaskUrl(icon)}; }`;
}

export function installMonacoMenuIcons(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = [
    ...BY_LABEL.map(([label, icon]) => rule('=', label, icon)),
    ...BY_LABEL_START.map(([label, icon]) => rule('^=', label, icon)),
  ].join('\n');
  document.head.appendChild(style);
}
