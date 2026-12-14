import { Account, type AccountDto } from '@runova/mail-ui';
import { type ReactNode, useEffect, useRef } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ArrowLeft, Ban, FileSignature, Filter, Sliders, Tag, UserRound } from '@/components/icons';
import { GLASS_PANEL, SideNavRow } from '@/components/pageKit';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Addresses } from './Addresses';
import { General } from './General';
import { Rules } from './Rules';
import { Senders } from './Senders';
import { Sorting } from './Sorting';

interface Tab {
  path: string;
  label: string;
  icon: ReactNode;
  element: ReactNode;
}

/** How somebody's own mail works. Without a mailbox there is only the account. */
export function Settings({
  tab,
  hasMailbox,
  onChanged,
}: {
  tab: string;
  hasMailbox: boolean;
  onChanged: (me: AccountDto) => void;
}) {
  const navigate = useNavigate();
  const active = useRef<HTMLDivElement>(null);
  // On a phone they are in a row that is longer than the screen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another tab is another element
  useEffect(() => {
    active.current?.scrollIntoView?.({ inline: 'center', block: 'nearest' });
  }, [tab]);
  const account: Tab = {
    path: 'account',
    label: 'Account',
    icon: <UserRound />,
    element: <Account onChanged={onChanged} />,
  };
  const tabs: Tab[] = hasMailbox
    ? [
        { path: 'general', label: 'General', icon: <Sliders />, element: <General /> },
        {
          path: 'addresses',
          label: 'Names and signatures',
          icon: <FileSignature />,
          element: <Addresses />,
        },
        { path: 'sorting', label: 'Folders and labels', icon: <Tag />, element: <Sorting /> },
        { path: 'rules', label: 'Rules', icon: <Filter />, element: <Rules /> },
        { path: 'senders', label: 'Senders', icon: <Ban />, element: <Senders /> },
        account,
      ]
    : [account];
  const here = tabs.find((one) => one.path === tab);
  if (!here) return <Navigate to={`/settings/${tabs[0]?.path}`} replace />;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2 pt-0 md:flex-row">
      <nav
        aria-label="Settings"
        className={cn(GLASS_PANEL, 'shrink-0 gap-1 p-2 md:w-56 md:overflow-y-auto')}
      >
        {hasMailbox ? (
          <Button
            variant="ghost"
            size="sm"
            className="hidden justify-start md:flex"
            onClick={() => navigate('/mail/inbox')}
          >
            <ArrowLeft /> Back to the mail
          </Button>
        ) : null}
        <div className="flex gap-1 overflow-x-auto [scrollbar-width:none] md:flex-col md:gap-0.5 md:overflow-visible">
          {tabs.map(({ path, label, icon }) => (
            <div key={path} ref={path === tab ? active : undefined} className="shrink-0">
              <SideNavRow
                group="mail-settings"
                active={path === tab}
                icon={icon}
                label={label}
                onSelect={() => navigate(`/settings/${path}`)}
              />
            </div>
          ))}
        </div>
      </nav>
      <main key={tab} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        {here.element}
      </main>
    </div>
  );
}
