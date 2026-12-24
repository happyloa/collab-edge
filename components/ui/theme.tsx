'use client';
import { useI18n } from './i18n';
import { themeCookie } from './theme-cookie';
import { Moon, Sun } from 'lucide-react';
import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export function ThemeToggle() {
  const { t } = useI18n();

  const ready = useSyncExternalStore(subscribe, clientReady, serverReady);
  return (
    <button
      className="icon-button motion-icon"
      aria-label={t('Toggle color theme')}
      disabled={!ready}
      onClick={() => {
        const root = document.documentElement;
        const dark = getComputedStyle(root).colorScheme === 'dark';
        const theme = dark ? 'light' : 'dark';
        root.dataset.theme = theme;
        document.cookie = `${themeCookie}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
      }}
    >
      <Sun size={18} className="theme-icon-light" />
      <Moon size={18} className="theme-icon-dark" />
    </button>
  );
}
