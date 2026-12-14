// The ring homes of the neighborhoods: the place words GeoCities chose. Each is laid out as if a different person had
// made it (a case file, a book, a quilt, a setup screen, a gallery wall, a cassette insert, a manga page, a
// scoreboard, a field guide, a mission console, a notice board, a spec plate, a banner), with its own nav and its
// own place for the call-out.

export const area51 = (x) => x.page(`
html{background:#0b1024;color:#e8e2cf;font:16px/1.55 Georgia,"Iowan Old Style",serif}
body{margin:0;padding:64px 4vw 72px}
.desk{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2.3fr);gap:4vw;max-width:1160px;margin:0 auto}
.side{padding-top:64px;color:#a8afcb;font:13px/1.6 ui-monospace,Menlo,Consolas,monospace}
.side b{display:block;margin:22px 0 4px;color:#e7c66a;letter-spacing:.14em;font-weight:600}
.side q{display:block;font:italic 16px/1.5 Georgia,serif;color:#e8e2cf}.side a{color:#e7c66a}
.folder{position:relative;background:#e9dbab;color:#2a2416;padding:46px 48px 40px;box-shadow:0 18px 40px #0009}
.tabs{position:absolute;top:-31px;left:28px;display:flex;gap:6px;margin:0;padding:0;list-style:none}
.tabs a{display:block;background:#d8c68e;color:#2a2416;padding:8px 16px;font:600 12px/1 Helvetica,Arial,sans-serif;letter-spacing:.12em;text-decoration:none;border-radius:6px 6px 0 0}
.tabs a:hover{background:#e9dbab}
h1{margin:0;font:700 clamp(44px,7vw,88px)/.92 "Arial Narrow","Helvetica Neue",Arial,sans-serif;letter-spacing:-.01em;text-transform:uppercase}
.stamp{position:absolute;top:40px;right:40px;border:3px solid #a3261c;color:#a3261c;padding:7px 12px;font:700 14px/1 Helvetica,Arial,sans-serif;letter-spacing:.22em;transform:rotate(-9deg)}
.lede{font-size:20px;margin:14px 0 26px;max-width:30em}
h2{margin:30px 0 8px;font:700 12px/1.4 Helvetica,Arial,sans-serif;letter-spacing:.18em;text-transform:uppercase;border-bottom:1px solid #b9a66d;padding-bottom:5px}
code{display:block;margin:8px 0;padding:10px 12px;background:#2a2416;color:#e9dbab;font:13px/1.5 ui-monospace,Menlo,monospace}
#members{padding-left:1.4em;font-family:ui-monospace,Menlo,monospace;font-size:14px}#members a,#ringnav a{color:#7a2a12}
#ringnav a{margin-right:14px;font:600 13px Helvetica,Arial,sans-serif}
.foot{margin-top:30px;font-size:12px;color:#6d6244}
@media(max-width:760px){.desk{grid-template-columns:1fr}.side{padding-top:0;order:2}.folder{padding:40px 22px 28px}.stamp{position:static;display:inline-block;margin-bottom:16px}}
`, `
<div class="desk">
<aside class="side">
<b>CASE FILE</b>A webring on The New Internet, inscribed on Litecoin.
<b>FROM THE RECORD</b><q>${x.echo}</q>
<b>SOURCE</b>${x.src}
<b>BADGE</b>${x.kit('button-webring.svg')}
</aside>
<main class="folder">
<ul class="tabs"><li><a href="#brief">BRIEF</a></li><li><a href="#join">JOINING</a></li><li><a href="#sites">EXHIBITS</a></li></ul>
<span class="stamp">OPEN RING</span>
<h1 id="brief">${x.title}</h1>
<p class="lede">${x.line}</p>
<p>${x.about}</p>
<h2 id="join">Joining</h2>
<p>${x.app}</p>
<p>From a terminal:</p>${x.cli}
<p>${x.cliNote} ${x.keeper}</p>
<h2 id="sites">Exhibits: the sites in the ring</h2>
${x.members}${x.nav()}
<p class="foot">${x.credit}</p>
</main>
</div>
`);

