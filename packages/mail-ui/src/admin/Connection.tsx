import { Loaded, Page } from '../parts/Page';
import { CloudflareCards, useCloudflare } from './Cloudflare';

/** How the server is reached: Cloudflare, and the address. */
export function Connection() {
  const status = useCloudflare();
  return (
    <Page title="Connection" description="How mail and people get to this server.">
      <Loaded of={status} rows={2}>
        {(now) => <CloudflareCards status={now} />}
      </Loaded>
    </Page>
  );
}
