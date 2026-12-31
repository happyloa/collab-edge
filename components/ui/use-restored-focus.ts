'use client';
import { useLayoutEffect, useRef } from 'react';

/**
 * Disabling the controls while a request runs takes focus from the one that
 * sent it. Gives it back afterwards, unless it is gone or focus has moved on.
 */
export function useRestoredFocus(busy: boolean) {
  const sender = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (busy) {
      // Browsers drop the focus only when they next update the page.
      sender.current = document.activeElement;
      return;
    }
    const control = sender.current;
    sender.current = null;
    if (
      control instanceof HTMLElement &&
      control.isConnected &&
      document.activeElement === document.body
    )
      // A failure may scroll to its notice, so leave the page there.
      control.focus({ preventScroll: true });
  }, [busy]);
}