export const athens = (x) => x.page(`
html{background:#d9cfb8;color:#2b2117;font:17px/1.6 "Iowan Old Style",Palatino,"Book Antiqua",Georgia,serif}
body{margin:0;padding:56px 3vw}
.book{display:grid;grid-template-columns:1fr 1.35fr;max-width:1120px;margin:0 auto;background:#f6efdc;box-shadow:0 2px 0 #c9bd9f,0 24px 50px #5a4a2a55}
.verso,.recto{padding:56px 52px 48px}
.verso{background:linear-gradient(90deg,#f6efdc 85%,#e8dfc6);border-right:1px solid #d8ccae}
.recto{position:relative;padding-right:30%;background:linear-gradient(270deg,#f6efdc 92%,#ebe2ca)}
.k{font-variant:small-caps;letter-spacing:.12em;color:#8b1e1e}
h1{margin:6px 0 0;font-size:clamp(40px,5vw,62px);font-weight:400;line-height:1}
.toc{margin:34px 0;padding:0;list-style:none}.toc li{display:flex;gap:10px;border-bottom:1px dotted #b3a582;padding:6px 0}
.toc a{color:inherit;text-decoration:none}.toc span{color:#8b1e1e;min-width:2em}
blockquote{margin:30px 0 0;font-style:italic;font-size:16px}blockquote p{margin:0 0 8px}
.cite{font-size:13px;font-style:normal}.cite a,.recto a{color:#8b1e1e}
.drop::first-letter{float:left;font-size:4.2em;line-height:.8;margin:6px 8px 0 0;color:#8b1e1e}
h2{font-weight:400;font-variant:small-caps;letter-spacing:.1em;font-size:20px;margin:30px 0 6px;color:#8b1e1e}
.side{position:absolute;right:28px;width:22%;font-size:13px;line-height:1.5;color:#5c4a30;border-left:2px solid #8b1e1e;padding-left:10px}
code{display:block;font:13px/1.5 ui-monospace,Menlo,monospace;background:#efe5cb;padding:8px 10px;margin:6px 0}
#members{padding-left:1.3em}#ringnav a{margin-right:16px}
.foot{font-size:12px;color:#7a6a4d;margin-top:34px}
@media(max-width:820px){.book{grid-template-columns:1fr}.recto{padding-right:52px}.side{position:static;width:auto;margin:14px 0}.verso,.recto{padding:40px 24px}}
`, `
<div class="book">
<section class="verso">
<p class="k">A webring of The New Internet</p>
<h1>${x.title}</h1>
<ol class="toc"><li><span>I.</span><a href="#what">What the ring is for</a></li><li><span>II.</span><a href="#join">How to join</a></li><li><span>III.</span><a href="#sites">The sites</a></li></ol>
<blockquote><p>${x.echo}</p><span class="cite">${x.src}</span></blockquote>
<p style="margin-top:34px">${x.kit('button-hand-coded.svg')} ${x.kit('button-webring.svg')}</p>
</section>
<section class="recto">
<h2 id="what">I. What the ring is for</h2>
<p class="drop">${x.line} ${x.about}</p>
<h2 id="join">II. How to join</h2>
<aside class="side">${x.keeper} A site is in a ring when both sides list each other.</aside>
<p>${x.app}</p>
<p>Or from a terminal:</p>${x.cli}
<p>${x.cliNote}</p>
<h2 id="sites">III. The sites</h2>
${x.members}${x.nav()}
<p class="foot">${x.credit}</p>
</section>
</div>
`);

export const heartland = (x) => x.page(`
html{background:#efe6d2;color:#3a2a1c;font:16px/1.55 "Trebuchet MS",Verdana,sans-serif}
body{margin:0;padding:48px 4vw 64px}
.quilt{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;max-width:1080px;margin:0 auto;padding:16px;background:#7a2e22;border-radius:4px}
.p{position:relative;padding:26px 24px;background:#fbf5e8}
.p::after{content:"";position:absolute;inset:6px;border:2px dashed #c9a87a;pointer-events:none}
.t{grid-column:span 2;grid-row:span 2;background:repeating-linear-gradient(45deg,#c44536 0 14px,#d65a48 14px 28px);color:#fff8e8;display:flex;flex-direction:column;justify-content:flex-end}
.t::after{border-color:#fff8e8aa}
h1{margin:0;font:700 clamp(40px,6vw,72px)/1 Georgia,serif}.t p{margin:8px 0 0;font-size:18px}
.g{background:linear-gradient(90deg,#fff8 50%,transparent 0) 0 0/24px 24px,linear-gradient(#cfe0ee 50%,#e4eef6 0) 0 0/24px 24px}
.wide{grid-column:span 2}.tall{grid-row:span 2}
h2{margin:0 0 8px;font:700 13px Georgia,serif;letter-spacing:.14em;text-transform:uppercase;color:#7a2e22}
.label{grid-column:3/5;background:#f3dfb0;font-size:13px}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#fff;padding:8px;margin:6px 0;border:1px solid #d9c9a8}
#members{padding-left:1.3em;margin:0}#members a,a{color:#7a2e22}#ringnav a{margin-right:12px}
.seam{grid-column:1/-1;background:#7a2e22;padding:2px 0;text-align:center}.seam img{display:inline-block}
@media(max-width:760px){.quilt{grid-template-columns:1fr}.t,.wide,.label{grid-column:auto}.t,.tall{grid-row:auto}}
`, `
<div class="quilt">
<section class="p t"><h1>${x.title}</h1><p>${x.line}</p></section>
<section class="p g"><h2>What it's for</h2>${x.about}</section>
<section class="p tall"><h2>Join</h2><p>${x.app}</p><p>Or type:</p>${x.cli}<p>${x.cliNote}</p><p>${x.keeper}</p></section>
<section class="p"><h2>Back then</h2><p>${x.echo}</p><p style="font-size:13px">${x.src}</p></section>
<div class="seam">${x.kit('divider-beads.svg')}</div>
<section class="p wide g"><h2>The sites on the quilt</h2>${x.members}${x.nav()}</section>
<section class="p label">${x.kit('button-webring.svg')}<p>${x.credit}</p></section>
</div>
`);

