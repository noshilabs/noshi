// The ring homes of the plain words: GeoCities' themes and suburbs under ordinary names (an arcade cabinet, a
// cinema, a fanzine, a trail map, a recipe card, a pet board, a street of houses, a shop window).

export const arcade = (x) => x.page(`
html{background:#07060d;color:#e8e8ff;font:15px/1.55 Verdana,Geneva,sans-serif}
body{margin:0;padding:44px 4vw 60px}
.hall{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:28px;max-width:1100px;margin:0 auto;align-items:start}
.cab{background:linear-gradient(#2a1b5c,#140d33);border-radius:22px 22px 8px 8px;padding:18px 22px 26px;box-shadow:0 0 0 3px #41308a,0 24px 50px #000}
.marq{background:linear-gradient(90deg,#ff2bd6,#ffd319,#2bf3ff);color:#07060d;text-align:center;font:900 clamp(26px,4vw,44px)/1.1 "Arial Black",Impact,sans-serif;letter-spacing:.12em;padding:12px;border-radius:10px 10px 0 0}
.scr{background:#000;border:10px solid #111;border-radius:6px;padding:26px 28px;margin-top:14px;font-family:ui-monospace,Menlo,monospace;box-shadow:inset 0 0 40px #2bf3ff22}
.scr h1{margin:0 0 8px;color:#ffd319;font:700 clamp(22px,3vw,30px) ui-monospace,Menlo,monospace;text-transform:uppercase}
.blink{color:#ff2bd6;animation:b 1.2s steps(2) infinite}@keyframes b{50%{opacity:0}}
.btns{display:flex;gap:14px;justify-content:center;margin-top:18px}.btns i{width:34px;height:34px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff8,#ff2bd6 45%,#8a0f73)}.btns i+i{background:radial-gradient(circle at 35% 30%,#fff8,#2bf3ff 45%,#0d6b80)}
.hs{background:#000;border:2px solid #2bf3ff;padding:22px;font-family:ui-monospace,Menlo,monospace}
.hs h2{margin:0 0 12px;color:#2bf3ff;font-size:16px;letter-spacing:.24em;text-align:center}
#members{counter-reset:r;list-style:none;padding:0;margin:0}#members li{counter-increment:r;display:grid;grid-template-columns:3.4em 1fr;padding:5px 0;color:#ffd319}
#members li::before{content:counter(r) ".";color:#ff2bd6}
code{display:block;background:#15132a;color:#2bf3ff;padding:8px;margin:6px 0;font:12.5px/1.5 ui-monospace,Menlo,monospace}
a{color:#2bf3ff}#ringnav{text-align:center;margin-top:14px}#ringnav a{margin:0 8px}
.ins{margin-top:20px;font-size:13.5px;color:#c9c6ef}
.foot{max-width:1100px;margin:18px auto 0;font-size:12px;color:#8c88b8;display:flex;gap:12px;align-items:center}
@media(max-width:820px){.hall{grid-template-columns:1fr}}@media(prefers-reduced-motion:reduce){.blink{animation:none}}
`, `
<div class="hall">
<div class="cab">
<div class="marq">${x.title}</div>
<div class="scr"><h1>${x.line}</h1><p>${x.about}</p><p class="blink">PRESS START TO JOIN</p>
<p>${x.app}</p>${x.cli}<p style="font-size:12.5px">${x.cliNote} ${x.keeper}</p></div>
<div class="btns" aria-hidden="true"><i></i><i></i></div>
</div>
<aside><div class="hs"><h2>HIGH SCORES</h2>${x.members}${x.nav()}</div>
<p class="ins">${x.echo}<br><span style="font-size:12px">${x.src}</span></p></aside>
</div>
<div class="foot">${x.kit('button-best-viewed.svg')}${x.kit('button-webring.svg')}<span>${x.credit}</span></div>
`);

