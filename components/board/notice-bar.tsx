'use client';
import { useEffect, useState } from 'react';
import { useI18n } from '../ui/i18n';

const noticeSelector = '[data-board-notice]';
// Room for the bar at its tallest, three lines on a 320 px screen.
const barSpace = 96;

/** The top, unless the notice is further down or the control in use is there. */
function edgeFor(notice: Element) {
  if (notice.getBoundingClientRect().top > 0) return 'bottom';
  const focused = document.activeElement;
  if (!focused || focused.contains(notice)) return 'top';
  const { top, bottom } = focused.getBoundingClientRect();
  return top < barSpace && bottom > 0 ? 'bottom' : 'top';
}

/**
 * Leads to the first notice above the columns while none is on screen. The
 * notices are alerts themselves, so this one is not announced again, and it
 * never scrolls by itself: that could happen while typing or dragging.
 */
export function NoticeBar({
  message,
  noticeIds,
}: {
  message: string;
  /** Changes with the notices on the page, which are then observed again. */
  noticeIds: string;
}) {
  const { t } = useI18n();
  const [edge, setEdge] = useState<'top' | 'bottom' | null>(null);
  useEffect(() => {
    const notices = [...document.querySelectorAll(noticeSelector)];
    const onScreen = new Set<Element>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries)
          if (isIntersecting) onScreen.add(target);
          else onScreen.delete(target);
        setEdge(onScreen.size > 0 ? null : edgeFor(notices[0]!));
      },
      // The last few pixels of a notice tell nobody anything.
      { rootMargin: '-48px 0px' },
    );
    for (const notice of notices) observer.observe(notice);
    return () => observer.disconnect();
  }, [noticeIds]);
  if (!edge) return null;
  return (
    <div
      data-notice-bar={edge}
      className={`surface attention fixed inset-x-4 z-20 mx-auto flex w-fit max-w-lg items-center gap-3 border-y-control-border border-r-control-border py-1.5 pr-1.5 pl-4 text-sm shadow-float ${edge === 'top' ? 'top-[max(0.75rem,env(safe-area-inset-top))]' : 'bottom-[max(0.75rem,env(safe-area-inset-bottom))]'}`}
    >
      <span className="line-clamp-3 min-w-0 wrap-anywhere">{message}</span>
      <button
        type="button"
        className="button secondary shrink-0"
        onClick={() => {
          const notice = document.querySelector<HTMLElement>(noticeSelector);
          notice?.focus({ preventScroll: true });
          notice?.scrollIntoView({ block: 'start', behavior: 'instant' });
        }}
      >
        {t('View details')}
      </button>
    </div>
  );
}
