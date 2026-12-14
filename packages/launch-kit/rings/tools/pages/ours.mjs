// The ring homes of noshi's own rings: an info file with copper bars, a grimoire, a data sheet, a blueprint of
// blocks, and a museum wall.

export const demoscene = (x) => x.page(`
html{background:#000;color:#bdbdbd;font:14px/1.55 ui-monospace,Menlo,Consolas,monospace}
body{margin:0;padding:44px 4vw 56px}
.lay{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.7fr);gap:30px;max-width:1120px;margin:0 auto;align-items:start}
.nfo{border:3px double #5f5f5f;padding:18px 20px;color:#9fe0ff;background:#04070a}
.nfo h2,.gr h2{margin:0 0 10px;color:#fff;font-size:13px;letter-spacing:.3em}
.cop{position:relative;overflow:hidden;padding:44px 26px;background:#000}
.cop::before{content:"";position:absolute;inset:0;background:repeating-linear-gradient(#000 0 6px,#ff2f6b 6px 9px,#ffb000 9px 12px,#fff 12px 13px,#ffb000 13px 16px,#ff2f6b 16px 19px,#000 19px 40px);background-size:100% 160px;animation:c 6s linear infinite;opacity:.9}
@keyframes c{to{background-position:0 160px}}
.cop h1{position:relative;margin:0;text-align:center;color:#fff;font:900 clamp(40px,6.5vw,86px)/1 "Arial Black",Impact,sans-serif;letter-spacing:.06em;text-shadow:4px 4px 0 #000,-2px -2px 0 #000}
.cop p{position:relative;text-align:center;margin:10px 0 0;color:#000;background:#fff;display:inline-block;padding:2px 8px;left:50%;transform:translateX(-50%)}
.sc{overflow:hidden;white-space:nowrap;border-top:1px solid #333;border-bottom:1px solid #333;padding:6px 0;margin:0 0 20px;color:#ffb000}
.sc span{display:inline-block;padding-left:100%;animation:s 22s linear infinite}@keyframes s{to{transform:translateX(-100%)}}
.box{border:1px solid #333;padding:18px 20px;margin-bottom:18px}
code{display:block;background:#111;color:#7dff8a;padding:8px;margin:6px 0}
#members{list-style:none;padding:0;margin:0;columns:2 180px}#members li::before{content:"\\00BB ";color:#ff2f6b}
a{color:#9fe0ff}#ringnav a{margin-right:14px}
.foot{max-width:1120px;margin:18px auto 0;font-size:12px;color:#6b6b6b;display:flex;gap:12px;align-items:center}
@media(max-width:820px){.lay{grid-template-columns:minmax(0,1fr)}.nfo{order:2}}@media(prefers-reduced-motion:reduce){.cop::before,.sc span{animation:none}.sc span{padding-left:0}}
`, `
<div class="lay">
<aside class="nfo"><h2>&#9552;&#9552; NFO &#9552;&#9552;</h2><p>${x.line}</p><p>${x.about}</p><h2 style="margin-top:20px">&#9552;&#9552; HISTORY &#9552;&#9552;</h2><p>${x.echo}</p><p style="font-size:12px">${x.src}</p></aside>
<main>
<div class="cop"><h1>${x.title}</h1><p>a webring on Litecoin</p></div>
<div class="sc"><span>${x.line} &middot; release your demo, list the ring, and the keeper adds it &middot; ${x.keeper}</span></div>
<div class="box"><h2 style="color:#fff;font-size:13px;letter-spacing:.3em;margin:0 0 10px">JOIN THE PARTY</h2><p>${x.app}</p>${x.cli}<p style="font-size:12.5px">${x.cliNote}</p></div>
<div class="box gr"><h2>GREETINGS TO: THE SITES IN THE RING</h2>${x.members}${x.nav()}</div>
</main>
</div>
<div class="foot">${x.kit('button-webring.svg')}<span>${x.credit}</span></div>
`);

