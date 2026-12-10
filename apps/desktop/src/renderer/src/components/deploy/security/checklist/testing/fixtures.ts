import type {
  ChecklistContainer,
  ChecklistItem,
  ContainerPortFixPreview,
  SecurityChecklist,
  SshHardeningChangeInfo,
  SshHardeningPreview,
} from '@shared/deploy/protocol/generated/Runova.ServerCore.Contracts';

/** A checklist as the core sends one for a fresh VPS, for the Security center's tests. */

function item(
  fields: Partial<ChecklistItem> & Pick<ChecklistItem, 'id' | 'title' | 'status'>,
): ChecklistItem {
  return {
    weight: 2,
    detail: `${fields.title} detail.`,
    fix: 'none',
    targets: [],
    ignored: false,
    ...fields,
  };
}

export const ITEMS: ChecklistItem[] = [
  item({ id: 'firewall', title: 'Firewall on', status: 'fail', weight: 3, fix: 'enableFirewall' }),
  item({
    id: 'ssh-passwords',
    title: 'SSH password login off',
    status: 'fail',
    weight: 3,
    fix: 'disableSshPasswordLogin',
  }),
  item({
    id: 'ssh-root',
    title: 'Root signs in with a key only',
    status: 'warn',
    fix: 'restrictRootLogin',
  }),
  item({
    id: 'auto-updates',
    title: 'Automatic security updates',
    status: 'fail',
    fix: 'enableAutomaticUpdates',
  }),
  item({ id: 'reboot', title: 'No reboot waiting', status: 'pass', weight: 1 }),
  item({
    id: 'exposure',
    title: 'No unexpected public ports',
    status: 'warn',
    fix: 'reviewExposure',
    targets: ['3000/tcp'],
  }),
  item({
    id: 'certificates',
    title: 'Certificates healthy',
    status: 'warn',
    fix: 'renewCertificates',
    targets: ['blog'],
  }),
  item({
    id: 'core-version',
    title: 'Server core up to date',
    status: 'warn',
    weight: 1,
    fix: 'updateCore',
    targets: ['1.54.0'],
  }),
  item({ id: 'owners-2fa', title: 'Two-factor for every Owner', status: 'unknown' }),
];

export const CHECKLIST: SecurityChecklist = {
  score: 31,
  items: ITEMS,
  ssh: {
    passwordLogin: true,
    keyboardInteractiveLogin: false,
    keyLogin: true,
    rootLogin: 'yes',
    managedByRunova: false,
  },
  coreVersion: '1.53.0',
  checkedAtUnixMs: Date.now(),
};

export const PREVIEW: SshHardeningPreview = {
  summary: 'SSH password login off',
  path: '/etc/ssh/sshd_config.d/00-runova.conf',
  content: '# Written by Runova\nPasswordAuthentication no\nKbdInteractiveAuthentication no\n',
  commands: [
    'write /etc/ssh/sshd_config.d/00-runova.conf',
    'sshd -t',
    'sshd -T',
    'systemctl reload ssh',
  ],
  proof: { keyLoginProven: true, explanation: 'This connection signed in as root with a key.' },
  allowed: true,
  confirmWithinSeconds: 60,
  notes: ['Connections open now stay open.'],
};

export function change(fields: Partial<SshHardeningChangeInfo> = {}): SshHardeningChangeInfo {
  const now = Date.now();
  return {
    id: '00000000-0000-4000-9000-000000000001',
    state: 'awaitingConfirmation',
    summary: 'SSH password login off',
    createdAtUnixMs: now,
    deadlineUnixMs: now + 60_000,
    requestedBy: 'maria',
    ...fields,
  };
}

export const STACK_ID = '00000000-0000-4000-9000-0000000000aa';

/** The container items (T040): a Runova app's public port, grafana from outside Runova, and an ignored socket. */
export const SHOP_WEB: ChecklistContainer = {
  subject: 'shop/web',
  name: 'shop-web-1',
  stackId: STACK_ID,
  stack: 'shop',
  service: 'web',
  status: 'fail',
  risk: 'It publishes 8080/tcp on every address, and Docker opens that past the firewall.',
  howToFix: ' services:\n   web:\n     ports:\n-      - "8080:80"\n+      - "127.0.0.1:8080:80"',
  canBindToLoopback: true,
};

export const GRAFANA: ChecklistContainer = {
  subject: 'monitoring/grafana',
  name: 'monitoring-grafana-1',
  service: 'grafana',
  status: 'fail',
  risk: 'It publishes 3001/tcp on every address, and Docker opens that past the firewall.',
  howToFix:
    ' services:\n   grafana:\n     ports:\n-      - "3001:3000"\n+      - "127.0.0.1:3001:3000"',
  canBindToLoopback: false,
};

export const SOCKET_IGNORE = {
  id: 9,
  itemId: 'container-docker-socket',
  subject: 'ops/agent',
  reason: 'Portainer manages the other apps.',
  createdBy: 'maria',
  createdAtUnixMs: 1,
};

export const CONTAINER_ITEMS: ChecklistItem[] = [
  item({
    id: 'container-ports',
    title: 'Container ports kept private',
    status: 'fail',
    weight: 3,
    targets: ['shop-web-1', 'monitoring-grafana-1'],
    containers: [SHOP_WEB, GRAFANA],
  }),
  item({
    id: 'container-docker-socket',
    title: 'No container holds the Docker socket',
    status: 'fail',
    weight: 3,
    ignored: true,
    containers: [
      {
        subject: 'ops/agent',
        name: 'ops-agent-1',
        service: 'agent',
        status: 'fail',
        risk: 'It holds the Docker socket, so whoever runs code in it controls the server.',
        howToFix:
          ' services:\n   agent:\n     volumes:\n-      - /var/run/docker.sock:/var/run/docker.sock',
        canBindToLoopback: false,
        ignore: SOCKET_IGNORE,
      },
    ],
  }),
];

export const CONTAINER_CHECKLIST: SecurityChecklist = {
  ...CHECKLIST,
  items: [...ITEMS, ...CONTAINER_ITEMS],
};

export const PORT_FIX_PREVIEW: ContainerPortFixPreview = {
  stackId: STACK_ID,
  stack: 'shop',
  service: 'web',
  revision: 1,
  changes: [{ target: 80, protocol: 'tcp', before: '0.0.0.0:8080', after: '127.0.0.1:8080' }],
  overrideText:
    'services:\n  web:\n    ports: !override\n      - target: 80\n        host_ip: 127.0.0.1\n',
  sites: [],
  warnings: [
    'Anything that reaches web on port 8080 from outside this server stops working.',
    'No website in Runova serves web directly on 8080, so people may open it on that port.',
  ],
  directUse: true,
};