export const cinema = (x) => x.page(`
html{background:#2b0a0f radial-gradient(ellipse at top,#5a1420,#2b0a0f 70%);color:#f6e7c8;font:16px/1.55 Georgia,"Times New Roman",serif}
body{margin:0;padding:40px 4vw 60px}
.marquee{max-width:980px;margin:0 auto 34px;background:#140507;border:3px solid #c9a24a;padding:22px;text-align:center;position:relative;
background-image:radial-gradient(circle,#ffe9a3 3px,transparent 4px);background-size:22px 22px;background-position:0 0}
.marquee div{background:#140507;margin:10px;padding:18px 10px}
.marquee small{display:block;font:700 12px Arial,sans-serif;letter-spacing:.4em;color:#c9a24a}
h1{margin:6px 0 0;font:700 clamp(40px,7vw,90px)/1 "Arial Narrow","Helvetica Neue",Arial,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#fff3d0}
.house{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:34px;max-width:980px;margin:0 auto}
.prog h2{font:italic 400 22px Georgia,serif;color:#c9a24a;margin:22px 0 6px}
.ticket{position:relative;background:#f2dfa7;color:#3a1a0d;padding:26px 26px 22px;border-radius:6px;transform:rotate(1.5deg);
-webkit-mask:radial-gradient(circle at 0 50%,#0000 12px,#000 13px) left/51% 100% no-repeat,radial-gradient(circle at 100% 50%,#0000 12px,#000 13px) right/51% 100% no-repeat;
mask:radial-gradient(circle at 0 50%,#0000 12px,#000 13px) left/51% 100% no-repeat,radial-gradient(circle at 100% 50%,#0000 12px,#000 13px) right/51% 100% no-repeat}
.ticket b{display:block;font:700 13px Arial,sans-serif;letter-spacing:.3em;border-bottom:2px dashed #3a1a0d55;padding-bottom:8px;margin-bottom:10px}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#fff6d8;padding:8px;margin:6px 0}
#members{list-style:none;padding:0;margin:0}#members li{padding:8px 0;border-bottom:1px solid #6a2a30}#members li::before{content:"\\25B8  ";color:#c9a24a}
a{color:#ffd77a}.ticket a{color:#7a2a12}#ringnav a{margin-right:14px}
.foot{max-width:980px;margin:22px auto 0;font-size:12px;color:#c9a99a;display:flex;gap:12px;align-items:center}
@media(max-width:760px){.house{grid-template-columns:1fr}.ticket{transform:none}}
`, `
<div class="marquee"><div><small>NOW SHOWING ON THE NEW INTERNET</small><h1>${x.title}</h1></div></div>
<div class="house">
<section class="prog"><p style="font-size:20px;margin-top:0">${x.line}</p><p>${x.about}</p>
<h2>Now playing: the sites in the ring</h2>${x.members}${x.nav()}
<h2>Before the feature</h2><p>${x.echo}</p><p style="font-size:13px">${x.src}</p></section>
<aside><div class="ticket"><b>ADMIT ONE &middot; JOIN</b><p>${x.app}</p>${x.cli}<p style="font-size:13px">${x.cliNote}</p><p>${x.keeper}</p></div>
<p style="text-align:center;margin-top:26px">${x.kit('button-webring.svg')}</p></aside>
</div>
<div class="foot">${x.credit}</div>
`);

