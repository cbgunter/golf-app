/// <reference types="vite/client" />
/** Public site origin, defined once. Override with VITE_PUBLIC_URL at build time. */
export const PUBLIC_ORIGIN: string =
  ((import.meta.env.VITE_PUBLIC_URL as string | undefined) || 'https://golf.caseyhunter.net').replace(/\/+$/, '');
