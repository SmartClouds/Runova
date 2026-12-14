import { type ReactNode, useEffect, useRef } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Archive,
  AtSign,
  Cloud,
  Gauge,
  Globe,
  History,
  ListUnordered,
  Send,
  Server,
  Users,
} from '@/components/icons';
import { GLASS_PANEL, SECTION_HEADING, SideNavRow } from '@/components/pageKit';
import { cn } from '@/lib/utils';
import type { AccountDto } from '../api/types';
import { isAdmin, isOwner, useAdminPath, useMail } from '../parts/mail';
import { Guide } from '../setup/Guide';
import { Activity } from './Activity';
import { Addresses } from './Addresses';
import { Backups } from './Backups';
import { Connection } from './Connection';
import { Domain, Domains } from './Domains';
import { Log } from './Log';
import { Overview } from './Overview';
import { People, Person } from './People';
import { SendingServices } from './SendingServices';
import { ServerSettings } from './ServerSettings';

interface Screen {
  path: string;
  label: string;
  icon: ReactNode;
  element: ReactNode;
  may: (me: AccountDto) => boolean;
}

const anybody = () => true;

/** Every screen, with who gets to it. The server decides the same for each request. */
const GROUPS: { heading?: string; screens: Screen[] }[] = [
  {
    screens: [
      { path: '', label: 'Overview', icon: <Gauge />, element: <Overview />, may: isAdmin },
    ],
  },
  {
    heading: 'Mail',
    screens: [
      { path: 'domains', label: 'Domains', icon: <Globe />, element: <Domains />, may: anybody },
      { path: 'people', label: 'People', icon: <Users />, element: <People />, may: anybody },
      {
        path: 'addresses',
        label: 'Addresses',
        icon: <AtSign />,
        element: <Addresses />,
        may: anybody,
      },
      {
        path: 'sending',
        label: 'Sending',
        icon: <Send />,
        element: <SendingServices />,
        may: isAdmin,
      },
    ],
  },
  {
    heading: 'Watch',
    screens: [
      { path: 'log', label: 'Log', icon: <ListUnordered />, element: <Log />, may: anybody },
      {
        path: 'activity',
        label: 'Activity',
        icon: <History />,
        element: <Activity />,
        may: isAdmin,
      },
    ],
  },
  {
    heading: 'Server',
    screens: [
      {
        path: 'connection',
        label: 'Connection',
        icon: <Cloud />,
        element: <Connection />,
        may: isAdmin,
      },
      { path: 'backups', label: 'Backups', icon: <Archive />, element: <Backups />, may: isOwner },
      {
        path: 'server',
        label: 'Notifications and updates',
        icon: <Server />,
        element: <ServerSettings />,
        may: isAdmin,
      },
    ],
  },
];

const DomainScreen = () => <Domain id={useParams().id ?? ''} />;
const PersonScreen = () => <Person id={useParams().id ?? ''} />;

/** The admin panel: its menu and its screens. `footer` stands under the menu. */
export function AdminScreens({ footer }: { footer?: ReactNode }) {
  const { me, base } = useMail();
  const to = useAdminPath();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const here = pathname.slice(base.length + 1).split('/')[0] ?? '';
  const groups = GROUPS.map((group) => ({
    ...group,
    screens: group.screens.filter(({ may }) => may(me)),
  })).filter(({ screens }) => screens.length > 0);
  const screens = groups.flatMap((group) => group.screens);

  // On a phone the menu is one line, and the screen that is open can be beyond its edge.
  const menu = useRef<HTMLElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: it follows the screen
  useEffect(() => {
    menu.current
      ?.querySelector('[aria-current]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [here]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2 md:flex-row">
      <nav
        ref={menu}
        aria-label="Mail server"
        className={cn(GLASS_PANEL, 'shrink-0 md:w-56 md:overflow-y-auto')}
      >
        <div className="flex gap-1 overflow-x-auto p-2 md:flex-1 md:flex-col md:gap-0 md:overflow-visible">
          {groups.map(({ heading, screens: some }) => (
            <div key={heading ?? ''} className="flex gap-1 md:flex-col md:gap-0.5 md:pb-3">
              {heading ? (
                <h2 className={cn(SECTION_HEADING, 'hidden px-2.5 pb-1 md:block')}>{heading}</h2>
              ) : null}
              {some.map(({ path, label, icon }) => (
                <div key={path} className="shrink-0">
                  <SideNavRow
                    group="mail-admin"
                    active={here === path}
                    icon={icon}
                    label={label}
                    onSelect={() => navigate(to(path))}
                  />
                </div>
              ))}
            </div>
          ))}
        </div>
        {footer ? <div className="shrink-0 p-2">{footer}</div> : null}
      </nav>
      {/* A new screen starts at its top. */}
      <main key={here} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <Routes>
          {screens.map(({ path, element }) => (
            <Route key={path} path={path || '/'} element={element} />
          ))}
          <Route path="domains/:id" element={<DomainScreen />} />
          <Route path="people/:id" element={<PersonScreen />} />
          {isOwner(me) ? <Route path="setup" element={<Guide />} /> : null}
          <Route path="*" element={<Navigate to={to(screens[0]?.path)} replace />} />
        </Routes>
      </main>
    </div>
  );
}
