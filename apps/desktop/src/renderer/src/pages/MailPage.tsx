import { coreErrorMessage } from '@shared/coreErrors';
import type { MailServerView } from '@shared/mail/bridge';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { ConnectMail } from '@/components/mail/ConnectMail';
import { InstallMail } from '@/components/mail/InstallMail';
import { MailPanel } from '@/components/mail/MailPanel';
import { LoadFailure } from '@/components/pageKit';
import { queryKeys } from '@/lib/queryKeys';
import { usePageHeader } from '@/stores/pageHeaderStore';

/**
 * Mail (E161): puts Runova Mail on a server and runs it. The panel is the one of the mail server
 * itself (packages/mail-ui), drawn here with the app's own parts.
 */
export default function MailPage(): React.JSX.Element {
  usePageHeader('Mail', 'Your own email server: domains, people, addresses and how it is doing.');
  const queries = useQueryClient();
  const mail = useQuery({
    queryKey: queryKeys.mailServers,
    queryFn: () => window.runova.mail.servers(),
  });
  const changed = useCallback(
    () => void queries.invalidateQueries({ queryKey: queryKeys.mailServers }),
    [queries],
  );
  useEffect(() => window.runova.mail.onChanged(changed), [changed]);

  if (mail.error)
    return (
      <div className="p-6">
        <LoadFailure
          message={`The mail servers could not be read. ${coreErrorMessage(mail.error)}`}
          retry={() => void mail.refetch()}
        />
      </div>
    );
  if (!mail.data) return <div className="p-6" />;
  const servers = mail.data;
  return (
    <div className="relative flex-1">
      <div className="absolute inset-0">
        <Routes>
          <Route
            index
            element={<Navigate to={servers[0] ? `/mail/${servers[0].id}` : '/mail/new'} replace />}
          />
          <Route path="new" element={<NewServer servers={servers} onChanged={changed} />} />
          <Route path=":server/*" element={<OneServer servers={servers} onChanged={changed} />} />
        </Routes>
      </div>
    </div>
  );
}

const useSavedServers = () =>
  useQuery({
    queryKey: queryKeys.deployServers,
    queryFn: () => window.runova.deploy.listServers(),
    meta: { silentLoading: true },
  });

function OneServer({
  servers,
  onChanged,
}: {
  servers: MailServerView[];
  onChanged: () => void;
}): React.JSX.Element {
  const { server: id } = useParams();
  const saved = useSavedServers().data;
  const server = servers.find((one) => one.id === id);
  if (!server) return <Navigate to="/mail" replace />;
  const runsOn = saved?.find((one) => one.id === server.serverId) ?? null;
  return <MailPanel server={server} servers={servers} runsOn={runsOn} onChanged={onChanged} />;
}

function NewServer({
  servers,
  onChanged,
}: {
  servers: MailServerView[];
  onChanged: () => void;
}): React.JSX.Element {
  const navigate = useNavigate();
  const saved = useSavedServers();
  const canInstall = useQuery({
    queryKey: queryKeys.mailCanInstall,
    queryFn: () => window.runova.mail.canInstall(),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const [isConnecting, setIsConnecting] = useState(false);

  // Its page turns back while the list does not have it, so it opens once the list does.
  const [next, setNext] = useState<{ id: string; screen: string } | null>(null);
  const open = ({ id }: MailServerView, screen = '') => {
    setNext({ id, screen });
    onChanged();
  };
  if (next && servers.some(({ id }) => id === next.id))
    return <Navigate to={`/mail/${next.id}${next.screen}`} replace />;

  if (!canInstall.isFetched || saved.isPending) return <div className="p-6" />;
  const back = servers[0];
  if (isConnecting || !canInstall.data) {
    return (
      <ConnectMail
        onConnected={(server) => open(server)}
        onBack={
          canInstall.data
            ? { label: 'Install a new one instead', go: () => setIsConnecting(false) }
            : back && { label: 'Back', go: () => navigate(`/mail/${back.id}`) }
        }
      />
    );
  }
  return (
    <InstallMail
      servers={saved.data ?? []}
      onInstalled={(server) => open(server, '/setup')}
      onConnect={() => setIsConnecting(true)}
    />
  );
}
