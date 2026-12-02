// The script half of the `data-tooltip` chip (styles/global.css), for Astro markup without React.
// CSS shows it; this lets Escape or a press put it away, as the app's tooltips do.

export function setUpDataTooltips(root: ParentNode) {
  for (const host of root.querySelectorAll<HTMLElement>('[data-tooltip]')) {
    const dismiss = () => {
      host.dataset.dismissed = '';
    };
    const restore = () => {
      delete host.dataset.dismissed;
    };
    host.addEventListener('pointerdown', dismiss);
    host.addEventListener('pointerenter', restore);
    host.addEventListener('focusout', restore);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') dismiss();
    });
  }
}
