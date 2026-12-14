import { helpHref } from "#/features/quote/help";

/**
 * A link Kerbie may render (7.2, decision 21): a Kerb path, or the contact us mailto. Anything else
 * (another site, `//host`, `javascript:`, `data:`) is null and renders as plain text.
 */
export function safeHref(href: string): string | null {
  if (href === helpHref) return href;
  // Browsers drop tabs and newlines and read `\` as `/`, so "/\t/evil" would become "//evil": any
  // whitespace, control character or backslash rules a link out
  if (/[\s\p{Cc}\\]/u.test(href)) return null;
  if (/^\/(?!\/)/.test(href)) return href;
  return null;
}
