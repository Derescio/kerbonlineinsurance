import { helpHref } from "#/features/quote/help";

/**
 * A link Kerbie may render (7.2, decision 21): a Kerb path, or the contact us mailto. Anything else
 * (another site, `//host`, `javascript:`, `data:`) is null and renders as plain text.
 */
export function safeHref(href: string): string | null {
  if (href === helpHref) return href;
  if (/^\/(?![/\\])/.test(href)) return href;
  return null;
}