export const fanClub = (x) => x.page(`
html{background:#f1efe8;color:#111;font:15px/1.5 Verdana,Geneva,sans-serif}
body{margin:0;padding:44px 4vw 60px}
.zine{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:22px;max-width:1080px;margin:0 auto;align-items:start}
.s{position:relative;background:#fff;padding:22px 20px;box-shadow:1px 2px 0 #0003;font-family:"Comic Sans MS","Chalkboard SE","Marker Felt",cursive}
.s::before{content:"";position:absolute;top:-10px;left:30%;width:70px;height:20px;background:#f7e98e99;transform:rotate(-4deg)}
.cut{grid-column:1/3;transform:rotate(-1.5deg);background:#111;color:#fff}
.cut h1{margin:0;font:900 clamp(44px,7vw,96px)/.9 Impact,"Arial Black",sans-serif;text-transform:uppercase;letter-spacing:-.01em}
.cut h1 span{background:#ff3ea5;color:#111;padding:0 8px}
.star{grid-column:3;align-self:center;justify-self:center;width:180px;height:180px;display:grid;place-items:center;text-align:center;background:#ffe500;font:900 20px/1.1 Impact,"Arial Black",sans-serif;transform:rotate(10deg);
clip-path:polygon(50% 0,61% 22%,85% 12%,78% 37%,100% 50%,78% 63%,85% 88%,61% 78%,50% 100%,39% 78%,15% 88%,22% 63%,0 50%,22% 37%,15% 12%,39% 22%)}
.r1{transform:rotate(1.4deg)}.r2{transform:rotate(-1deg);grid-column:2/4}.r3{transform:rotate(.6deg)}
h2{margin:0 0 8px;font:900 15px Impact,"Arial Black",sans-serif;letter-spacing:.06em;text-transform:uppercase;background:#ff3ea5;display:inline-block;padding:2px 8px}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#f3f3f3;padding:8px;margin:6px 0}
#members{padding-left:1.4em;margin:0}a{color:#c2006b}#ringnav a{margin-right:12px;font-weight:700}
.rule{grid-column:1/-1}.rule img{display:block;width:100%;height:6px}
.foot{max-width:1080px;margin:18px auto 0;font-size:12px;color:#555;display:flex;gap:12px;align-items:center}
@media(max-width:820px){.zine{grid-template-columns:1fr}.cut,.star,.r2{grid-column:auto}.s{transform:none}}
`, `
<div class="zine">
<div class="s cut"><h1><span>${x.title}</span></h1><p style="font-size:18px">${x.line}</p></div>
<div class="star">JOIN THE<br>CLUB!</div>
<div class="s r1"><h2>Who it's for</h2><p>${x.about}</p></div>
<div class="s r2"><h2>Members' pages</h2>${x.members}${x.nav()}</div>
<div class="rule">${x.kit('rainbow-rule.svg')}</div>
<div class="s r3"><h2>How to join</h2><p>${x.app}</p>${x.cli}<p style="font-size:13px">${x.cliNote}</p><p>${x.keeper}</p></div>
<div class="s r1"><h2>Fan clubs, then</h2><p>${x.echo}</p><p style="font-size:12px">${x.src}</p></div>
<div class="s r3" style="text-align:center">${x.kit('button-webring.svg')}<p style="font-size:12px">${x.credit}</p></div>
</div>
`);

export const greatOutdoors = (x) => x.page(`
html{background:#dfe6cf;color:#2a3320;font:15px/1.55 Verdana,Tahoma,sans-serif}
body{margin:0;padding:40px 4vw 56px}
.map{position:relative;max-width:1140px;margin:0 auto;min-height:620px;padding:40px;border:2px solid #6b7a4c;
background:repeating-radial-gradient(circle at 22% 30%,transparent 0 22px,#9aab7366 22px 23px),repeating-radial-gradient(circle at 78% 72%,transparent 0 18px,#8a9a6a55 18px 19px),#e9eedb}
.ttl{max-width:520px}.ttl h1{margin:0;font:700 clamp(38px,5.5vw,70px)/1 Georgia,serif;color:#3e4a2c}.ttl p{font-size:18px}
.legend{position:absolute;right:40px;bottom:40px;width:min(440px,44%);background:#fbfaf2;border:2px solid #3e4a2c;padding:20px 22px;box-shadow:6px 6px 0 #3e4a2c33}
.legend h2{margin:0 0 8px;font:700 12px Verdana,sans-serif;letter-spacing:.2em;text-transform:uppercase;color:#a0522d}
.trail{list-style:none;margin:20px 0 0;padding:0 0 0 22px;border-left:3px dotted #a0522d;max-width:46%}
.trail li{position:relative;margin:0 0 16px}.trail li::before{content:"";position:absolute;left:-31px;top:5px;width:12px;height:12px;background:#a0522d;border:2px solid #fbfaf2;transform:rotate(45deg)}
.trail b{display:block;font-size:12px;letter-spacing:.16em;color:#a0522d}
code{display:block;font:12px/1.5 ui-monospace,Menlo,monospace;background:#eef1e2;padding:7px;margin:6px 0}
#members{padding-left:1.3em;margin:0}a{color:#7a3d1d}#ringnav a{margin-right:12px;font-weight:700}
.foot{max-width:1140px;margin:16px auto 0;font-size:12px;color:#5b6644;display:flex;gap:12px;align-items:center}
@media(max-width:820px){.map{padding:24px}.legend{position:static;width:auto;margin-top:20px}.trail{max-width:none}}
`, `
<div class="map">
<div class="ttl"><h1>${x.title}</h1><p>${x.line}</p></div>
<ol class="trail">
<li><b>TRAILHEAD</b>${x.about}</li>
<li><b>SIGN IN AT THE BOX</b>${x.app} ${x.cli}${x.cliNote}</li>
<li><b>RANGER STATION</b>${x.keeper}</li>
<li><b>OLD TRAIL</b>${x.echo} <small>${x.src}</small></li>
</ol>
<div class="legend"><h2>Trail log: the sites in the ring</h2>${x.members}${x.nav()}<p style="margin:14px 0 0">${x.kit('button-webring.svg')}</p></div>
</div>
<div class="foot">${x.credit}</div>
`);

