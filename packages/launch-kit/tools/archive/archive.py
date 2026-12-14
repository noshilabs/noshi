"""Back up the first websites byte for byte, with a manifest of where each file came from.

Usage: python3 -I archive.py <job> <launch-kit>/archive/sources/<job>
Jobs: cern-1992, slac-1991, kek-1992, proposal-1989. A second run resumes: files already on disk aren't fetched
again. Then build.py makes the one site, first-websites, from archive/sources."""
import hashlib, json, re, sys, time, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timezone

UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
HREF = re.compile(rb'''(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))''', re.I)
SKIP = ('mailto:', 'telnet:', 'news:', 'ftp:', 'wais:', 'file:', 'gopher:', 'prospero:', 'javascript:')

W3C = 'https://www.w3.org/History/19921103-hypertext/'
SWAP = 'https://swap.stanford.edu/was/{ts}ir_/{url}'

def get(url, headers=None, ua=UA):
    req = urllib.request.Request(url, headers={'User-Agent': ua, **(headers or {})})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.status, dict(r.headers), r.read()

def links(body):
    for m in HREF.finditer(body):
        raw = (m.group(1) or m.group(2) or m.group(3) or b'').decode('latin-1').strip()
        if raw and not raw.lower().startswith(SKIP) and not raw.startswith('#'):
            yield raw.split('#')[0]

def host_fix(u):
    p = urllib.parse.urlsplit(u)
    return urllib.parse.urlunsplit((p.scheme.lower(), p.netloc.lower().rstrip('.').replace(':80', ''), p.path, p.query, ''))

PREVIOUS = {}   # path -> entry from an earlier run's fetched.json, whose file is on disk (set in main)
GONE = {}       # path -> an earlier run's error that won't change: not in the archive (404), or only names like it
                # offered (W3C's 300, "Multiple Choices", is its server guessing at spellings, not the file)

def patient(fetch, url, tries=6):
    """Fetch, waiting out 429s (Retry-After, or a growing pause) before giving up."""
    for n in range(tries):
        try:
            return fetch(url)
        except urllib.error.HTTPError as e:
            if e.code != 429 or n == tries - 1:
                raise
            time.sleep(int(e.headers.get('Retry-After') or 0) or 20 * (n + 1))

def crawl(start, place, fetch, limit=4000, wait=3.0):
    """start: original URLs; place(url) -> archive path or None; fetch(url) -> (status, headers, body)."""
    seen, queue, files = set(), list(start), []
    while queue and len(files) < limit:
        url = host_fix(queue.pop(0))
        path = place(url)
        if not path or path in seen:
            continue
        seen.add(path)
        if path in GONE:
            files.append(GONE[path]); continue
        if path in PREVIOUS:
            entry = dict(PREVIOUS[path]); body = entry.pop('_body')
            files.append({**entry, 'body': body})
        else:
            try:
                status, headers, body = patient(fetch, url)
            except Exception as e:
                files.append({'path': path, 'url': url, 'error': str(e)[:200]}); continue
            files.append({'path': path, 'url': url, 'bytes': len(body), 'sha256': hashlib.sha256(body).hexdigest(),
                          'type': headers.get('Content-Type', ''), 'memento': headers.get('Memento-Datetime', ''), 'body': body})
            time.sleep(wait)
        if b'<' in body[:4000]:
            for l in links(body):
                queue.append(urllib.parse.urljoin(url, l))
    return files

def cern():
    info = ('http://info.cern.ch/hypertext/', 'https://info.cern.ch/hypertext/')
    def place(u):
        for p in info:
            if u.startswith(p):
                u = W3C + 'hypertext/' + u[len(p):]
        if u.startswith('http://www.w3.org/'):
            u = 'https://' + u[len('http://'):]
        if not u.startswith(W3C + 'hypertext/') or u.endswith('/'):
            return None
        return urllib.parse.unquote(u[len(W3C):])
    def fetch(u):
        for p in info:
            if u.startswith(p):
                u = W3C + 'hypertext/' + u[len(p):]
        # W3C's Cloudflare challenges a browser's name from a script, and lets a plain one through.
        return get(u.replace('http://www.w3.org/', 'https://www.w3.org/'), ua='noshi-archive/0.1')
    return crawl([W3C + 'hypertext/WWW/TheProject.html'], place, fetch)

def slac():
    ts, host = '19911206000000', 'http://slacvm.slac.stanford.edu/'
    def place(u):
        return u[len(host):] if u.startswith(host + 'FIND/') else None
    def fetch(u):
        r = get(SWAP.format(ts=ts, url=u), {'Referer': f'https://swap.stanford.edu/{ts}/{u}'})
        if b'loadWabac.js' in r[2]:
            raise RuntimeError('not archived (replay frame came back)')
        return r
    files = crawl([host + 'FIND/default.html'], place, fetch, limit=60, wait=0.5)
    return [f for f in files if 'error' in f or f['memento'][-17:-13] in ('1991', '1992')]

def kek():
    base = 'https://ibarakiken.gr.jp/www/first/'
    return crawl([base + 'kek.html'], lambda u: u[len(base):] if u.startswith(base) else None, get, limit=50, wait=0.5)

def proposal():
    base = 'https://www.w3.org/History/1989/'
    def place(u):
        u = u.replace('http://www.w3.org/', 'https://www.w3.org/')
        return u[len(base):] if u.startswith(base) and not u.endswith('/') else None
    fetch = lambda u: get(u.replace('http://www.w3.org/', 'https://www.w3.org/'), ua='noshi-archive/0.1')
    return crawl([base + 'proposal.html'], place, fetch, limit=60, wait=2.0)

if __name__ == '__main__':
    job, out = sys.argv[1], sys.argv[2]
    import os
    try:
        for e in json.load(open(os.path.join(out, 'fetched.json')))['files']:
            f = os.path.join(out, 'files', e['path'])
            if 'error' not in e and os.path.exists(f):
                PREVIOUS[e['path']] = {**e, '_body': open(f, 'rb').read()}
            elif 'Error 404' in e.get('error', '') or 'Error 300' in e.get('error', ''):
                GONE[e['path']] = e
    except FileNotFoundError:
        pass
    files = {'cern-1992': cern, 'slac-1991': slac, 'kek-1992': kek, 'proposal-1989': proposal}[job]()
    import os
    for f in files:
        if 'body' in f:
            dest = os.path.join(out, 'files', f['path'])
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            with open(dest, 'wb') as fh:
                fh.write(f.pop('body'))
    with open(os.path.join(out, 'fetched.json'), 'w') as fh:
        json.dump({'job': job, 'fetched': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'files': files}, fh, indent=1)
    ok = [f for f in files if 'error' not in f]
    print(job, len(ok), 'files,', sum(f['bytes'] for f in ok), 'bytes,', len(files) - len(ok), 'failed')
