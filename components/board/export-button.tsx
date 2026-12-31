'use client';
import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { useI18n } from '../ui/i18n';
import { useRestoredFocus } from '../ui/use-restored-focus';

/**
 * Explains on a press why an export has to wait: a disabled button takes no
 * focus, and touch screens never show its title. The explanation goes away
 * when a change is confirmed, so it lies over the page and moves nothing.
 */
export function ExportButton({
  ready,
  exporting,
  onExport,
}: {
  ready: boolean;
  exporting: boolean;
  onExport: () => void;
}) {
  const { t } = useI18n();
  useRestoredFocus(exporting);
  const [pressed, setPressed] = useState(false);
  const explained = pressed && !ready;
  const reason = t('Connect and finish pending edits before exporting.');
  useEffect(() => {
    if (!pressed) return;
    // Safari does not focus a button that is clicked, so blur is not enough.
    const dismiss = () => setPressed(false);
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [pressed]);
  return (
    <>
      <button
        className="button ghost"
        onClick={() => {
          if (ready) onExport();
          else setPressed(true);
        }}
        onBlur={() => setPressed(false)}
        disabled={exporting}
        aria-disabled={!ready}
        aria-busy={exporting}
        title={
          ready
            ? t('Exports current board data without attachment files.')
            : reason
        }
      >
        <Download size={16} aria-hidden="true" />
        <span className="max-sm:sr-only">{t('Export board JSON')}</span>
      </button>
      <p
        role="status"
        className={
          explained
            ? 'surface absolute top-full right-0 z-10 -mt-2 w-64 p-3 text-sm whitespace-normal shadow-float'
            : 'sr-only'
        }
      >
        {explained && reason}
      </p>
    </>
  );
}
