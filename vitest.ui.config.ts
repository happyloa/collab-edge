import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  // The app build gets these from Vinext's own plugin.
  resolve: {
    alias: {
      'next/link': 'vinext/shims/link',
      'next/navigation': 'vinext/shims/navigation',
    },
  },
  test: { environment: 'jsdom', include: ['tests/**/*.test.tsx'] },
});
