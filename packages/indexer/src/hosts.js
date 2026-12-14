// ni-indexer — site hosts (PROTOCOL.md, Site hosts), with --sites-domain: each name's site is also served at its own
// host, <label>.<domain> (ni-protocol's siteHost: `maya.ltc` is `maya-ltc`), so it has an origin of its own and nobody
// else's storage. A site host serves the site's files from /, ord's /content/ and /r/ (so recursive pages work as on
// one origin), the mirror's API and ring links, and /.ni/frame, the frame host page for the chrome; /ni/<other
// name>/ there goes to that name's host. On the mirror, /ni/<name>/ redirects to the name's host. Off by default: it
// needs a domain of its own, with a wildcard certificate, apart from the explorer's and the playground's. As in our ord
// fork (packages/ord/ord/src/subcommand/server/ni/hosts.rs).

import { siteHost } from 'ni-protocol';

/**
 * The domain the site hosts are under: `example.net`, or a URL for another scheme or port (`http://localhost:8080`).
 * @returns {{ scheme: string, domain: string, port: number|null, label: (host: string) => string|null,
 *   url: (label: string, path: string) => string, nameUrl: (name: string, path: string) => Promise<string|null> }}
 */
export function parseSitesDomain(text) {
  let scheme = 'https';
  let rest = String(text);
  const at = rest.indexOf('://');
  if (at >= 0) {
    scheme = rest.slice(0, at).toLowerCase();
    rest = rest.slice(at + 3);
  }
  if (scheme !== 'http' && scheme !== 'https') throw new Error(`--sites-domain: ${scheme} is not http or https`);
  rest = rest.replace(/\/+$/, '');
  let port = null;
  const colon = rest.lastIndexOf(':');
  if (colon >= 0) {
    const digits = rest.slice(colon + 1);
    if (!/^[0-9]{1,5}$/.test(digits) || Number(digits) > 65535) throw new Error(`--sites-domain: ${digits} is not a port`);
    port = Number(digits);
    rest = rest.slice(0, colon);
  }
  const domain = rest.toLowerCase();
  if (!domain || !domain.split('.').every((label) => /^[a-z0-9-]+$/.test(label))) {
    throw new Error(`--sites-domain: ${domain} is not a domain`);
  }
  const suffix = `.${domain}`;
  const url = (label, path) => `${scheme}://${label}.${domain}${port === null ? '' : `:${port}`}${path}`;
  return {
    scheme,
    domain,
    port,
    /** The site host label of a request's host (lowercase, without its port), when it is one of ours. */
    label(host) {
      if (!host.endsWith(suffix)) return null;
      const label = host.slice(0, -suffix.length);
      return label && !label.includes('.') ? label : null;
    },
    url,
    /** A name's site URL, or null for anything but a name. */
    async nameUrl(name, path) {
      const label = await siteHost(name);
      return label && url(label, path);
    },
  };
}

/** A request's host, lowercase and without its port. */
export function requestHost(req) {
  const host = req.headers.host ?? req.headers[':authority'] ?? '';
  return String(host).split(':')[0].toLowerCase();
}
