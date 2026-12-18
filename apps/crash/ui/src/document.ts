// A standalone recursive document has to keep its /content/<id> URL.
// Its scripts can read location.pathname, fetch /r/ and load additional
// inscriptions. Serialising those scripts inline changes both URL and CSP.
import { isInscriptionId } from '@ni/lib/ids';

export const isSiteRouter = (html: string | null | undefined) =>
  !!html && /<body\b[^>]*\sdata-ni-router\b/i.test(html);

export function needsSiteTree(html: string | null | undefined): boolean {
  if (!html) return false;
  if (isSiteRouter(html)) return true;
  const sources = /<(?:img|script|iframe|source|link)\b[^>]*?\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  for (const match of html.matchAll(sources)) {
    const src = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (src && !/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(src)) return true;
  }
  return false;
}

export function isRecursivePage(id: string | undefined, html: string): boolean {
  if (!id || !isInscriptionId(id) || !html || needsSiteTree(html)) return false;
  return /<html\b[^>]*\sdata-recursive(?=[\s=>])/i.test(html) ||
    /<(?:script|link|iframe)\b[^>]*\s(?:src|href)\s*=\s*["']?\/content\/[0-9a-f]{64}i\d+(?=[\s"'?#>])/i.test(html) ||
    /\b(?:fetch|import)\s*\(\s*['"]\/(?:content|r)\//.test(html);
}

// Use only the canonical id, never a URL from the page. On desktop use the
// origin assigned by ni-core. No new external hosts enter the navigation policy.
export function documentUrl(id: string, web: boolean, native?: string | null): string | null {
  if (!isInscriptionId(id)) return null;
  const origin = web ? 'https://index.noshi.cc' :
    native?.match(/^(?:nisite:\/\/|http:\/\/nisite\.)[a-z0-9-]+(?=\/)/)?.[0];
  return origin ? origin + '/content/' + id : null;
}