export const siliconvalley = (x) => x.page(`
html{background:#2b2d31;color:#c0c0c0;font:15px/1.5 ui-monospace,Menlo,Consolas,"Lucida Console",monospace}
body{margin:0;padding:48px 4vw}
.mon{max-width:1040px;margin:0 auto;padding:26px;background:#3c3f45;border-radius:18px;box-shadow:inset 0 0 0 2px #55595f,0 20px 40px #0008}
.scr{background:#0000a8;padding:0 0 4px}
.top{background:#00a8a8;color:#000;text-align:center;padding:4px;font-weight:700}
.menu{display:flex;gap:0;margin:0;padding:0;list-style:none;background:#a8a8a8}.menu a{display:block;padding:3px 18px;color:#0000a8;text-decoration:none}.menu a:hover,.menu .on{background:#0000a8;color:#fff}
.body{display:grid;grid-template-columns:1.7fr 1fr;gap:0;border:2px solid #a8a8a8;margin:10px 12px 8px}
.l{padding:14px 18px;border-right:2px solid #a8a8a8}.h{padding:14px 16px;color:#55ffff}
h1{margin:0 0 4px;color:#ffff55;font-size:26px}h2{margin:18px 0 6px;color:#fff;font-size:15px;font-weight:400}h2::before{content:"\\25BA  "}
.row{display:grid;grid-template-columns:12em 1fr}.row b{font-weight:400;color:#fff}.row span{color:#ffff55}
code{display:block;color:#fff;background:#000060;padding:6px 8px;margin:6px 0}
#members{margin:0;padding-left:2.4em;color:#fff}#members a{color:#55ffff}
.h p{margin:0 0 10px}.h small{color:#a8a8a8}
.keys{display:flex;flex-wrap:wrap;gap:4px 22px;background:#a8a8a8;color:#000;margin:0 12px;padding:3px 10px}.keys a{color:#0000a8}
#ringnav{display:inline}#ringnav a{margin-right:18px}
.below{display:flex;justify-content:space-between;align-items:center;gap:20px;margin-top:16px;color:#9a9da3;font-size:12px}
@media(max-width:760px){.body{grid-template-columns:1fr}.l{border-right:0;border-bottom:2px solid #a8a8a8}.row{grid-template-columns:1fr}.mon{padding:12px}}
`, `
<div class="mon"><div class="scr">
<div class="top">noshi Setup Utility &mdash; ${x.title}</div>
<ul class="menu"><li><a class="on" href="#main">Main</a></li><li><a href="#join">Join</a></li><li><a href="#boot">Sites</a></li><li><a href="#back">History</a></li></ul>
<div class="body">
<div class="l" id="main">
<h1>${x.title}</h1>
<div class="row"><b>Ring kind</b><span>[Neighborhood]</span></div>
<div class="row"><b>Membership</b><span>[Open]</span></div>
<div class="row"><b>Chain</b><span>[Litecoin]</span></div>
<h2>Purpose</h2><p>${x.line} ${x.about}</p>
<h2 id="boot">Boot order: the sites in the ring</h2>${x.members}
<h2 id="back">History</h2><p>${x.echo}<br><small>${x.src}</small></p>
</div>
<div class="h" id="join"><b style="color:#fff">Item Specific Help</b>
<p>To join ${x.title}:</p><p>${x.app}</p><p>Or at a prompt:</p>${x.cli}<p><small>${x.cliNote}</small></p><p>${x.keeper}</p></div>
</div>
<div class="keys"><span>&uarr;&darr; Select</span><span>Enter: Join</span>${x.nav('span')}</div>
</div></div>
<div class="below" style="max-width:1040px;margin:16px auto 0"><span>${x.credit}</span>${x.kit('divider-chrome.svg', ' style="width:180px"')}</div>
`);

export const soho = (x) => x.page(`
html{background:#f7f6f2;color:#161616;font:300 16px/1.6 "Helvetica Neue",Helvetica,Arial,sans-serif}
body{margin:0;padding:8vh 5vw}
.wall{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:28px;max-width:1240px;margin:0 auto;align-items:start}
.label{grid-column:2/5;grid-row:1/3;padding-top:12vh}
.label h1{margin:0;font-weight:200;font-size:clamp(46px,6vw,92px);letter-spacing:-.03em;line-height:.95}
.label p{margin:10px 0 0;font-size:14px}.label .m{color:#c2381f;font-weight:500}
.work{background:#fff;border:12px solid #161616;padding:26px 28px;box-shadow:6px 10px 0 #0000000d}
.a{grid-column:6/10;grid-row:1}.b{grid-column:10/13;grid-row:1/3;margin-top:22vh;border-width:6px}
.c{grid-column:5/11;grid-row:3}
.tag{font:500 11px/1.4 Helvetica,Arial,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#777;margin:0 0 10px}
.echo{grid-column:2/5;grid-row:3;font-size:22px;font-weight:200;line-height:1.35}.echo small{display:block;margin-top:10px;font-size:12px}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#f1f0eb;padding:8px 10px;margin:8px 0}
#members{padding-left:1.2em}a{color:#c2381f}#ringnav a{margin-right:16px;font-weight:500}
.foot{grid-column:5/13;font-size:12px;color:#777;display:flex;gap:18px;align-items:center}
@media(max-width:820px){.wall{grid-template-columns:1fr}.label,.a,.b,.c,.echo,.foot{grid-column:auto;grid-row:auto;margin-top:0;padding-top:0}}
`, `
<div class="wall">
<div class="label"><p class="m">Room 1</p><h1>${x.title}</h1><p>a webring, 2026<br>sites on Litecoin, by many hands</p></div>
<div class="work a"><p class="tag">What hangs here</p><p style="font-size:20px">${x.line}</p><p>${x.about}</p></div>
<div class="work b"><p class="tag">To hang your work</p><p>${x.app}</p>${x.cli}<p style="font-size:13px">${x.cliNote}</p><p>${x.keeper}</p></div>
<div class="echo">${x.echo}<small>${x.src}</small></div>
<div class="work c"><p class="tag">In the ring</p>${x.members}${x.nav()}</div>
<div class="foot">${x.kit('button-webring.svg')}<span>${x.credit}</span></div>
</div>
`);

