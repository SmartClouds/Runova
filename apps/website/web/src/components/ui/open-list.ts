// A select with the site's own list (global.css, .app-select) takes its keys in the page, so a
// Radix dialog or drawer around it would close on the Escape meant for the list. Stopping the event
// before Radix's listener on the document leaves the browser to close the list alone. Only that
// list puts focus on an <option>, so a browser's own list is not affected.
function keepEscapeInList(event: KeyboardEvent) {
  if (event.key === 'Escape' && event.target instanceof HTMLOptionElement) event.stopPropagation();
}

if (typeof window !== 'undefined') window.addEventListener('keydown', keepEscapeInList, true);
