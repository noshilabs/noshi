// The neighborhoods directory: one page listing the 30 rings by kind, with the credit of the research note's section
// 4. It is inscribed first and becomes the network's directory: every ring is made as its child (noshi ring create
// --parent), which is how noshi knows which rings to feature (docs/APP.md, Featured neighborhoods). The page knows
// none of the rings' ids when it is inscribed, so its script asks ord for its own children (/r/children/<its id>)
// and links each ring it finds by title: to the ring's page where a mirror answers, else to the ring's home (the
// first site its newest list names). A ring made under it later, with another title, shows under "Opened since".

import { esc, typo } from './parts.mjs';

const CREDIT = 'noshi\'s neighborhoods are a tribute to GeoCities (1994–2009), whose themed neighborhoods (Area51, Athens, '
  + 'SiliconValley and the rest) gave millions of people their first home page, and to the webrings and ringmasters who '
  + 'linked those pages together. We are grateful, too, to Neocities and today\'s independent ringmasters, who kept the '
  + 'idea alive. noshi is not affiliated with or endorsed by Yahoo, GeoCities, Neocities, or any webring service; their '
  + 'names belong to their owners.';

const SCRIPT = `(async()=>{const id=(location.href.match(/[0-9a-f]{64}i\\d+/)||[])[0];if(!id)return
const g=async u=>{const x=await fetch(u);if(!x.ok)throw x.status;return x.json()};let k=[],p=0,c,m=0
try{do{c=await g('/r/children/'+id+'/'+p++);k=k.concat(c.ids)}while(c.more&&p<50)}catch{return}
try{await g('/ni/api/status');m=1}catch{}
const t={};document.querySelectorAll('[data-title]').forEach(e=>t[e.dataset.title]=e)
const home=async r=>{let i=[],q=0,d;do{d=await g('/r/children/'+r+'/'+q++);i=i.concat(d.ids)}while(d.more&&q<20)
for(const n of[...i.reverse(),r]){const o=await g('/content/'+n).catch(()=>0);if(o&&o.op=='ring'&&Array.isArray(o.members)){const f=o.members[0];return f&&/i\\d+$/.test(f)?'/content/'+f:null}}return null}
for(const r of k){const o=await g('/content/'+r).catch(()=>0);if(!o||o.p!='ni'||o.op!='ring'||typeof o.title!='string')continue
const h=m?'/ni/ring/'+r+'/list':await home(r).catch(()=>null);let li=t[o.title]
if(!li||li.dataset.ring){li=document.createElement('li');li.innerHTML='<b class="t"></b>';li.firstChild.textContent=o.title;document.getElementById('since').append(li);document.getElementById('more').hidden=false}
li.dataset.ring=r;if(!h)continue;const b=li.querySelector('.t'),a=document.createElement('a');a.href=h;a.className='t';a.textContent=b.textContent;b.replaceWith(a)}})()`;

export function directory(kinds, rings) {
  const kind = (k) => {
    const list = rings.filter((r) => r.kind === k.id);
    return `<section class="kind ${k.id}"><h2>${esc(k.title)} <span>${list.length}</span></h2><p class="about">${typo(k.about)}</p>
<ol>${list.map((r) => `<li data-title="${esc(r.title)}"><b class="t">${typo(r.title)}</b><span>${typo(r.line)}</span></li>`).join('\n')}</ol></section>`;
  };
  const [hoods, ...rest] = kinds;
  return `<!doctype html>
<!-- The neighborhoods: noshi's directory of webrings. Every ring listed here is inscribed as a child of this page, and the page finds them through ord's recursion (/r/children). -->
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>The neighborhoods</title><meta name="description" content="noshi's thirty launch webrings, by kind: GeoCities' neighborhoods, plain words, era rings and our own."><link rel="icon" href="data:,">
<style>[hidden]{display:none!important}
html{background:#f3efe4;color:#1e2233;font:15px/1.5 "Helvetica Neue",Helvetica,Arial,sans-serif}
body{margin:0;padding:52px 4vw 64px}
.top{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:40px;max-width:1160px;margin:0 auto 34px;align-items:end;border-bottom:3px double #1e2233;padding-bottom:22px}
h1{margin:0;font:400 clamp(44px,6.4vw,88px)/.95 Georgia,"Iowan Old Style",serif;letter-spacing:-.02em}
h1 small{display:block;font:600 12px Helvetica,Arial,sans-serif;letter-spacing:.24em;text-transform:uppercase;color:#a33b2b;margin-bottom:10px}
.intro{margin:0;font-size:15.5px;color:#3b4157}
.map{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:28px 40px;max-width:1160px;margin:0 auto}
.kind h2{margin:0;display:flex;justify-content:space-between;align-items:baseline;font:400 26px Georgia,serif;border-bottom:1px solid #1e2233;padding-bottom:6px}
.kind h2 span{font:600 12px Helvetica,Arial,sans-serif;letter-spacing:.14em;color:#a33b2b}
.about{margin:8px 0 12px;color:#5a6075;font-size:13.5px}
.kind ol{list-style:none;margin:0;padding:0}
.kind li{display:grid;grid-template-columns:10.5em 1fr;gap:12px;padding:8px 0;border-bottom:1px dotted #b7b09a}
.neighborhood ol{columns:2 330px;column-gap:34px}.neighborhood li{break-inside:avoid}
.t{font-weight:700;color:#1e2233}a.t{color:#1d4fa0}.kind li span{color:#3b4157;font-size:14px}
.side{display:grid;gap:28px;align-content:start}
.hoods{grid-row:span 3}
#more{grid-column:1/-1}
.credit{grid-column:1/-1;margin-top:10px;padding:18px 22px;border:1px solid #1e2233;background:#fbf9f2;font-size:13px;color:#3b4157}
.credit b{display:block;font:600 11px Helvetica,Arial,sans-serif;letter-spacing:.2em;text-transform:uppercase;color:#a33b2b;margin-bottom:6px}
@media(max-width:860px){.top,.map{grid-template-columns:1fr}.kind li{grid-template-columns:1fr;gap:2px}.hoods{grid-row:auto}}
</style></head>
<body>
<header class="top"><h1><small>The New Internet &middot; webrings</small>The neighborhoods</h1>
<p class="intro">Thirty webrings, opened together when noshi launched on Litecoin. Each ring is an inscription made as a child of this page, which only this page&rsquo;s holder can make: that is how noshi knows which rings to feature. Open a ring to see its sites; its home, the first site in it, says how to join.</p></header>
<div class="map">
<div class="hoods">${kind(hoods)}</div>
<div class="side">${rest.map(kind).join('\n')}</div>
<section class="kind" id="more" hidden><h2>Opened since</h2><ol id="since"></ol></section>
<p class="credit"><b>A tribute</b>${typo(CREDIT)}</p>
</div>
<script>${SCRIPT}</script>
</body></html>
`;
}
