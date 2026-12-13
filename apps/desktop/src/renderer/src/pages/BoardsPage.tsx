import BoardPage from '@shared/boards/ui/BoardPage';
import BoardsHome from '@shared/boards/ui/BoardsHome';
import MyWork from '@shared/boards/ui/MyWork';
import SearchCards from '@shared/boards/ui/SearchCards';
import type { ReactNode } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { SignInButton } from '@/components/account/SignInButton';
import { Card, EmptyState, SquareKanban } from '@/components/boards/kit';
import { Button } from '@/components/ui/button';
import { useAccountStatus } from '@/hooks/useAccount';

/**
 * Boards, a task manager for teams (E143). The pages are the ones the website has, from
 * src/shared/boards/ui, with the app's own parts under them (components/boards/kit).
 */

function Page({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-6xl p-6">{children}</div>;
}

/** A board fills the page area and scrolls inside itself, so its lists never leave the window. */
function Board({ meId }: { meId: number }) {
  const { boardId = '' } = useParams();
  if (!/^[1-9]\d{0,14}$/.test(boardId)) return <Navigate to="/boards" replace />;
  return (
    <div className="relative flex-1">
      <div className="absolute inset-0 p-2">
        <BoardPage key={boardId} boardId={Number(boardId)} meId={meId} />
      </div>
    </div>
  );
}

function NoAccount({ again }: { again: boolean }) {
  return (
    <Card className="mx-auto mt-[12vh] w-full max-w-lg">
      <EmptyState
        icon={<SquareKanban />}
        title={again ? 'Sign in again to see your boards' : 'Plan work with your team'}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <SignInButton label={again ? 'Sign in again' : 'Sign in'} />
            {!again && (
              <Button
                variant="soft"
                onClick={() => void window.runova.account.openWebsite('/account/register')}
              >
                Make an account
              </Button>
            )}
          </div>
        }
      >
        {again
          ? 'Your account signed this computer out: the session ended, or the password changed.'
          : 'Boards hold lists of cards with dates, checklists, files and comments, live for everyone on the team. They are part of a Runova account and free on every plan.'}
      </EmptyState>
    </Card>
  );
}

export default function BoardsPage(): React.JSX.Element {
  const { data: status } = useAccountStatus();
  if (!status) return <div className="p-6" />;
  if (status.state !== 'signed-in') return <NoAccount again={false} />;
  if (status.needsSignIn) return <NoAccount again />;
  return (
    <Routes>
      <Route
        index
        element={
          <Page>
            <BoardsHome />
          </Page>
        }
      />
      <Route
        path="work"
        element={
          <Page>
            <MyWork />
          </Page>
        }
      />
      <Route
        path="search"
        element={
          <Page>
            <SearchCards />
          </Page>
        }
      />
      <Route path=":boardId" element={<Board meId={status.account.id} />} />
      <Route path="*" element={<Navigate to="/boards" replace />} />
    </Routes>
  );
}
