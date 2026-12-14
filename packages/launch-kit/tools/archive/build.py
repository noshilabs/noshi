"""Build the one site that holds the first websites: archive/first-websites/files, each backup in a folder of its
own (byte for byte, from archive/sources/<key>/files, where archive.py and cds.mjs put them) under one master list,
index.html, made from the template beside this script. ARCHIVE.json gives the site's credit and each backup's (Dublin
Core), with every file's original address and SHA-256. Usage: python3 -I build.py <launch-kit>/archive"""
import hashlib, html, json, os, shutil, sys

A = sys.argv[1]
HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(A, 'first-websites')
FETCHED = '2026-12-09'

# oldest first; 'when' is the list's label, 'body' its paragraph (HTML, every quote checked against the sources)
SITES = [
  dict(key='proposal-1989', when='Mar 1989', heading='Information Management: A Proposal',
    body='<p>Tim Berners-Lee&rsquo;s proposal for what became the World Wide Web, as W3C keeps it.</p>',
    title='Information Management: A Proposal', creator='Tim Berners-Lee, CERN', created='1989-03', date='1990-05',
    source='https://www.w3.org/History/1989/proposal.html (W3C\'s copy)', rights='Tim Berners-Lee / CERN',
    start='proposal.html'),
  dict(key='cern-1992', when='1990', heading='info.cern.ch, CERN, Geneva',
    body='<p>The first website, on Tim Berners-Lee&rsquo;s NeXT computer, first called nxoc01.cern.ch. CERN&rsquo;s history: &ldquo;November 1990: Initial WorldWideWeb prototype developed on the NeXT&rdquo;, and at &ldquo;Christmas 1990: Line mode and NeXTStep browsers demonstrable.&rdquo; The files went on the net in August 1991, announced on alt.hypertext from the 6th. This is the whole site as W3C kept it on 3 November 1992.</p>',
    title='info.cern.ch, the first website, as of 3 November 1992',
    creator='Tim Berners-Lee and the WWW project at CERN, with Robert Cailliau (co-author of the proposal), Nicola Pellow (the line-mode browser), Bernd Pollermann and Jean-François Groff',
    created='1990-11', date='1992-11-03',
    source='http://info.cern.ch/hypertext/WWW/TheProject.html; copy: https://www.w3.org/History/19921103-hypertext/ (W3C)',
    rights='Copyright CERN 1990-1992 (http://info.cern.ch/hypertext/Copyright.html)', start='hypertext/WWW/TheProject.html'),
  dict(key='slac-1991', when='12 Dec 1991', heading='slacvm.slac.stanford.edu, SLAC, California',
    body='<p>The first web server outside Europe, installed on Thursday 12 December 1991. It put SLAC&rsquo;s phone book and the SPIRES-HEP preprint database on the web; Tim Berners-Lee announced it the next day as &ldquo;an experimental W3 server for the SPIRES High energy Physics preprint database, thanks to Terry Hung, Paul Kunz and Louise Addis of SLAC.&rdquo;</p>',
    title='SLACVM Information Service, December 1991', creator='Paul Kunz, Terry Hung and Louise Addis, SLAC',
    created='1991-12-12', date='1991-12-06/1992-03-09',
    source='http://slacvm.slac.stanford.edu/FIND/default.html; copy: Stanford Web Archive Portal (swap.stanford.edu), each file at the date it gives',
    rights='No notice on the pages. SLAC is run by Stanford University for the US Department of Energy.', start='FIND/default.html'),
  dict(key='nikhef-1992', when='Feb 1992', heading='nic.nikhef.nl, Nikhef, Amsterdam',
    body='<p>The first website in the Netherlands, later moved to www.nikhef.nl. Nikhef&rsquo;s link to CERN made its server a standby for demonstrations, and Tim Berners-Lee used its webmaster&rsquo;s scripts to show sceptical CERN staff what the web could do. The 1992 files are not known to survive: this is Nikhef&rsquo;s picture of the page, with a transcription.</p>',
    title='World Wide Web at NIKHEF, 1992', creator='Willem van Leeuwen, webmaster, Nikhef', created='1992-02', date='1992',
    source='http://nic.nikhef.nl/user/a03/www/default/NikhefGuide.html (as CERN listed it in 1992); picture: https://www.nikhef.nl/en/about-nikhef/history/nikhef-and-the-www/',
    rights='Picture: Nikhef', start='linemode.png'),
  dict(key='kek-1992', when='30 Sep 1992', heading='kekux.kek.jp, KEK, Tsukuba',
    body='<p>The first website in Japan: one page, &ldquo;KEK Information&rdquo;, written by Yohei Morita at CERN after meeting Tim Berners-Lee, and put on KEK&rsquo;s server. It begins: &ldquo;Welcome to the KEK WWW server. This server is still in the process of being set up.&rdquo; The date is KEK&rsquo;s and JPNIC&rsquo;s; Morita&rsquo;s own 1995 post says October 1992.</p>',
    title='KEK Information, 30 September 1992', creator='Yohei Morita (森田洋平), KEK', created='1992-09-30', date='1992-09-30',
    source='ftp://kekux.kek.jp/kek/html/kek.html; copy kept since June 1999 at https://ibarakiken.gr.jp/www/first/kek.html (Tsukuba Multimedia)',
    rights='No notice on the page.', start='kek.html'),
  dict(key='cern-1993-statement', when='30 Apr 1993', heading='CERN puts the web&rsquo;s software in the public domain',
    body='<p>The two-page statement, &ldquo;to whom it may concern&rdquo;: &ldquo;CERN relinquishes all intellectual property rights to this code, both source and binary and permission is given to anyone to use, duplicate, modify and distribute it.&rdquo; It covered the line-mode browser, the basic server and their library of common code. Pages <a href="cern-1993-statement/large/9304003_01.jpg">1</a> and <a href="cern-1993-statement/large/9304003_02.jpg">2</a>, as CERN&rsquo;s smaller renditions; the 300 dpi scans are at the CERN Document Server.</p>',
    title='Statement: the WWW software in the public domain, 30 April 1993',
    creator='CERN; signed by Walter Hoogland, Director of Research, and Helmut Weber, Director of Administration',
    created='1993-04-30', date='1993-04-30',
    source='CERN Document Server, record 1164399 (CERN-IT-9304003): https://cds.cern.ch/record/1164399', rights='Scans: CERN',
    start='large/9304003_01.jpg', only='large/'),
]
DC = ('title', 'creator', 'created', 'date', 'source', 'rights')

