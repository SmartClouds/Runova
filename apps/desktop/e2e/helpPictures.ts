import type { Locator, Page } from '@playwright/test';

/**
 * The pictures in the Help articles (apps/desktop/src/shared/help/articles), taken by
 * websiteShots.e2e.ts from the same Northwind demo as the website's screenshots, after every
 * website shot, so the servers, sites and the board those set up are there to be pictured.
 *
 * Each one opens a route, waits for what the picture is about, does what it takes to get there (a
 * click that opens a dialog, say) and keeps the element it is about, or the whole window. An
 * article shows it as `![What it shows](images/<name>.webp)`; images.test.ts checks that every
 * picture is used and every article picture exists.
 */

/** A part of the 1600x1000 window, in CSS pixels. */
export interface ShotClip {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The whole window. */
export const WINDOW: ShotClip = { x: 0, y: 0, width: 1600, height: 1000 };
/**
 * The window without the status bar, whose CPU, memory and network figures are the machine's that
 * took the picture, not the demo's. Used where the picture shows where something is in the app.
 */
export const PAGE: ShotClip = { x: 0, y: 0, width: 1600, height: 972 };
/** The page under its header, without the menu and the status bar. */
export const CONTENT: ShotClip = { x: 242, y: 102, width: 1352, height: 868 };

export interface HelpPictureContext {
  /** The demo projects by name, such as `storefront`. */
  projectIds: Record<string, string>;
}

export interface HelpPicture {
  /** The file name without `.webp`, which the article uses. */
  name: string;
  route: string | ((context: HelpPictureContext) => string);
  /** Waits for the page to show what the picture is about. */
  ready?: (page: Page) => Promise<unknown>;
  /** Gets the screen into shape after it is ready: opens a dialog, a menu or a tab. */
  act?: (page: Page) => Promise<unknown>;
  /** The element to keep. Without it the picture is the whole window. */
  target?: (page: Page) => Locator;
  /** Room left around the element, in pixels. */
  pad?: number;
  /** The part of the window to keep when there is no element. CONTENT when left out. */
  clip?: ShotClip;
}

/** Waits for a text to show, which is how most pictures know their page has loaded. */
export function text(value: string | RegExp, timeout = 30_000) {
  return (page: Page) => page.getByText(value).first().waitFor({ timeout });
}

/** The open dialog. */
export function dialog(page: Page): Locator {
  return page.getByRole('dialog').last();
}

/** Clicks a button by its name, the first one when there are several. */
function click(name: string | RegExp) {
  return (page: Page) => page.getByRole('button', { name }).first().click();
}

/** Opens a section of the DevHost server on Deploy, which the website shots signed in to. */
function serverSection(name: string) {
  return async (page: Page) => {
    await page
      .getByRole('navigation', { name: 'Server sections' })
      .getByRole('button', { name })
      .click({ timeout: 30_000 });
    await page.waitForTimeout(2500);
  };
}

/** A Settings tab, kept to the page under its header. */
function settingsTab(name: string, tab: string, waitFor: string | RegExp): HelpPicture {
  return { name, route: `/settings?tab=${tab}`, ready: text(waitFor) };
}

/**
 * The pictures taken from screens that need nothing more than a route and a click. The ones that
 * need the demo's servers, runs or boards set up first are taken inside the website shots.
 */
export const HELP_PICTURES: HelpPicture[] = [
  { name: 'getting-started-window', route: '/projects', ready: text('company-blog'), clip: PAGE },
  {
    name: 'dashboard-top-cards',
    route: '/',
    ready: text('24.03M'),
    clip: { x: 242, y: 102, width: 1352, height: 180 },
  },
  { name: 'help-center-home', route: '/help', ready: text('Find your way around Runova') },
  {
    name: 'interface-tour-sidebar',
    route: '/',
    ready: text('Tokens today'),
    target: (page) => page.locator('aside').first(),
    pad: 4,
  },
  {
    name: 'command-palette',
    route: '/',
    ready: text('Tokens today'),
    act: async (page) => {
      await page.keyboard.press('Control+K');
      await page.getByRole('dialog').first().waitFor();
      await page.keyboard.type('vault');
      await page.waitForTimeout(800);
    },
    target: dialog,
    pad: 0,
  },
  settingsTab('settings-agents', 'agents', /Default CLI/),
  settingsTab('keyboard-shortcuts-settings', 'shortcuts', /Shortcuts/),
  settingsTab('ai-providers-settings', 'ai', /Providers/),
  settingsTab('ai-access-settings', 'aiAccess', /AI access/),
  settingsTab('notifications-settings', 'notifications', /Notifications/),
  settingsTab('backup-restore-data', 'data', /Export/),
  { name: 'account-sync-account', route: '/account', ready: text(/Devices|Sign out/) },
  { name: 'help-center-article', route: '/help/vault', ready: text('Create your vault') },
  { name: 'ask-ai-page', route: '/ask-ai', ready: text(/Ask AI/) },
  {
    name: 'writing-voice-settings',
    route: '/settings?tab=ai',
    ready: text('Writing check'),
    act: async (page) => {
      await page
        .getByText('Voice input')
        .first()
        .evaluate((node) => node.scrollIntoView());
      await page.waitForTimeout(800);
    },
  },
  {
    name: 'deploy-server-core',
    route: '/deploy',
    ready: text('DevHost'),
    act: serverSection('Overview'),
  },
  {
    name: 'deploy-cleanup-section',
    route: '/deploy',
    ready: text('DevHost'),
    act: serverSection('Cleanup'),
  },
  {
    name: 'worktrees-switcher',
    route: ({ projectIds }) => `/workspace/${projectIds.storefront}`,
    ready: text('main checkout'),
    act: async (page) => {
      await click(/main checkout/)(page);
      await page.getByRole('menu').first().waitFor();
    },
    target: (page) => page.getByRole('menu').first(),
  },
  {
    name: 'orchestrator-start-team',
    route: '/orchestrator',
    ready: text('Put a team on it'),
    act: async (page) => {
      await click('Start a team')(page);
      await dialog(page).waitFor();
      await page.waitForTimeout(800);
    },
    target: dialog,
  },
  { name: 'orchestrator-teams', route: '/orchestrator?tab=teams', ready: text(/team/i) },
  { name: 'android-sdk-missing', route: '/android', ready: text('Android SDK not found') },
  {
    name: 'mail-connect',
    route: '/mail',
    ready: text(/Connect to a mail server|Install/),
  },
  {
    name: 'deploy-wordpress-connect',
    route: '/deploy',
    ready: text('WordPress sites'),
    act: async (page) => {
      await click('Connect a WordPress site')(page);
      await dialog(page).waitFor();
      await page.waitForTimeout(800);
    },
    target: dialog,
  },
  {
    name: 'deploy-ftp-add',
    route: '/deploy',
    ready: text('FTP and SFTP sites'),
    act: async (page) => {
      await click('Add an FTP or SFTP site')(page);
      await dialog(page).waitFor();
      await page.waitForTimeout(800);
    },
    target: dialog,
  },
  { name: 'cloudflare-connect', route: '/deploy?cloudflare=1', ready: text(/Cloudflare/) },
  { name: 'deploy-recaptcha-page', route: '/deploy?recaptcha=1', ready: text(/reCAPTCHA/) },
  {
    name: 'deploy-logs',
    route: '/deploy',
    ready: text('DevHost'),
    act: serverSection('Logs'),
  },
  {
    name: 'deploy-traffic-section',
    route: '/deploy',
    ready: text('DevHost'),
    act: serverSection('Traffic'),
  },
  {
    name: 'projects-new-project',
    route: '/projects',
    ready: text('company-blog'),
    act: async (page) => {
      await page
        .getByRole('button', { name: /^New Project/ })
        .first()
        .click();
      await dialog(page).waitFor();
      await page.waitForTimeout(800);
    },
    target: dialog,
  },
];
