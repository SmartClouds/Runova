import type { SshSignInInfo } from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';
import { Chip } from '@/components/pageKit';
import { SIGN_IN_TEXT } from './sshText';

/** The marks a sign-in carries: a new place first, since that is the one to read. */
export function SignInMarks({ row }: { row: SshSignInInfo }): React.JSX.Element | null {
  const marks: React.JSX.Element[] = [];
  if (row.place !== 'known') {
    marks.push(
      <Chip key="place" tone="warning" title={SIGN_IN_TEXT.placeHint[row.place]}>
        {row.place === 'firstEver' ? SIGN_IN_TEXT.firstEver : SIGN_IN_TEXT.newPlace}
      </Chip>,
    );
  }
  if (row.fromApp) marks.push(<Chip key="app">{SIGN_IN_TEXT.thisApp}</Chip>);
  if (row.trusted) marks.push(<Chip key="trusted">{SIGN_IN_TEXT.trusted}</Chip>);
  return marks.length > 0 ? <span className="flex flex-wrap gap-1">{marks}</span> : null;
}
