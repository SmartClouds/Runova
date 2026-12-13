import compose from '../../../../mail/install/compose.yaml?raw';
import garageImage from '../../../../mail/install/garage-image.txt?raw';
import template from '../../../../mail/install/install.template.sh?raw';
import { buildInstaller } from '../../../../mail/install/installer.mjs';
import command from '../../../../mail/install/runova-mail.sh?raw';

/** The installer of Runova Mail, a shell script. The mail server comes out with each release of the app. */
export const mailInstaller = (version: string): string =>
  buildInstaller(version, { template, compose, command, garageImage });

/** What the mail servers ask once a day (E157). They take a finished version and nothing else. */
export const mailLatest = (version: string): { version: string } | null =>
  /^\d+\.\d+\.\d+$/.test(version) ? { version } : null;