export const sunsetstrip = (x) => x.page(`
html{background:#141018;color:#f4e9ff;font:15px/1.55 Verdana,Geneva,sans-serif}
body{margin:0;padding:56px 4vw}
.card{display:grid;grid-template-columns:64px minmax(0,1.15fr) minmax(0,1fr);max-width:1100px;margin:0 auto;background:#1f1a26;box-shadow:0 0 0 1px #3a3044,0 30px 60px #000a}
.spine{writing-mode:vertical-rl;transform:rotate(180deg);display:flex;align-items:center;justify-content:space-between;padding:20px 0;background:#ff3d7f;color:#141018;font:900 22px/1 "Arial Black",Arial,sans-serif;letter-spacing:.08em}
.spine small{font:700 11px Verdana,sans-serif;letter-spacing:.2em}
.front{padding:40px 38px;background:linear-gradient(180deg,#ffb347 0 14%,#ff7a59 14% 28%,#ff3d7f 28% 42%,#a43dff 42% 56%,#1f1a26 56%);display:flex;flex-direction:column}
.front h1{margin:auto 0 6px;font:900 clamp(40px,6vw,78px)/.9 "Arial Black",Impact,sans-serif;letter-spacing:-.02em}
.front .sub{font-size:17px;margin:0 0 18px}
.notes{font-size:13.5px;color:#d8c7ea}.notes h2,.back h2{font:700 11px Verdana,sans-serif;letter-spacing:.24em;color:#ffb347;margin:20px 0 6px}
.back{padding:40px 34px;border-left:1px dashed #4a3e58}
#members{counter-reset:t;list-style:none;padding:0;margin:0}#members li{counter-increment:t;display:flex;gap:12px;padding:6px 0;border-bottom:1px solid #2e2638}
#members li::before{content:"A" counter(t);color:#ff3d7f;font-weight:700;min-width:2.2em}
a{color:#ffb347}#ringnav a{margin-right:14px}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#0e0b12;color:#ffd9a8;padding:8px 10px;margin:6px 0}
.foot{max-width:1100px;margin:18px auto 0;display:flex;gap:16px;align-items:center;font-size:12px;color:#8f81a0}
@media(max-width:820px){.card{grid-template-columns:1fr}.spine{writing-mode:horizontal-tb;transform:none;padding:10px 20px}.back{border-left:0;border-top:1px dashed #4a3e58}}
`, `
<div class="card">
<div class="spine"><small>WEBRING</small>${x.title}<small>SIDE A</small></div>
<section class="front">
<h1>${x.title}</h1><p class="sub">${x.line}</p>
<div class="notes"><h2>LINER NOTES</h2><p>${x.about}</p><p>${x.echo} <br><span style="font-size:12px">${x.src}</span></p></div>
</section>
<section class="back">
<h2>SIDE A: THE SITES</h2>${x.members}${x.nav()}
<h2>GET ON THE TAPE</h2><p>${x.app}</p>${x.cli}<p style="font-size:12.5px">${x.cliNote}</p><p>${x.keeper}</p>
</section>
</div>
<div class="foot">${x.kit('button-webring.svg')}<span>${x.credit}</span></div>
`);