export const occult = (x) => x.page(`
html{background:#120d0a;color:#e6dcc4;font:17px/1.65 "Iowan Old Style",Palatino,"Book Antiqua",Georgia,serif}
body{margin:0;padding:56px 4vw 64px}
.leaf{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:46px;max-width:1080px;margin:0 auto;padding:54px 56px;background:#1b1410;border:1px solid #3d2e22;box-shadow:inset 0 0 80px #000a}
.k{font-variant:small-caps;letter-spacing:.18em;color:#b8893b;margin:0}
h1{margin:6px 0 20px;font-weight:400;font-size:clamp(46px,6vw,80px);line-height:1;color:#f2e6c9}
.drop::first-letter{float:left;font-size:3.6em;line-height:.85;margin:6px 10px 0 0;color:#8e2b22}
h2{font-weight:400;font-variant:small-caps;letter-spacing:.14em;font-size:20px;color:#b8893b;margin:30px 0 6px}
.seal{position:relative;width:min(260px,100%);aspect-ratio:1;margin:0 auto 26px}
.seal i{position:absolute;inset:0;border:1px solid #b8893b;border-radius:50%}.seal i:nth-child(2){inset:12%}.seal i:nth-child(3){inset:30%;border-color:#8e2b22}
.seal b{position:absolute;inset:21%;border:1px solid #b8893b99}.seal b+b{transform:rotate(45deg)}
.gloss{font-size:14px;line-height:1.55;color:#bfae8a;border-top:1px solid #3d2e22;padding-top:10px;margin-top:16px}
.gloss i{color:#8e2b22;font-style:normal}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#0e0a08;color:#e6c98a;padding:8px;margin:6px 0}
#members{padding-left:1.3em;margin:0}a{color:#d9a54e}#ringnav a{margin-right:14px}
.foot{max-width:1080px;margin:18px auto 0;font-size:12px;color:#857660;display:flex;gap:12px;align-items:center}
@media(max-width:820px){.leaf{grid-template-columns:1fr;padding:34px 22px}}
`, `
<div class="leaf">
<section>
<p class="k">A webring of The New Internet</p>
<h1>${x.title}</h1>
<p class="drop">${x.line} ${x.about}</p>
<h2>To enter the circle</h2><p>${x.app}</p>${x.cli}<p style="font-size:14px">${x.cliNote}</p>
<h2>Within the circle</h2>${x.members}${x.nav()}
</section>
<aside>
<div class="seal" aria-hidden="true"><i></i><i></i><i></i><b></b><b></b></div>
<p class="gloss"><i>i.</i> ${x.keeper}</p>
<p class="gloss"><i>ii.</i> ${x.echo} <small>${x.src}</small></p>
<p class="gloss"><i>iii.</i> A site is within a ring when each names the other.</p>
<p class="gloss">${x.kit('button-webring.svg')}</p>
</aside>
</div>
<div class="foot">${x.credit}</div>
`);

