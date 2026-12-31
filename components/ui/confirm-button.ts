import type { MouseEvent } from 'react';

/** Cancel removes itself, so hand focus back to the button beside it. */
export function focusConfirmButton(cancel: HTMLElement) {
  if (cancel.previousElementSibling instanceof HTMLElement)
    cancel.previousElementSibling.focus();
}

/**
 * The button that asks turns into the one that confirms, so the second half of
 * a double-click would confirm a question nobody has read.
 */
export function isDoubleClick(event: MouseEvent) {
  return event.detail > 1;
}