export const tokyo = (x) => x.page(`
html{background:#e9e6df;color:#111;font:15px/1.55 "Hiragino Sans","Yu Gothic","Helvetica Neue",Arial,sans-serif}
body{margin:0;padding:44px 4vw 60px}
.pg{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));grid-auto-rows:minmax(80px,auto);gap:10px;max-width:1080px;margin:0 auto;background:#fff;padding:12px;border:1px solid #bbb}
.pn{border:3px solid #111;padding:20px;position:relative;background:#fff}
.tone{background:radial-gradient(#0002 1.2px,transparent 1.4px) 0 0/7px 7px,#fff}
.ttl{grid-column:6;grid-row:1/4;writing-mode:vertical-rl;display:flex;align-items:center;justify-content:center;background:#111;color:#fff;font:900 clamp(40px,6vw,76px)/1 "Arial Black",Arial,sans-serif;letter-spacing:.1em}
.a{grid-column:3/6;grid-row:1}.b{grid-column:1/3;grid-row:1/3;clip-path:polygon(0 0,100% 0,92% 100%,0 100%)}
.c{grid-column:3/6;grid-row:2/4}.d{grid-column:1/3;grid-row:3}.e{grid-column:1/7}
.k{font:900 12px Arial,sans-serif;letter-spacing:.2em;color:#d0021b;margin:0 0 6px}
.bubble{background:#fff;border:3px solid #111;border-radius:50% / 40%;padding:24px 30px;text-align:center;font-weight:700;margin:4px 0 14px}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#f3f1ec;padding:8px;margin:6px 0;border:1px solid #111}
#members{columns:2 220px;padding-left:1.3em;margin:0}a{color:#d0021b}#ringnav a{margin-right:14px;font-weight:700}
.foot{max-width:1080px;margin:14px auto 0;display:flex;gap:14px;align-items:center;font-size:12px;color:#555}
@media(max-width:760px){.pg{grid-template-columns:1fr}.ttl,.a,.b,.c,.d,.e{grid-column:auto;grid-row:auto}.ttl{writing-mode:horizontal-tb;padding:20px}.b{clip-path:none}}
`, `
<div class="pg">
<div class="pn ttl">${x.title}</div>
<div class="pn a"><p class="k">THE RING</p><p style="font-size:19px;font-weight:700;margin:0">${x.line}</p></div>
<div class="pn b tone"><p class="k">WHAT GOES HERE</p><p>${x.about}</p></div>
<div class="pn c"><p class="k">HOW TO JOIN</p><div class="bubble">${x.keeper}</div><p>${x.app}</p>${x.cli}<p style="font-size:13px">${x.cliNote}</p></div>
<div class="pn d tone"><p class="k">EPISODE 0</p><p>${x.echo}</p><p style="font-size:12px">${x.src}</p></div>
<div class="pn e"><p class="k">CAST: THE SITES IN THE RING</p>${x.members}${x.nav()}</div>
</div>
<div class="foot">${x.kit('button-best-viewed.svg')}${x.kit('button-webring.svg')}<span>${x.credit}</span></div>
`);

export const colosseum = (x) => x.page(`
html{background:repeating-linear-gradient(90deg,#2f6b34 0 80px,#357a3b 80px 160px);color:#122;font:15px/1.55 Tahoma,Verdana,sans-serif}
body{margin:0;padding:40px 4vw 60px}
.board{max-width:1100px;margin:0 auto 26px;background:#111;color:#ffb000;border:6px solid #3a3a3a;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;padding:16px 24px;font:700 18px/1.2 ui-monospace,Menlo,monospace;letter-spacing:.12em}
.board h1{margin:0;text-align:center;color:#fff;font:900 clamp(32px,5vw,60px)/1 "Arial Black",Impact,sans-serif;letter-spacing:.04em}
.board span:last-child{text-align:right}
.field{display:grid;grid-template-columns:2fr 1fr;gap:22px;max-width:1100px;margin:0 auto}
.panel{background:#fbfaf3;padding:26px 28px;border-top:6px solid #fff}
h2{margin:0 0 10px;font:900 14px "Arial Black",Arial,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#2f6b34}
.pennant{background:#c8102e;color:#fff;clip-path:polygon(0 0,100% 50%,0 100%);padding:22px 70px 22px 18px;font:900 15px "Arial Black",Arial,sans-serif;letter-spacing:.06em;margin:-8px 0 18px -28px;width:72%}
#members{list-style:none;counter-reset:pos;padding:0;margin:0}#members li{counter-increment:pos;display:grid;grid-template-columns:3em 1fr;padding:7px 0;border-bottom:1px solid #d9d6c6}
#members li::before{content:counter(pos);font-weight:700;color:#2f6b34}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#efeee4;padding:8px;margin:6px 0}
a{color:#c8102e}#ringnav a{margin-right:14px;font-weight:700}
.foot{max-width:1100px;margin:18px auto 0;display:flex;gap:14px;align-items:center;color:#e7f2e3;font-size:12px}
@media(max-width:760px){.field,.board{grid-template-columns:1fr}.board span{text-align:center!important}.pennant{width:auto;margin-left:-28px}}
`, `
<header class="board"><span>HOME</span><h1>${x.title}</h1><span>OPEN RING</span></header>
<div class="field">
<section class="panel"><h2>The league</h2><p style="font-size:18px;margin-top:0">${x.line}</p><p>${x.about}</p>
<h2 style="margin-top:24px">Table: the sites in the ring</h2>${x.members}${x.nav()}</section>
<aside class="panel"><div class="pennant">JOIN THE LEAGUE</div><p>${x.app}</p>${x.cli}<p style="font-size:13px">${x.cliNote}</p><p>${x.keeper}</p>
<h2 style="margin-top:22px">From the stands, 1995</h2><p>${x.echo}</p><p style="font-size:12px">${x.src}</p></aside>
</div>
<div class="foot">${x.kit('button-webring.svg')}<span>${x.credit}</span></div>
`);