export const litecoin = (x) => x.page(`
html{background:#e9ecf0;color:#1c2430;font:15px/1.55 "Helvetica Neue",Helvetica,Arial,sans-serif}
body{margin:0;padding:48px 4vw 60px}
.sheet{max-width:1080px;margin:0 auto;background:#fff;box-shadow:0 1px 0 #c8ced6,0 18px 40px #1c243022}
.band{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;padding:34px 44px 26px;background:linear-gradient(180deg,#f7f8fa,#dfe3e9);border-bottom:1px solid #b9c1cc}
.band small{display:block;font:600 11px Helvetica,Arial,sans-serif;letter-spacing:.2em;color:#345d9d;margin-bottom:6px}
h1{margin:0;font:300 clamp(40px,6vw,74px)/1 "Helvetica Neue",Helvetica,Arial,sans-serif;letter-spacing:-.02em}
.chrome{display:block;width:100%;height:14px}
.cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr);gap:0}
.spec{padding:28px 30px 28px 44px;border-right:1px solid #e1e5ea;background:#fafbfc}
table{width:100%;border-collapse:collapse;font-size:13.5px}td{padding:8px 0;border-bottom:1px solid #e1e5ea;vertical-align:top}td:first-child{color:#5a6676;width:42%}
.text{padding:28px 44px 30px 34px}
h2{margin:22px 0 8px;font:600 12px Helvetica,Arial,sans-serif;letter-spacing:.18em;text-transform:uppercase;color:#345d9d}h2:first-child{margin-top:0}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#eef1f5;padding:8px 10px;margin:6px 0;border-left:3px solid #345d9d}
#members{padding-left:1.3em;margin:0}a{color:#345d9d}#ringnav a{margin-right:14px;font-weight:600}
.foot{max-width:1080px;margin:18px auto 0;font-size:12px;color:#6b7684;display:flex;gap:12px;align-items:center}
@media(max-width:820px){.cols{grid-template-columns:1fr}.spec{border-right:0;border-bottom:1px solid #e1e5ea}.band,.spec,.text{padding-left:22px;padding-right:22px}.band{flex-direction:column;align-items:flex-start}}
`, `
<div class="sheet">
<div class="band"><div><small>WEBRING &middot; DATA SHEET</small><h1>${x.title}</h1></div>${x.kit('button-on-chain.svg')}</div>
${x.kit('divider-chrome.svg', ' class="chrome"')}
<div class="cols">
<section class="spec"><h2>Specification</h2><table>
<tr><td>Ring title</td><td>${x.title}</td></tr><tr><td>Membership</td><td>Open, keeper-kept</td></tr>
<tr><td>Protocol</td><td>ni v0, the <code style="display:inline;padding:0 4px;margin:0;border:0">ring</code> op</td></tr><tr><td>Chain</td><td>Litecoin, ordinal inscriptions</td></tr>
<tr><td>Parent</td><td>The neighborhoods directory</td></tr></table>
<h2 style="margin-top:26px">Prior art</h2><p style="font-size:13.5px">${x.echo}<br><small>${x.src}</small></p>
<p>${x.kit('button-webring.svg')}</p></section>
<section class="text"><h2>Scope</h2><p style="font-size:18px">${x.line}</p><p>${x.about}</p>
<h2>Joining</h2><p>${x.app}</p>${x.cli}<p style="font-size:13px">${x.cliNote}</p><p>${x.keeper}</p>
<h2>Members</h2>${x.members}${x.nav()}</section>
</div>
</div>
<div class="foot">${x.credit}</div>
`);

export const chainworks = (x) => x.page(`
html{background:#0f3d6e linear-gradient(#ffffff12 1px,transparent 1px) 0 0/24px 24px,linear-gradient(90deg,#ffffff12 1px,transparent 1px) 0 0/24px 24px;background-color:#0f3d6e;color:#e8f1fb;font:15px/1.55 "Helvetica Neue",Arial,sans-serif}
body{margin:0;padding:48px 4vw 64px}
.chain{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:18px;max-width:1140px;margin:0 auto}
.b{position:relative;border:2px solid #cfe3f7;padding:20px 22px 18px;background:#0f3d6ecc}
.b .h{display:flex;justify-content:space-between;font:12px ui-monospace,Menlo,monospace;color:#9cc4ec;border-bottom:1px dashed #9cc4ec88;padding-bottom:6px;margin-bottom:12px}
.b0{grid-column:1/7}.b1{grid-column:4/10}.b2{grid-column:7/13}.b3{grid-column:2/9}
.b:not(.b0)::before{content:"";position:absolute;top:-20px;left:44px;height:18px;border-left:2px dashed #cfe3f7}
.b:not(.b0)::after{content:"prev";position:absolute;top:-19px;left:52px;font:11px ui-monospace,Menlo,monospace;color:#9cc4ec}
h1{margin:0 0 6px;font:700 clamp(36px,5vw,60px)/1 "Helvetica Neue",Arial,sans-serif;letter-spacing:-.01em}
h2{margin:0 0 8px;font:700 13px ui-monospace,Menlo,monospace;letter-spacing:.14em;text-transform:uppercase;color:#ffd166}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#092a4d;color:#ffd166;padding:8px;margin:6px 0}
#members{padding-left:1.4em;margin:0;font-family:ui-monospace,Menlo,monospace;font-size:14px}a{color:#ffd166}#ringnav a{margin-right:14px}
.side{grid-column:9/13;align-self:end;font-size:12px;color:#9cc4ec}
.foot{max-width:1140px;margin:20px auto 0;font-size:12px;color:#9cc4ec;display:flex;gap:12px;align-items:center}
@media(max-width:820px){.chain{grid-template-columns:1fr}.b0,.b1,.b2,.b3,.side{grid-column:auto}}
`, `
<div class="chain">
<section class="b b0"><div class="h"><span>BLOCK 0</span><span>genesis</span></div><h1>${x.title}</h1><p style="font-size:18px;margin:0">${x.line}</p></section>
<section class="b b1"><div class="h"><span>BLOCK 1</span><span>what it holds</span></div><p style="margin:0">${x.about}</p></section>
<section class="b b2"><div class="h"><span>BLOCK 2</span><span>how to join</span></div><p>${x.app}</p>${x.cli}<p style="font-size:13px">${x.cliNote}</p><p style="margin:0">${x.keeper}</p></section>
<section class="b b3"><div class="h"><span>BLOCK 3</span><span>the sites in the ring</span></div>${x.members}${x.nav()}</section>
<aside class="side"><h2>Prior art</h2><p>${x.echo}<br>${x.src}</p><p>${x.kit('button-on-chain.svg')} ${x.kit('button-webring.svg')}</p></aside>
</div>
<div class="foot">${x.credit}</div>
`);

