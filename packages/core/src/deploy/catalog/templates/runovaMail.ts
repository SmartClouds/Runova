import { z } from 'zod';
import { defineCatalogTemplate } from '../define.js';
import { CATALOG_IMAGES } from '../images.js';
import type { PinnedImage } from '../types.js';
import { appUrl, fact } from './shared.js';

/**
 * Garage, for one server on its own: a copy of everything would need more servers. Its keys come
 * from the environment. apps/mail/install/compose.yaml has the same text, and a test compares them.
 */
export const GARAGE_CONFIG = `metadata_dir = "/var/lib/garage/meta"
data_dir = "/var/lib/garage/data"
db_engine = "sqlite"
replication_factor = 1
metadata_auto_snapshot_interval = "6h"
rpc_bind_addr = "[::]:3901"

[s3_api]
s3_region = "garage"
api_bind_addr = "[::]:3900"
`;

/**
 * Below 1024, where only root can listen. Runova reaches the mail server through this port over SSH,
 * so somebody else on the server who took it while the mail server is down would be told its passwords.
 */
export const RUNOVA_MAIL_PORT = 880;

const LOW_PORT = 'Use a port from 1 to 1023, which nobody but root can take on the server.';

/** Only a name, so it is the same everywhere: "RunovaMail1" in hex after the GK that Garage wants. */
const GARAGE_KEY_NAME = 'GK52756e6f76614d61696c31';

/** A function, because the image's digest is only known once a release has pushed it (mailImage.ts). */
export const runovaMail = (image: PinnedImage) =>
  defineCatalogTemplate({
    id: 'runova-mail',
    name: 'Runova Mail',
    description: 'Your own email server: mailboxes for your domains, webmail and apps for phones.',
    category: 'messaging',
    homepage: 'https://runovahq.com',
    versions: [
      {
        id: image.tag.split('.')[0],
        label: 'Runova Mail {app}',
        images: { app: image, storage: CATALOG_IMAGES.garage2 },
      },
    ],
    defaultVersion: image.tag.split('.')[0],
    parameters: z.object({
      port: z
        .number({ error: 'Enter a port number.' })
        .int('A port is a whole number.')
        .min(1, LOW_PORT)
        .max(1023, LOW_PORT)
        .default(RUNOVA_MAIL_PORT),
    }),
    fields: {
      port: {
        label: 'Port',
        help: 'The port on the server itself. The world comes in through a Cloudflare tunnel instead.',
        input: 'port',
      },
    },
    secrets: [
      { key: 'MAIL_SETUP_CODE', label: 'Setup code', kind: 'password', length: 20 },
      { key: 'GARAGE_SECRET_KEY', label: 'Mail storage key', kind: 'hex', length: 32 },
      { key: 'GARAGE_RPC_SECRET', label: 'Mail storage secret', kind: 'hex', length: 32 },
    ],
    minMemoryMb: 512,
    firstVisitorSetup: false,
    exposureNote:
      'It needs no domain here. Open Mail in Runova afterwards: the server gets its own address through Cloudflare, with no open port.',
    acknowledgments: [],
    build: ({ version, params, secret, publicUrl }) => ({
      services: {
        mail: {
          image: 'app',
          environment: {
            Mail__SetupCode: { secret: 'MAIL_SETUP_CODE' },
            Mail__InstalledBy: 'runova',
            Mail__Garage__Endpoint: 'http://garage:3900',
            Mail__Garage__AccessKey: GARAGE_KEY_NAME,
            Mail__Garage__SecretKey: { secret: 'GARAGE_SECRET_KEY' },
          },
          ports: [{ label: 'Mail server', target: 8480, published: params.port }],
          volumes: [{ volume: 'mail', target: '/data' }],
          healthcheck: {
            test: ['CMD', 'dotnet', 'runova-mail.dll', 'health'],
            // A large mailbox takes a while to move to a new version.
            startPeriod: '4m',
          },
          dependsOn: ['garage'],
          stopGracePeriod: '30s',
        },
        garage: {
          image: 'storage',
          command: ['/garage', 'server', '--single-node', '--default-bucket'],
          environment: {
            GARAGE_RPC_SECRET: { secret: 'GARAGE_RPC_SECRET' },
            GARAGE_DEFAULT_ACCESS_KEY: GARAGE_KEY_NAME,
            GARAGE_DEFAULT_SECRET_KEY: { secret: 'GARAGE_SECRET_KEY' },
            GARAGE_DEFAULT_BUCKET: 'runova-mail',
          },
          files: [{ target: '/etc/garage.toml', content: GARAGE_CONFIG }],
          volumes: [{ volume: 'garage', target: '/var/lib/garage' }],
          healthcheck: { test: ['CMD', '/garage', 'status'], startPeriod: '1m' },
        },
      },
      web: null,
      facts: [
        fact('version', 'Version', version.label),
        fact('url', 'On the server itself', appUrl(publicUrl, params.port)),
        fact('setup-code', 'Setup code', secret('MAIL_SETUP_CODE'), true),
      ],
    }),
  });