export const kitchen = (x) => x.page(`
html{background:#fff repeating-linear-gradient(90deg,#d8433f33 0 22px,transparent 22px 44px),repeating-linear-gradient(#d8433f33 0 22px,transparent 22px 44px);color:#2b2118;font:16px/1.55 Georgia,serif}
body{margin:0;padding:56px 4vw 64px}
.table{position:relative;display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:30px;max-width:1040px;margin:0 auto;align-items:start}
.card{background:#fffdf5 repeating-linear-gradient(transparent 0 27px,#9fc3e6 27px 28px);padding:52px 40px 30px;box-shadow:0 10px 24px #3a1a0a33;position:relative}
.card::before{content:"";position:absolute;left:0;right:0;top:40px;border-top:2px solid #d8433f}
.main{transform:rotate(-.8deg)}.side{transform:rotate(1.4deg);margin-top:70px}
h1{margin:-14px 0 14px;font:700 clamp(34px,5vw,58px)/1 Georgia,serif;color:#8a1f1a}
.from{font:italic 17px "Bradley Hand","Segoe Print","Comic Sans MS",cursive;color:#8a1f1a;margin:-18px 0 10px}
dl{display:grid;grid-template-columns:7.5em 1fr;gap:4px 12px;margin:0 0 16px}dt{font-weight:700}dd{margin:0}
h2{font:700 13px Georgia,serif;letter-spacing:.16em;text-transform:uppercase;color:#8a1f1a;margin:16px 0 4px}
ol.method{padding-left:1.4em;margin:0}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#fff;padding:7px;margin:6px 0;border:1px dashed #c9b9a0}
#members{padding-left:1.3em;margin:0;line-height:28px}a{color:#8a1f1a}#ringnav a{margin-right:12px}
.foot{max-width:1040px;margin:24px auto 0;background:#fffdf5e6;padding:10px 14px;font-size:12px;display:flex;gap:12px;align-items:center}
@media(max-width:760px){.table{grid-template-columns:1fr}.card{transform:none!important;margin-top:0!important;padding:48px 22px 24px}}
`, `
<div class="table">
<div class="card main">
<h1>${x.title}</h1>
<dl><dt>Serves</dt><dd>${x.line}</dd><dt>Makes</dt><dd>${x.about}</dd></dl>
<h2>Method: joining</h2>
<ol class="method"><li>${x.app}</li><li>Or from a terminal: ${x.cli}<small>${x.cliNote}</small></li><li>${x.keeper}</li></ol>
<h2>Handed down</h2><p style="margin:0">${x.echo} <small>${x.src}</small></p>
</div>
<div class="card side">
<p class="from">From the kitchens of&hellip;</p>
${x.members}${x.nav()}
<p style="margin:18px 0 0">${x.kit('divider-beads.svg', ' style="width:100%"')}</p>
<p>${x.kit('button-webring.svg')}</p>
</div>
</div>
<div class="foot">${x.credit}</div>
`);