export const museum = (x) => x.page(`
html{background:#5d6b62;color:#2a2620;font:16px/1.6 Baskerville,"Baskerville Old Face","Hoefler Text",Georgia,serif}
body{margin:0;padding:60px 4vw 64px}
.wall{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:46px 54px;max-width:1100px;margin:0 auto;align-items:start}
.placard{background:#f4efe2;padding:48px 50px;box-shadow:0 2px 0 #b7ae95,0 20px 40px #0005;border-top:10px solid #9a7b3c}
.k{font-variant:small-caps;letter-spacing:.18em;color:#7a5f2a;margin:0}
h1{margin:6px 0 18px;font-weight:400;font-size:clamp(44px,6vw,78px);line-height:1}
.labels{display:grid;gap:22px;margin-top:40px}
.lab{background:#efe9da;padding:18px 22px;font-size:14.5px;box-shadow:0 10px 20px #0004}
.lab b{display:block;font:600 11px Helvetica,Arial,sans-serif;letter-spacing:.2em;color:#7a5f2a;margin-bottom:6px}
.coll{grid-column:1/-1;background:#f4efe2;padding:30px 40px;border-left:10px solid #9a7b3c}
.coll h2{margin:0 0 12px;font-weight:400;font-variant:small-caps;letter-spacing:.14em;font-size:20px;color:#7a5f2a}
#members{list-style:none;counter-reset:acc;columns:2 280px;padding:0;margin:0}#members li{counter-increment:acc;padding:6px 0;break-inside:avoid}
#members li::before{content:"Acc. " counter(acc,decimal-leading-zero) "  ";font:12px ui-monospace,Menlo,monospace;color:#7a5f2a}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#fff9;padding:7px;margin:6px 0}
a{color:#6b3f12}#ringnav a{margin-right:14px}
.foot{max-width:1100px;margin:18px auto 0;font-size:12px;color:#dfe5df;display:flex;gap:12px;align-items:center}
@media(max-width:820px){.wall{grid-template-columns:1fr}.placard{padding:34px 24px}.labels{margin-top:0}.coll{padding:24px}}
`, `
<div class="wall">
<section class="placard"><p class="k">Gallery of The New Internet</p><h1>${x.title}</h1><p style="font-size:19px">${x.line}</p><p>${x.about}</p></section>
<div class="labels">
<div class="lab"><b>CAT. 1 &middot; ACQUISITIONS</b>${x.app} ${x.cli}<small>${x.cliNote}</small></div>
<div class="lab"><b>CAT. 2 &middot; CURATION</b>${x.keeper}</div>
<div class="lab"><b>CAT. 3 &middot; PROVENANCE</b>${x.echo} <small>${x.src}</small></div>
</div>
<section class="coll"><h2>The collection: the sites in the ring</h2>${x.members}${x.nav()}<p style="margin:16px 0 0">${x.kit('button-webring.svg')}</p></section>
</div>
<div class="foot">${x.credit}</div>
`);
