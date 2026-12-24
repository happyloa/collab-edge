export type Theme = 'light' | 'dark';
export const themeCookie = 'collabedge_theme';
/** Undefined keeps the page on the system preference. */
export function parseTheme(value?: string): Theme | undefined {
  return value === 'light' || value === 'dark' ? value : undefined;
}