export const rainforest = (x) => x.page(`
html{background:#e7e2d0;color:#24301f;font:16px/1.6 Palatino,"Palatino Linotype","Book Antiqua",Georgia,serif}
body{margin:0;padding:56px 4vw}
.sheet{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:0;max-width:1120px;margin:0 auto;background:#f8f4e6;border:1px solid #cfc6a8;box-shadow:0 14px 34px #3a40284d}
.text{padding:50px 46px}.plate{position:relative;padding:40px;border-left:1px solid #d8cfb2;background:#f3eedb}
.k{font-variant:small-caps;letter-spacing:.14em;color:#5d7a3a}
h1{margin:4px 0 14px;font-size:clamp(40px,5vw,64px);font-weight:400;font-style:italic;line-height:1}
.fig{position:relative;height:280px;margin:10px 0 18px}
.leaf{position:absolute;width:150px;height:62px;border-radius:0 100%;background:linear-gradient(135deg,#4e7d3a,#2f5226)}
.leaf::after{content:"";position:absolute;left:8%;right:8%;top:50%;border-top:1px solid #c7dca6aa;transform:rotate(-18deg)}
.n{position:absolute;width:24px;height:24px;border-radius:50%;background:#f8f4e6;border:1px solid #24301f;font:13px/22px Georgia,serif;text-align:center}
.key{margin:0;padding:0;list-style:none;font-size:14.5px}.key li{display:grid;grid-template-columns:28px 1fr;gap:6px;margin-bottom:10px}
h2{font-weight:400;font-variant:small-caps;letter-spacing:.1em;font-size:19px;color:#5d7a3a;margin:26px 0 6px}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#ece6cf;padding:8px 10px;margin:6px 0}
#members{padding-left:1.3em}a{color:#3f6b2a}#ringnav a{margin-right:14px}
.foot{font-size:12px;color:#6a7258;margin-top:26px}
@media(max-width:820px){.sheet{grid-template-columns:1fr}.plate{border-left:0;border-top:1px solid #d8cfb2}.text,.plate{padding:32px 22px}}
`, `
<div class="sheet">
<section class="text">
<p class="k">A webring &middot; Plate XIII</p>
<h1>${x.title}</h1>
<p style="font-size:19px">${x.line}</p><p>${x.about}</p>
<h2>To join</h2><p>${x.app}</p>${x.cli}<p style="font-size:14px">${x.cliNote}</p><p>${x.keeper}</p>
<h2>Observed in the ring</h2>${x.members}${x.nav()}
</section>
<section class="plate">
<div class="fig" aria-hidden="true">
<span class="leaf" style="left:6%;top:30px;transform:rotate(-24deg)"></span><span class="leaf" style="left:38%;top:70px;transform:rotate(18deg) scale(1.2)"></span>
<span class="leaf" style="left:12%;top:150px;transform:rotate(-8deg) scale(.9)"></span><span class="leaf" style="left:46%;top:180px;transform:rotate(32deg)"></span>
<span class="n" style="left:2%;top:18px">1</span><span class="n" style="left:78%;top:58px">2</span><span class="n" style="left:8%;top:200px">3</span>
</div>
<ol class="key"><li><b>1.</b><span>The ring: a loop of sites that list each other, inscribed on Litecoin.</span></li>
<li><b>2.</b><span>${x.echo} <small>${x.src}</small></span></li>
<li><b>3.</b><span>${x.kit('button-webring.svg')}</span></li></ol>
<p class="foot">${x.credit}</p>
</section>
</div>
`);

export const capecanaveral = (x) => x.page(`
html{background:#1a1e22;color:#cfd8cf;font:14px/1.55 ui-monospace,Menlo,Consolas,monospace}
body{margin:0;padding:44px 3vw 56px}
.console{display:grid;grid-template-columns:1fr 1.6fr 1fr;gap:14px;max-width:1180px;margin:0 auto}
.p{background:#262c32;border:1px solid #3c454e;border-radius:6px;padding:20px 22px;box-shadow:inset 0 1px 0 #ffffff12}
.p h2{margin:0 0 14px;font-size:12px;letter-spacing:.2em;color:#8fa39a;display:flex;align-items:center;gap:8px}
.p h2::before{content:"";width:8px;height:8px;border-radius:50%;background:#3ddc84;box-shadow:0 0 8px #3ddc84}
h1{margin:0 0 6px;font:700 clamp(30px,4vw,50px)/1 "Helvetica Neue",Arial,sans-serif;color:#fff;letter-spacing:.02em}
.sub{color:#ffbf3c;margin:0 0 18px}
.t{list-style:none;margin:0;padding:0}.t li{display:grid;grid-template-columns:4.2em 1fr;gap:10px;padding:10px 0;border-top:1px solid #3c454e}
.t b{color:#ffbf3c}
.go{display:flex;gap:10px;margin:0 0 16px}.go span{flex:1;text-align:center;padding:10px 0;border-radius:4px;font-weight:700;letter-spacing:.2em}
.go .on{background:#123d24;color:#3ddc84;box-shadow:0 0 14px #3ddc8455 inset}.go .off{background:#2c2f33;color:#59606a}
code{display:block;background:#0f1215;color:#ffbf3c;padding:8px;margin:8px 0}
#members{padding-left:1.6em;margin:0}a{color:#7fd3ff}#ringnav a{margin-right:14px}
.foot{max-width:1180px;margin:16px auto 0;display:flex;gap:14px;align-items:center;font-size:12px;color:#8a949c}
@media(max-width:900px){.console{grid-template-columns:1fr}}
`, `
<div class="console">
<section class="p"><h2>FLIGHT</h2><p>${x.line}</p><p>${x.about}</p><h2 style="margin-top:20px">HERITAGE</h2><p>${x.echo}</p><p style="font-size:12px">${x.src}</p></section>
<section class="p"><h2>COUNTDOWN TO JOINING</h2><h1>${x.title}</h1><p class="sub">a webring on Litecoin</p>
<ol class="t"><li><b>T-2</b><span>${x.app}</span></li><li><b>T-1</b><span>From a terminal: ${x.cli}${x.cliNote}</span></li><li><b>T-0</b><span>${x.keeper}</span></li></ol></section>
<section class="p"><div class="go"><span class="on">GO</span><span class="off">HOLD</span></div><h2>ROSTER</h2>${x.members}${x.nav()}</section>
</div>
<div class="foot">${x.kit('button-webring.svg')}<span>${x.credit}</span></div>
`);

