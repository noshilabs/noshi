// What every ring home has, whatever it looks like: the join steps, the ring's links, the member list the ring's
// keeper fills, the echo with its sources, the credit, and the launch kit's pictures by inscription reference. Each
// page (pages/*.mjs) lays these out in its own way.
//
// Two tokens stand for ids that exist only once things are inscribed: {{ring}} (the ring's inscription id) and
// {{kit:<file>}} (a launch-kit piece's id, read through ord's recursion as /content/<id>). fill.mjs replaces them.

export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// shown text gets curly quotes and apostrophes; titles in <title> and the ring op stay as written
export const typo = (s) => esc(s).replace(/&quot;([^&]*?)&quot;/g, '“$1”').replace(/'/g, '’');

/** The launch kit's pieces the homes use, with their sizes (README of the kit). */
const SIZES = {
  'button-webring.svg': [88, 31], 'button-best-viewed.svg': [88, 31], 'button-on-chain.svg': [88, 31],
  'button-hand-coded.svg': [88, 31], 'divider-beads.svg': [400, 16], 'divider-chrome.svg': [400, 14],
  'rainbow-rule.svg': [400, 6], 'under-construction.svg': [160, 104], 'new.svg': [100, 100],
};
const ALT = {
  'button-webring.svg': 'Webring member', 'button-best-viewed.svg': 'Best viewed in noshi', 'button-on-chain.svg': 'On-chain on Litecoin',
  'button-hand-coded.svg': 'Hand coded', 'under-construction.svg': 'Under construction', 'new.svg': 'New!',
};

// The ring's sites, as its keeper lists them: from a mirror's API (both sides list each other there), else from
// ord's own recursion, which every gateway serves (the ring's newest `ring` child, or the ring itself). Where neither
// answers, the note in the list stays and nothing is shown as an error (PROTOCOL.md, On a gateway without the index).
const SCRIPT = `(async()=>{const l=document.getElementById('members'),r=l.dataset.ring;if(!/^[0-9a-f]{64}i\\d+$/.test(r))return
const g=async u=>{const x=await fetch(u);if(!x.ok)throw x.status;return x.json()};let s,m=0
try{s=(await g('/ni/api/ring/'+r)).members.map(e=>[e.title||e.name||e.site,'/ni/'+(e.name||e.site)+'/',e.site]);m=1}catch{try{
let i=[],p=0,c,k;do{c=await g('/r/children/'+r+'/'+p++);i=i.concat(c.ids)}while(c.more&&p<20)
for(const d of[...i.reverse(),r]){const o=await g('/content/'+d).catch(()=>0);if(o&&o.p=='ni'&&o.op=='ring'&&Array.isArray(o.members)){k=o.members;break}}
s=k.map(e=>/i\\d+$/.test(e)?['site '+e.slice(0,8),'/content/'+e,e]:[e,0,e])}catch{return}}
l.textContent='';for(const[t,h,id]of s){const li=document.createElement('li'),a=document.createElement(h?'a':'span');if(h)a.href=h
a.textContent=t;li.append(a);if(location.href.includes(id))li.append(' (this page)');l.append(li)}
if(!s.length)l.innerHTML='<li>No sites yet: yours can be the first.</li>';if(m)document.getElementById('ringnav').hidden=false})()`;

/** The pieces of one ring's home. */
export function parts(r) {
  const kit = (file, extra = '') => {
    const [w, h] = SIZES[file];
    return `<img src="/content/{{kit:${file}}}" width="${w}" height="${h}" alt="${ALT[file] ?? ''}"${extra}>`;
  };
  return {
    r,
    title: typo(r.title),
    line: typo(r.line),
    about: typo(r.about),
    echo: typo(r.echo),
    src: r.src.map(([label, url]) => `<a href="${esc(url)}">${esc(label)}</a>`).join(' · '),
    kit,
    /** The list the ring's keeper fills: the note stays until the chain answers. */
    members: `<ol id="members" data-ring="{{ring}}"><li>The keeper’s list of sites shows here, read from the chain.</li></ol>`,
    /** The ring's links, shown only where a mirror answers (a plain gateway has no /ni/ring/). */
    nav: (tag = 'p', cls = '') => `<${tag} id="ringnav"${cls ? ` class="${cls}"` : ''} hidden><a href="/ni/ring/{{ring}}/random">Random site</a> <a href="/ni/ring/{{ring}}/list">Every site</a></${tag}>`,
    app: 'In noshi, open the ring’s page and choose <b>Join…</b>: it opens Publish with the ring ticked.',
    cli: '<code>noshi ring join {{ring}} --site mysite</code>',
    cliNote: '<i>mysite</i> is your site’s folder or name. Only a small version is inscribed, your files as they are, and your other rings stay.',
    keeper: r.open
      ? 'The ring is open: its keeper adds every site that lists it.'
      : 'The ring is closed: its keeper picks the sites. Listing it asks the keeper to look.',
    credit: 'A tribute to GeoCities and today’s ringmasters. noshi is not affiliated with or endorsed by Yahoo, GeoCities, Neocities or any webring service.',
    /** The whole page around a design's own CSS and body. */
    page: (css, body) => `<!doctype html>
<!-- ${esc(r.title)}: the home page of noshi's ${esc(r.title)} webring, a site that lists the ring and that the ring lists first. Its ring id and the launch kit's pictures are filled in as it is inscribed. -->
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(r.title)} webring</title><meta name="description" content="${esc(r.line)}"><meta name="keywords" content="${esc(r.keywords)}"><link rel="icon" href="data:,">
<style>[hidden]{display:none!important}code{overflow-wrap:anywhere}kbd{font:.92em ui-monospace,Menlo,monospace;white-space:nowrap}img{max-width:100%;height:auto}
${css.trim()}</style></head>
<body>
${body.trim()}
<script>${SCRIPT}</script>
</body></html>
`,
  };
}
