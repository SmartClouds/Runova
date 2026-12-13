/** Whether a key press belongs to a field, a menu or a dialog rather than to the board. */
export const isTaken = (event: KeyboardEvent): boolean =>
  event.defaultPrevented ||
  event.metaKey ||
  event.ctrlKey ||
  event.altKey ||
  (event.target instanceof Element &&
    event.target.closest(
      'input, textarea, select, [contenteditable], [role=dialog], [role=menu]',
    ) !== null) ||
  document.querySelector('[role=dialog], [role=alertdialog]') !== null;
