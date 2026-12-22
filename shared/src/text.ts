/** Ékezet- és kisbetű-független keresőszöveg. */
export function normalizeSearch(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
export function matchesSearch(haystack: string, query: string): boolean {
  const q = normalizeSearch(query);
  if (!q) return true;
  const h = normalizeSearch(haystack);
  return q.split(' ').every((part) => h.includes(part));
}
/** Keresés a MiniCRM-adatlap száma, bemásolt linkje vagy ML-sorszáma alapján. */
export function externalSearchText(w: { external?: { url?: string } | null; snapshot: { description?: string } }): string {
  if (!w.external) return '';
  return `${w.external.url ?? ''} ${/ML-\d{4}\/\d+/.exec(w.snapshot.description ?? '')?.[0] ?? ''}`;
}
export const POSTAL_CODE_RE = /^[1-9]\d{3}$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export function compareHu(a: string, b: string): number {
  return a.localeCompare(b, 'hu');
}