export const collegepark = (x) => x.page(`
html{background:#b0824f radial-gradient(#8a5f33 1px,transparent 1.5px) 0 0/9px 9px;color:#222;font:15px/1.5 "Trebuchet MS",Verdana,sans-serif}
body{margin:0;padding:44px 4vw 56px}
.board{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:26px 30px;max-width:1080px;margin:0 auto;align-items:start}
.c{position:relative;background:#fff;padding:28px 24px 22px;box-shadow:2px 4px 10px #0004}
.c::before{content:"";position:absolute;top:-8px;left:calc(50% - 8px);width:16px;height:16px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#ff8a80,#c62828)}
.n{grid-column:1/3;transform:rotate(-1.2deg);background:#fffbe6}.n h1{margin:0;font:700 clamp(36px,5vw,62px)/1 Georgia,serif}
.i{transform:rotate(1.6deg);background:#e3f2fd}.y{transform:rotate(-2deg);background:#fff59d}
.f{grid-column:2/4;transform:rotate(.8deg);padding-bottom:0}
.tabs{display:flex;margin:16px -24px 0;border-top:1px dashed #999}.tabs span{flex:1;writing-mode:vertical-rl;padding:10px 0;border-left:1px dashed #999;font-size:11px;text-align:center;height:70px}
.s{grid-column:1/2;grid-row:2/4;transform:rotate(-.6deg);background:repeating-linear-gradient(#fff 0 27px,#9cc3e6 27px 28px);padding-top:34px}
.s h2,.c h2{margin:0 0 8px;font:700 13px Verdana,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#1a4f8b}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#f2f2f2;padding:7px;margin:6px 0}
#members{padding-left:1.4em;line-height:28px;margin:0}a{color:#1a4f8b}#ringnav a{margin-right:12px}
.foot{grid-column:2/4;background:#fffffff0;padding:10px 14px;font-size:12px;display:flex;gap:12px;align-items:center}
@media(max-width:820px){.board{grid-template-columns:1fr}.n,.f,.s,.foot{grid-column:auto;grid-row:auto}.c{transform:none}}
`, `
<div class="board">
<div class="c n"><h1>${x.title}</h1><p style="font-size:18px;margin:8px 0 0">${x.line}</p></div>
<div class="c y"><h2>Back in 1996</h2><p>${x.echo}</p><p style="font-size:12px">${x.src}</p></div>
<div class="c s"><h2>Sign-up sheet: the sites</h2>${x.members}${x.nav()}</div>
<div class="c i"><h2>What to post</h2><p>${x.about}</p></div>
<div class="c f"><h2>Join the ring</h2><p>${x.app}</p>${x.cli}<p style="font-size:13px">${x.cliNote} ${x.keeper}</p>
<div class="tabs" aria-hidden="true"><span>open ring</span><span>list it</span><span>publish</span><span>keeper adds</span><span>open ring</span><span>list it</span></div></div>
<div class="foot">${x.kit('button-webring.svg')}<span>${x.credit}</span></div>
</div>
`);