export const menagerie = (x) => x.page(`
html{background:#fff4d6;color:#2c2a26;font:16px/1.55 "Verdana",Geneva,sans-serif}
body{margin:0;padding:0 4vw 60px}
.rod{max-width:1080px;margin:0 auto;border-top:8px solid #2c6e6a;display:flex;justify-content:flex-end;gap:16px;padding-right:20px}
.rod a{position:relative;display:grid;place-items:center;width:86px;height:86px;margin-top:34px;border-radius:50%;background:#2c6e6a;color:#fff4d6;text-decoration:none;font:700 12px/1.2 Verdana,sans-serif;text-align:center;box-shadow:inset 0 0 0 5px #fff4d655}
.rod a::before{content:"";position:absolute;top:-34px;left:50%;height:34px;border-left:2px solid #2c6e6a}
.rod a:nth-child(2){background:#e07a2f}.rod a:nth-child(3){background:#9a4fa0}
.yard{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1fr);gap:22px;max-width:1080px;margin:30px auto 0}
.big{grid-column:1/3}
h1{margin:0;font:700 clamp(42px,6vw,80px)/1 Georgia,serif;color:#2c6e6a}
.k{background:#fff;border-radius:16px;padding:24px 24px;border:2px solid #2c6e6a22}
.k h2{margin:0 0 8px;font:700 13px Verdana,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#e07a2f}
.pens{grid-column:2/4}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#fbf7ea;padding:8px;margin:6px 0}
#members{columns:2 200px;padding-left:1.3em;margin:0}a{color:#2c6e6a}#ringnav a{margin-right:12px;font-weight:700}
.beads{grid-column:1/-1;text-align:center}.beads img{width:min(520px,100%)}
.foot{max-width:1080px;margin:18px auto 0;font-size:12px;color:#77705f;display:flex;gap:12px;align-items:center}
@media(max-width:820px){.yard{grid-template-columns:1fr}.big,.pens{grid-column:auto}.rod{justify-content:center;padding-right:0}}
`, `
<nav class="rod"><a href="#who">who<br>lives here</a><a href="#join">how to<br>join</a><a href="#pens">the<br>sites</a></nav>
<div class="yard">
<header class="big" id="who"><h1>${x.title}</h1><p style="font-size:20px">${x.line}</p><p>${x.about}</p></header>
<section class="k"><h2>The name</h2><p>${x.echo}</p><p style="font-size:12px">${x.src}</p></section>
<div class="beads">${x.kit('divider-beads.svg')}</div>
<section class="k" id="join"><h2>Join</h2><p>${x.app}</p>${x.cli}<p style="font-size:13px">${x.cliNote}</p><p>${x.keeper}</p></section>
<section class="k pens" id="pens"><h2>In the ring</h2>${x.members}${x.nav()}<p style="margin:16px 0 0">${x.kit('button-webring.svg')}</p></section>
</div>
<div class="foot">${x.credit}</div>
`);

export const mainStreet = (x) => x.page(`
html{background:#cfe8ff;color:#1f1f1f;font:16px/1.5 "Times New Roman",Times,serif}
body{margin:0;padding:40px 4vw 56px}
.street{display:flex;align-items:flex-end;gap:8px;max-width:1080px;margin:0 auto;padding:0 10px;border-bottom:14px solid #6b6b6b}
.h{flex:1;position:relative;display:block;text-decoration:none;color:#fff;padding:60px 10px 12px;text-align:center;font:700 14px Verdana,sans-serif;background:#a33b2b}
.h::before{content:"";position:absolute;left:0;right:0;bottom:100%;height:44px;background:inherit;clip-path:polygon(50% 0,100% 100%,0 100%);filter:brightness(.8)}
.h:nth-child(2){background:#3d6e9e;padding-top:96px}.h:nth-child(3){background:#c18b2c;padding-top:74px}.h:nth-child(4){background:#5d8a4a;padding-top:110px}
.h:hover{filter:brightness(1.1)}
.sign{flex:1.6;align-self:stretch;display:grid;place-items:center;background:#fffbe8;border:4px double #a33b2b;margin-bottom:10px;padding:10px}
.sign h1{margin:0;font:700 clamp(30px,4.6vw,56px)/1 Georgia,serif;color:#a33b2b;text-align:center}
.lot{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.6fr);gap:0;max-width:1080px;margin:0 auto;background:#fff;border:2px solid #6b6b6b;border-top:0}
.lot section{padding:24px 26px}.lot section+section{border-left:2px solid #6b6b6b}
h2{margin:0 0 6px;font:700 20px Georgia,serif;color:#3d6e9e}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#f4f4f4;padding:7px;margin:6px 0}
#members{padding-left:1.3em}a{color:#0000ee}a:visited{color:#551a8b}#ringnav a{margin-right:12px}
.beads{text-align:center;padding:10px 0}.foot{max-width:1080px;margin:16px auto 0;font-size:12px;display:flex;gap:12px;align-items:center}
@media(max-width:760px){.street{flex-wrap:wrap}.sign{flex-basis:100%}.lot{grid-template-columns:1fr}.lot section+section{border-left:0;border-top:2px solid #6b6b6b}}
`, `
<nav class="street"><a class="h" href="#me">About</a><div class="sign"><h1>${x.title}</h1></div><a class="h" href="#join">Move in</a><a class="h" href="#neighbors">Neighbors</a><a class="h" href="#then">Then</a></nav>
<div class="lot">
<section id="me"><h2>Welcome!</h2><p><b>${x.line}</b></p><p>${x.about}</p><h2 id="then">The name</h2><p>${x.echo}</p><p style="font-size:13px">${x.src}</p></section>
<section><h2 id="join">Move in: join the ring</h2><p>${x.app}</p><p>From a terminal:</p>${x.cli}<p style="font-size:14px">${x.cliNote}</p><p>${x.keeper}</p>
<div class="beads">${x.kit('divider-beads.svg')}</div>
<h2 id="neighbors">The neighbors</h2>${x.members}${x.nav()}</section>
</div>
<div class="foot">${x.kit('button-webring.svg')}${x.kit('button-best-viewed.svg')}<span>${x.credit}</span></div>
`);

