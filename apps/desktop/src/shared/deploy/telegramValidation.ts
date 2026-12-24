import type { AlertKind } from './protocol/generated/Runova.ServerCore.Contracts';

/**
 * Checks for the Telegram notifications form (as the user types) and its IPC handler (E30). They
 * follow the core's own rules (TelegramConfig.cs), case for case (see TelegramSettingsTests.cs), so
 * the form says "fine" and "no" where the server does. The core checks everything again.
 */

export type TelegramCheck<T> = { ok: true; value: T } | { ok: false; reason: string };

export const MAX_TELEGRAM_SERVER_NAME_LENGTH = 64;

/**
 * The alerts a server can send, in the order the form lists them, with words for a person. A new
 * setup sends every one of them.
 */
export const TELEGRAM_ALERT_KINDS: ReadonlyArray<{
  value: AlertKind;
  label: string;
  hint: string;
}> = [
  {
    value: 'backupFailed',
    label: 'Backup failed',
    hint: 'A backup plan could not make its backup, or a destination did not take it.',
  },
  {
    value: 'containerCrashLoop',
    label: 'Container keeps restarting',
    hint: 'A container exited on its own three times in ten minutes.',
  },
  {
    value: 'jobFailed',
    label: 'Job failed',
    hint: 'A deploy, image pull, upgrade or another job on the server failed.',
  },
  {
    value: 'diskPressure',
    label: 'Disk filling up',
    hint: 'A disk is over 90% full (critical over 95%).',
  },
  {
    value: 'certificateRenewalFailed',
    label: 'Certificate did not renew',
    hint: 'A website certificate could not be renewed.',
  },
  {
    value: 'rebootRequired',
    label: 'Reboot needed',
    hint: 'Installed updates are waiting for a restart.',
  },
  {
    value: 'firewallRolledBack',
    label: 'Firewall rolled back',
    hint: 'A firewall change was not confirmed in time, so the old rules are back.',
  },
  {
    value: 'firewallRollbackFailed',
    label: 'Firewall rollback failed',
    hint: 'Putting the old firewall rules back did not work.',
  },
  {
    value: 'originLockRefreshFailed',
    label: 'Cloudflare lock refresh failed',
    hint: "Cloudflare's address ranges could not be fetched or applied.",
  },
  {
    value: 'cloudflareTunnelDown',
    label: 'Cloudflare Tunnel down',
    hint: 'The tunnel lost its connection, so the sites and the core domain do not answer.',
  },
  {
    value: 'tunnelBreakGlassOpened',
    label: 'SSH opened by break-glass',
    hint: 'The tunnel or the core domain stopped answering, so the server opened SSH to everyone.',
  },
  {
    value: 'webScan',
    label: 'Website scanned',
    hint: 'An address probed a website for files and admin pages such as /.env or /phpmyadmin.',
  },
  {
    value: 'webBruteForce',
    label: 'Password guessing on a website',
    hint: 'An address tried many logins on a page such as /wp-login.php or /login.',
  },
  {
    value: 'webFlood',
    label: 'Website flooded',
    hint: 'An address, or the traffic as a whole, went far above what the website normally gets.',
  },
  {
    value: 'webInjection',
    label: 'Injection probes on a website',
    hint: 'Requests carried SQL injection, script injection, path traversal or Log4Shell attempts.',
  },
  {
    value: 'webShell',
    label: 'Web shell attempts on a website',
    hint: 'An address looked for a web shell, such as a script in an upload folder, and missed.',
  },
  {
    value: 'webShellAnswered',
    label: 'Web shell answered on a website',
    hint: 'A web shell path answered. The website may be compromised.',
  },
  {
    value: 'webTrap',
    label: 'Trap path hit on a website',
    hint: 'An address asked for one of the trap paths set on a site. No real visitor asks for those.',
  },
  {
    value: 'webFirewall',
    label: 'Firewall for requests on a website',
    hint: 'The firewall for requests matched requests to a site: a notice in Detect only, a warning once it refuses them.',
  },
  {
    value: 'sshBruteForce',
    label: 'SSH password guessing',
    hint: 'An address kept guessing SSH passwords while the server accepts them.',
  },
  {
    value: 'sshSignIn',
    label: 'SSH sign-ins',
    hint: 'Someone signed in over SSH from a new place, or at all when every sign-in is asked for.',
  },
  {
    value: 'filesChanged',
    label: 'Files changed on a website',
    hint: 'A new script appeared in a website since its release. The website may be compromised.',
  },
  {
    value: 'malwareFound',
    label: 'Malware found on a website',
    hint: 'The malware scan found code that looks like a web shell or a backdoor in a website.',
  },
  {
    value: 'serverChanged',
    label: 'Something changed on the server',
    hint: 'A new SSH key, user, sudo rule, cron job, systemd unit, preloaded library or SUID file appeared, or another place attackers use to stay changed.',
  },
  {
    value: 'suspiciousProcess',
    label: 'Suspicious process on the server',
    hint: 'A website started a shell, or something that looks like a crypto miner ran in a container or on the server.',
  },
  {
    value: 'blocklistFetchFailed',
    label: 'A blocklist could not be updated',
    hint: 'The server could not download a shared blocklist it uses. It keeps the last good copy until the next try works.',
  },
];

const KNOWN_KINDS: ReadonlySet<string> = new Set(TELEGRAM_ALERT_KINDS.map((kind) => kind.value));

const BOT_TOKEN = /^\d{1,20}:[A-Za-z0-9_-]{30,}$/;
const CHAT_ID = /^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

/** Trimmed when it looks like a token BotFather hands out. The reason never repeats it. */
export function checkBotToken(value: string): TelegramCheck<string> {
  const token = value.trim();
  return BOT_TOKEN.test(token)
    ? { ok: true, value: token }
    : {
        ok: false,
        reason:
          'That does not look like a bot token. BotFather gives one shaped like 123456789:AAH... when you create the bot.',
      };
}

/** A person or group (a number, a group's starting with -) or a channel's @name. */
export function checkChatId(value: string): TelegramCheck<string> {
  const chat = value.trim();
  return CHAT_ID.test(chat)
    ? { ok: true, value: chat }
    : {
        ok: false,
        reason:
          'Enter the chat ID of the person or group: a number such as 123456789 or -1001234567890, or a channel @name.',
      };
}

/** Trimmed. Empty is fine: the core then uses the machine's own name. */
export function checkTelegramServerName(value: string): TelegramCheck<string> {
  const name = value.trim();
  if (name.length > MAX_TELEGRAM_SERVER_NAME_LENGTH) {
    return {
      ok: false,
      reason: `Server name is too long (${MAX_TELEGRAM_SERVER_NAME_LENGTH} characters at most).`,
    };
  }
  if (CONTROL_CHARACTER.test(name)) {
    return { ok: false, reason: 'Server name cannot hold line breaks or tabs.' };
  }
  return { ok: true, value: name };
}

/** Known kinds, once each, in the order given. */
export function checkKinds(value: unknown): TelegramCheck<AlertKind[]> {
  if (!Array.isArray(value) || value.some((kind) => !KNOWN_KINDS.has(kind))) {
    return { ok: false, reason: 'Pick the alerts to send from the list.' };
  }
  return { ok: true, value: [...new Set(value as AlertKind[])] };
}