export const motorcity = (x) => x.page(`
html{background:#1c1c1c repeating-linear-gradient(45deg,#232323 0 6px,#1c1c1c 6px 12px);color:#e9e9e9;font:15px/1.55 "Arial Narrow","Helvetica Neue",Arial,sans-serif}
body{margin:0;padding:48px 4vw 60px}
.bay{display:grid;grid-template-columns:minmax(0,2fr) 220px;gap:24px;max-width:1060px;margin:0 auto}
.plate{position:relative;background:linear-gradient(160deg,#d7dadd,#9ea3a8 60%,#c4c8cc);color:#1b1b1b;padding:40px 46px;border-radius:6px;box-shadow:inset 0 0 0 2px #ffffff80,0 16px 30px #000a}
.plate::before,.plate::after{content:"";position:absolute;top:14px;width:12px;height:12px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#fff,#777)}
.plate::before{left:14px}.plate::after{right:14px}
.stripe{height:14px;background:linear-gradient(90deg,#ff6a00 0 70%,#1b1b1b 70% 74%,#ff6a00 74%);margin:0 -46px 24px}
h1{margin:0;font:900 clamp(40px,6vw,76px)/.9 Impact,"Arial Black",sans-serif;text-transform:uppercase;letter-spacing:.02em}
table{width:100%;border-collapse:collapse;margin:20px 0;font:14px ui-monospace,Menlo,monospace}td{border:1px solid #6b6f73;padding:7px 10px}td:first-child{width:9em;font-weight:700;background:#ffffff40}
h2{font:700 13px Arial,sans-serif;letter-spacing:.2em;text-transform:uppercase;margin:24px 0 8px;color:#7a2d00}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#1b1b1b;color:#ffb27a;padding:8px;margin:6px 0}
.manual{align-self:start;position:sticky;top:20px;background:#2a2a2a;border-left:6px solid #ff6a00;padding:18px}
.manual b{display:block;letter-spacing:.2em;font-size:12px;color:#ff9b54;margin-bottom:8px}.manual a{display:block;color:#e9e9e9;text-decoration:none;padding:6px 0;border-bottom:1px solid #3a3a3a}
.log{background:#f2efe6;color:#222;padding:14px 18px;margin-top:6px;box-shadow:inset 0 3px 0 #b5b0a0}
#members{padding-left:1.4em;margin:0}.log a,#ringnav a{color:#7a2d00}#ringnav a{margin-right:14px;font-weight:700}
.foot{max-width:1060px;margin:18px auto 0;font-size:12px;color:#9a9a9a;display:flex;gap:14px;align-items:center}
@media(max-width:760px){.bay{grid-template-columns:1fr}.manual{position:static;order:-1}.plate{padding:34px 20px}.stripe{margin:0 -20px 20px}}
`, `
<div class="bay">
<main class="plate">
<div class="stripe"></div>
<h1>${x.title}</h1>
<table><tr><td>MODEL</td><td>${x.title} webring</td></tr><tr><td>BODY</td><td>Open ring, keeper-kept</td></tr><tr><td>CHASSIS</td><td>Litecoin, ordinal inscriptions</td></tr></table>
<p style="font-size:18px">${x.line}</p><p>${x.about}</p>
<h2 id="join">Fitting your site</h2><p>${x.app}</p>${x.cli}<p style="font-size:13px">${x.cliNote} ${x.keeper}</p>
<h2 id="log">Logbook: the sites in the ring</h2><div class="log">${x.members}${x.nav()}</div>
<h2 id="hist">Service history</h2><p>${x.echo} <small>${x.src}</small></p>
</main>
<nav class="manual"><b>SERVICE MANUAL</b><a href="#join">1. Fitting your site</a><a href="#log">2. Logbook</a><a href="#hist">3. History</a><p>${x.kit('button-webring.svg')}</p></nav>
</div>
<div class="foot">${x.kit('divider-chrome.svg', ' style="width:160px"')}<span>${x.credit}</span></div>
`);

export const westhollywood = (x) => x.page(`
html{background:#0d0d0f;color:#f3f3f3;font:16px/1.6 Avenir,"Avenir Next",Futura,"Trebuchet MS",sans-serif}
body{margin:0;padding:52px 4vw 64px}
.wrap{display:grid;grid-template-columns:44px minmax(0,1.2fr) minmax(0,1fr);gap:0 44px;max-width:1120px;margin:0 auto}
.rail{grid-row:1/4;background:linear-gradient(#e40303 0 16.6%,#ff8c00 0 33.3%,#ffed00 0 50%,#008026 0 66.6%,#004dff 0 83.3%,#750787 0)}
h1{margin:0;font:800 clamp(42px,6.5vw,86px)/.95 Futura,Avenir,"Trebuchet MS",sans-serif;letter-spacing:-.01em}
.lede{font-size:21px;margin:14px 0 22px;color:#fff}
.badge{justify-self:end;align-self:start;width:132px;height:132px;border-radius:50%;display:grid;place-items:center;text-align:center;background:#fff;color:#0d0d0f;font:800 15px/1.2 Futura,Avenir,sans-serif;transform:rotate(8deg)}
.rule{grid-column:2/4;margin:26px 0}.rule img{display:block;width:100%;height:6px}
h2{font:800 13px Futura,Avenir,sans-serif;letter-spacing:.22em;text-transform:uppercase;color:#ffed00;margin:0 0 10px}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#1d1d22;color:#fff;padding:8px 10px;margin:6px 0}
#members{padding-left:1.3em;margin:0}a{color:#7fb2ff}#ringnav a{margin-right:14px;font-weight:700}
.foot{grid-column:2/4;margin-top:30px;font-size:12px;color:#9b9ba3;display:flex;gap:14px;align-items:center}
@media(max-width:820px){.wrap{grid-template-columns:14px minmax(0,1fr);gap:0 20px}header,.badge,.rule,.foot,.wrap>section{grid-column:2}.badge{justify-self:start;margin:16px 0}h1{font-size:clamp(28px,10vw,42px)}}
`, `
<div class="wrap">
<div class="rail"></div>
<header><h1>${x.title}</h1><p class="lede">${x.line}</p><p>${x.about}</p></header>
<div class="badge">every page<br>welcome</div>
<div class="rule">${x.kit('rainbow-rule.svg')}</div>
<section><h2>The sites in the ring</h2>${x.members}${x.nav()}<h2 style="margin-top:26px">Where the name comes from</h2><p>${x.echo}</p><p style="font-size:13px">${x.src}</p></section>
<section><h2>Join</h2><p>${x.app}</p>${x.cli}<p style="font-size:14px">${x.cliNote}</p><p>${x.keeper}</p></section>
<div class="foot">${x.kit('button-webring.svg')}<span>${x.credit}</span></div>
</div>
`);