export const cornerShop = (x) => x.page(`
html{background:#e9e1cf;color:#2b2a24;font:16px/1.55 Georgia,serif}
body{margin:0;padding:30px 4vw 60px}
.front{max-width:1060px;margin:0 auto;background:#fbf8ef;box-shadow:0 14px 30px #4a3a1a33}
.awn{height:64px;background:repeating-linear-gradient(90deg,#1f6f4a 0 52px,#f6f1e2 52px 104px);
-webkit-mask:radial-gradient(26px at 26px 64px,#0000 98%,#000) 0 0/52px 100%;mask:radial-gradient(26px at 26px 64px,#0000 98%,#000) 0 0/52px 100%}
.facia{display:flex;justify-content:space-between;align-items:center;gap:20px;padding:20px 40px;background:#1f6f4a;color:#f6e7b0;margin-top:-10px}
h1{margin:0;font:italic 700 clamp(34px,5vw,62px)/1 Georgia,serif;text-shadow:2px 2px 0 #0e3a26}
.open{flex:none;background:#c62828;color:#fff;border-radius:8px;padding:10px 18px;font:900 22px "Arial Black",Arial,sans-serif;letter-spacing:.1em;box-shadow:0 0 0 3px #fff inset;transform:rotate(-4deg)}
.win{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:0}
.win section{padding:28px 40px}.win section+section{border-left:6px solid #1f6f4a;background:#f3eedc}
.hours{width:100%;border-collapse:collapse;font-size:15px}.hours td{padding:7px 4px;border-bottom:1px dotted #a89a73;vertical-align:top}.hours td:first-child{font-weight:700;width:6.5em;color:#1f6f4a}
h2{margin:0 0 8px;font:700 13px Georgia,serif;letter-spacing:.16em;text-transform:uppercase;color:#1f6f4a}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#fff;padding:7px;margin:4px 0}
#members{list-style:none;display:flex;flex-wrap:wrap;gap:10px;padding:0;margin:0}#members li{background:#fff;border:1px solid #c9b98f;border-radius:4px 14px 14px 4px;padding:6px 14px 6px 22px;position:relative}
#members li::before{content:"";position:absolute;left:8px;top:calc(50% - 3px);width:6px;height:6px;border-radius:50%;background:#e9e1cf;border:1px solid #a89a73}
a{color:#1f6f4a}#ringnav a{margin-right:12px;font-weight:700}
.foot{max-width:1060px;margin:16px auto 0;font-size:12px;color:#6b624a;display:flex;gap:12px;align-items:center}
@media(max-width:760px){.win{grid-template-columns:1fr}.win section+section{border-left:0;border-top:6px solid #1f6f4a}.facia,.win section{padding:20px}}
`, `
<div class="front">
<div class="awn"></div>
<div class="facia"><h1>${x.title}</h1><span class="open">OPEN</span></div>
<div class="win">
<section><h2>In the window</h2><p style="font-size:19px">${x.line}</p><p>${x.about}</p><h2 style="margin-top:22px">On the shelf: the shops in the ring</h2>${x.members}${x.nav()}</section>
<section><h2>Opening your shop here</h2><table class="hours">
<tr><td>In noshi</td><td>${x.app}</td></tr>
<tr><td>Terminal</td><td>${x.cli}<small>${x.cliNote}</small></td></tr>
<tr><td>Keeper</td><td>${x.keeper}</td></tr>
<tr><td>Since</td><td>${x.echo} <small>${x.src}</small></td></tr></table>
<p style="margin-top:18px">${x.kit('button-webring.svg')}</p></section>
</div>
</div>
<div class="foot">${x.credit}</div>
`);
