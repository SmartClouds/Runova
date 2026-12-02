/**
 * The admin sidebar below 1024px: a drawer opened from the top bar's menu button. Focus moves into
 * it, the page behind it takes no input, and Escape, the backdrop or the close button put it away
 * and give focus back to the menu button. From 1024px the same element is a plain column, so the
 * drawer state is dropped when the window grows past that.
 */
export function setUpAdminShell(root: Document) {
  const sidebar = root.querySelector<HTMLElement>('[data-admin-sidebar]');
  const opener = root.querySelector<HTMLButtonElement>('[data-admin-open]');
  const backdrop = root.querySelector<HTMLElement>('[data-admin-backdrop]');
  if (!sidebar || !opener || !backdrop) return;
  const closer = sidebar.querySelector<HTMLButtonElement>('[data-admin-close]');
  const behind = root.querySelectorAll<HTMLElement>('[data-admin-behind]');

  const isOpen = () => sidebar.hasAttribute('data-open');

  const set = (open: boolean) => {
    sidebar.toggleAttribute('data-open', open);
    if (open) {
      sidebar.setAttribute('role', 'dialog');
      sidebar.setAttribute('aria-modal', 'true');
      sidebar.setAttribute('aria-label', 'Admin menu');
    } else {
      sidebar.removeAttribute('role');
      sidebar.removeAttribute('aria-modal');
      sidebar.removeAttribute('aria-label');
    }
    backdrop.hidden = !open;
    opener.setAttribute('aria-expanded', String(open));
    for (const element of behind) element.toggleAttribute('inert', open);
    root.body.style.overflow = open ? 'hidden' : '';
  };

  const close = () => {
    if (!isOpen()) return;
    set(false);
    opener.focus();
  };

  opener.addEventListener('click', () => {
    set(true);
    closer?.focus();
  });
  closer?.addEventListener('click', close);
  backdrop.addEventListener('click', close);
  root.addEventListener('keydown', (event) => {
    // A dialog or a menu inside the drawer answers its own Escape first.
    if (event.key === 'Escape' && !event.defaultPrevented) close();
  });

  const wide = root.defaultView?.matchMedia?.('(min-width: 64rem)');
  wide?.addEventListener('change', () => {
    if (wide.matches && isOpen()) set(false);
  });
}