def files_of(folder):
    for root, _, names in os.walk(folder):
        for n in sorted(names):
            yield os.path.relpath(os.path.join(root, n), folder)

shutil.rmtree(os.path.join(SITE, 'files'), ignore_errors=True)
os.makedirs(os.path.join(SITE, 'files'))
e = lambda t: html.escape(t, quote=False)
entries, blocks = [], []
for s in SITES:
    src = os.path.join(A, 'sources', s['key'])
    if not os.path.isdir(os.path.join(src, 'files')):
        print('not fetched yet:', s['key']); continue
    # an entry may carry only part of its backup (only=): the rest stays in archive/sources
    shutil.copytree(os.path.join(src, 'files'), os.path.join(SITE, 'files', s['key']),
                    ignore=lambda d, names: [n for n in names if s.get('only') and os.path.isfile(os.path.join(d, n))
                                             and not os.path.relpath(os.path.join(d, n), os.path.join(src, 'files')).startswith(s['only'])])
    try:
        known = {f['path']: f for f in json.load(open(os.path.join(src, 'fetched.json')))['files'] if 'error' not in f}
    except FileNotFoundError:
        known = {}
    sources, size = [], 0
    for rel in [r for r in files_of(os.path.join(src, 'files')) if r.startswith(s.get('only', ''))]:
        body = open(os.path.join(src, 'files', rel), 'rb').read(); size += len(body)
        f = known.get(rel, {})
        sources.append({k: v for k, v in (('path', f"{s['key']}/{rel}"), ('url', f.get('url')),
                        ('memento', f.get('memento')), ('sha256', hashlib.sha256(body).hexdigest())) if v})
    # a page the old servers had under two spellings that differ only in capitals (WWW/NeXT/, WWW/Next/) is one file
    # on a Mac's disk: the second spelling is kept as an alias of the first, to be named by the tree as well
    on_disk = {x['path'][len(s['key']) + 1:].lower(): x for x in sources}
    aliases = [{'path': f"{s['key']}/{p}", 'same_as': on_disk[p.lower()]['path']} for p in known
               if p.lower() in on_disk and f"{s['key']}/{p}" != on_disk[p.lower()]['path']
               and known[p].get('sha256') == on_disk[p.lower()]['sha256']]
    entries.append({'key': s['key'], 'metadata': {k: s[k] for k in DC}, 'start': f"{s['key']}/{s['start']}",
                    'files': len(sources), 'bytes': size, 'sources': sources, **({'aliases': aliases} if aliases else {})})
    blocks.append(f"""<div class="site"><time>{s['when']}</time><div>
<h3><a href="{s['key']}/{s['start']}">{s['heading']}</a></h3>
{s['body']}
<dl class="c"><dt>Made by</dt><dd>{e(s['creator'])}</dd><dt>First online</dt><dd>{s['created']}</dd><dt>This copy</dt><dd>{s['date']}</dd><dt>Source</dt><dd>{e(s['source'])}</dd><dt>Rights</dt><dd>{e(s['rights'])}</dd><dt>Here</dt><dd>{len(sources)} file{'' if len(sources) == 1 else 's'}, {size:,} bytes, unchanged, in <code>{s['key']}/</code></dd></dl>
</div></div>""")

page = open(os.path.join(HERE, 'index.html'), encoding='utf-8').read()
page = page.replace('<!--ENTRIES-->', '<section id="sites">\n<h2>The sites</h2>\n' + '\n'.join(blocks) + '\n</section>')
open(os.path.join(SITE, 'files', 'index.html'), 'w', encoding='utf-8').write(page)
total = sum(x['bytes'] for x in entries) + len(page.encode())
record = {
  'metadata': {'title': 'The first websites', 'creator': 'noshi (the archive); each site is the work of those named in it',
               'date': FETCHED, 'description': 'The web\'s first sites, 1989 to 1994, kept byte for byte in one site under one master list, each with its credit.',
               'publisher': 'noshi', 'type': 'site', 'language': 'en'},
  'front': 'index.html', 'fetched': FETCHED, 'files': sum(x['files'] for x in entries) + 1, 'bytes': total, 'entries': entries}
json.dump(record, open(os.path.join(SITE, 'ARCHIVE.json'), 'w'), indent=1, ensure_ascii=False)
for x in entries:
    print(f"{x['key']}: {x['files']} files, {x['bytes']:,} bytes" + (f", {len(x['aliases'])} second spellings" if x.get('aliases') else ''))
print(f"first-websites: {record['files']} files, {total:,} bytes")
