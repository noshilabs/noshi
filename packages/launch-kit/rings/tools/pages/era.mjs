// The ring homes of the era rings: a name tag for first pages, a 1996 table page, a picks page, and a page of
// characters only.

export const newcomers = (x) => x.page(`
html{background:#fff;color:#1d1d1f;font:16px/1.55 "Helvetica Neue",Helvetica,Arial,sans-serif}
body{margin:0;padding:56px 4vw 64px}
.rule img{display:block;width:100%;height:6px}.rule{max-width:1100px;margin:0 auto 40px}
.lay{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:48px;max-width:1100px;margin:0 auto;align-items:start}
.tag{position:relative;background:#d7262b;border-radius:18px;padding:22px 0 24px;color:#fff;text-align:center;transform:rotate(-3deg);box-shadow:0 14px 30px #0002}
.tag .hi{font:900 clamp(40px,6vw,74px)/1 "Arial Black",Arial,sans-serif;letter-spacing:.04em}.tag .my{font:600 18px Arial,sans-serif;letter-spacing:.12em}
.tag .name{background:#fff;color:#1d1d1f;margin:14px 0 8px;padding:24px 10px;font:italic 700 clamp(34px,5vw,60px)/1.05 "Marker Felt","Bradley Hand","Segoe Print",cursive}
.tag small{font:13px Arial,sans-serif}
.new{position:absolute;right:-26px;top:-36px;transform:rotate(14deg)}
.check{list-style:none;margin:0;padding:0}.check li{display:grid;grid-template-columns:34px 1fr;gap:12px;padding:14px 0;border-bottom:1px solid #e6e6e9}
.check li::before{content:"";width:22px;height:22px;border:2px solid #1d1d1f;border-radius:4px;margin-top:2px}
h2{margin:0 0 6px;font:800 13px Arial,sans-serif;letter-spacing:.18em;text-transform:uppercase;color:#d7262b}
code{display:block;font:12.5px/1.5 ui-monospace,Menlo,monospace;background:#f4f4f6;padding:8px;margin:6px 0}
.who{margin-top:34px;background:#fff8d6;padding:22px 24px;border-radius:12px}
#members{padding-left:1.3em;margin:0}a{color:#0a58ca}#ringnav a{margin-right:12px;font-weight:700}
.then{margin-top:28px;font-size:14px;color:#555}
.foot{max-width:1100px;margin:30px auto 0;font-size:12px;color:#777;display:flex;gap:12px;align-items:center}
@media(max-width:820px){.lay{grid-template-columns:1fr}.new{right:4px;top:-40px;width:80px}}
`, `
<div class="rule">${x.kit('rainbow-rule.svg')}</div>
<div class="lay">
<div><div class="tag"><span class="new">${x.kit('new.svg')}</span><div class="hi">HELLO</div><div class="my">my ring is called</div><div class="name">${x.title}</div><small>${x.line}</small></div>
<p class="then">${x.echo}<br><span style="font-size:12px">${x.src}</span></p></div>
<div><h2>Your first page, step by step</h2><p>${x.about}</p>
<ol class="check"><li><span>Make a page: in noshi, New Site, or <code>noshi site init mysite</code></span></li>
<li><span>${x.app}</span></li><li><span>Or join from a prompt: ${x.cli}<small>${x.cliNote}</small></span></li><li><span>${x.keeper}</span></li></ol>
<div class="who"><h2>Who's new</h2>${x.members}${x.nav()}</div></div>
</div>
<div class="foot">${x.kit('button-webring.svg')}<span>${x.credit}</span></div>
`);

export const underConstruction = (x) => x.page(`
html{background:#c0c0c0 repeating-conic-gradient(#b4b4b4 0 25%,#c8c8c8 0 50%) 0 0/24px 24px;color:#000;font:16px/1.45 "Times New Roman",Times,serif}
body{margin:0;padding:36px 4vw 56px}
table.page{max-width:900px;margin:0 0 0 auto;margin-right:max(4vw,calc(50% - 560px));border:4px outset #dfdfdf;background:#fff;border-spacing:0}
td{vertical-align:top;padding:18px}
.side{width:190px;background:#000080;color:#fff;text-align:center;font:13px Arial,sans-serif}
.side p{margin:0 0 16px}.side a{color:#ffff00}
h1{margin:0;font:700 clamp(30px,4.6vw,52px)/1.05 "Times New Roman",serif;color:#800000;text-align:center}
.mq{overflow:hidden;white-space:nowrap;background:#ffff99;border:2px inset #dfdfdf;margin:12px 0;font:700 14px Arial,sans-serif;color:#800000}
.mq span{display:inline-block;padding-left:100%;animation:m 16s linear infinite}@keyframes m{to{transform:translateX(-100%)}}
hr{border:0;height:4px;border-top:2px solid #808080;border-bottom:2px solid #fff;margin:18px 0}
h2{font:700 20px Arial,sans-serif;color:#000080;margin:14px 0 6px}
.new{color:#ff0000;font:700 12px Arial,sans-serif;animation:bl 1s steps(2) infinite}@keyframes bl{50%{visibility:hidden}}
code{display:block;font:13px/1.5 "Courier New",monospace;background:#e0e0e0;border:2px inset #dfdfdf;padding:6px;margin:6px 0}
#members{padding-left:1.6em}a{color:#0000ee}a:visited{color:#551a8b}#ringnav a{margin-right:12px}
.foot{font:12px Arial,sans-serif;text-align:center}
@media(max-width:760px){table.page,tbody,tr,td{display:block;width:auto!important}table.page{margin:0 auto}}@media(prefers-reduced-motion:reduce){.mq span,.new{animation:none}.mq span{padding-left:0}}
`, `
<table class="page"><tr>
<td>
<h1>${x.title}</h1>
<div class="mq"><span>${x.line} &nbsp;&middot;&nbsp; This ring is always under construction, and so are its sites.</span></div>
<p>${x.about}</p>
<hr>
<h2>How to join <span class="new">NEW!</span></h2>
<p>${x.app}</p><p>Or type this at a prompt:</p>${x.cli}<p><small>${x.cliNote}</small></p><p>${x.keeper}</p>
<hr>
<h2>The sites in the ring</h2>${x.members}${x.nav()}
<hr>
<p><b>Still around:</b> ${x.echo} <small>${x.src}</small></p>
<p class="foot">${x.credit}</p>
</td>
<td class="side">
<p>${x.kit('under-construction.svg')}</p>
<p>Pardon our dust!</p>
<p>${x.kit('button-hand-coded.svg')}</p><p>${x.kit('button-best-viewed.svg')}</p><p>${x.kit('button-webring.svg')}</p>
<p><a href="#members">The sites</a></p>
</td>
</tr></table>
`);

export const whatsCool = (x) => x.page(`
html{background:#f2f2ee;color:#0e0e10;font:16px/1.55 Georgia,serif}
body{margin:0;padding:48px 4vw 64px}
.mag{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:0 40px;max-width:1120px;margin:0 auto}
.mast{grid-column:1/-1;display:flex;align-items:flex-end;justify-content:space-between;gap:20px;border-bottom:6px solid #0e0e10;padding-bottom:10px;margin-bottom:28px}
h1{margin:0;font:900 clamp(48px,8vw,112px)/.85 "Arial Black",Impact,sans-serif;letter-spacing:-.03em}
h1 i{font-style:normal;color:#1b4dff}
.issue{font:700 12px Arial,sans-serif;letter-spacing:.2em;text-align:right}
.picks h2,.ed h2{font:900 13px Arial,sans-serif;letter-spacing:.2em;text-transform:uppercase;margin:0 0 12px}
#members{list-style:none;counter-reset:p;padding:0;margin:0}#members li{counter-increment:p;display:grid;grid-template-columns:2.2em 1fr;gap:14px;align-items:baseline;padding:14px 0;border-top:1px solid #c9c9c2;font-size:22px}
#members li::before{content:counter(p);font:900 30px "Arial Black",Arial,sans-serif;color:#1b4dff}
.ed{border-left:1px solid #0e0e10;padding-left:26px;font-size:15px}
.closed{display:inline-block;border:3px solid #0e0e10;padding:8px 12px;font:900 13px Arial,sans-serif;letter-spacing:.18em;transform:rotate(-3deg);margin-bottom:16px}
code{display:block;font:12px/1.5 ui-monospace,Menlo,monospace;background:#e6e6df;padding:7px;margin:6px 0}
a{color:#1b4dff}#ringnav a{margin-right:12px;font:700 14px Arial,sans-serif}
.foot{grid-column:1/-1;margin-top:34px;font-size:12px;color:#666;display:flex;gap:12px;align-items:center}
@media(max-width:820px){.mag{grid-template-columns:1fr}.ed{border-left:0;padding-left:0;border-top:1px solid #0e0e10;margin-top:24px;padding-top:20px}.mast{flex-direction:column;align-items:flex-start}}
`, `
<div class="mag">
<header class="mast"><h1>What&rsquo;s <i>Cool</i></h1><div class="issue">A WEBRING<br>EDITOR-KEPT</div></header>
<section class="picks"><h2>The picks</h2>${x.members}${x.nav()}</section>
<aside class="ed"><span class="closed">CLOSED RING</span>
<h2>From the editor</h2><p>${x.line}</p><p>${x.about}</p>
<h2 style="margin-top:22px">Getting picked</h2><p>${x.keeper}</p><p>${x.app}</p>${x.cli}<p style="font-size:13px">${x.cliNote}</p>
<h2 style="margin-top:22px">The name</h2><p>${x.echo} <small>${x.src}</small></p>
<p>${x.kit('button-webring.svg')}</p></aside>
<div class="foot">${x.credit}</div>
</div>
`);

export const plainText = (x) => x.page(`
html{background:#fbfaf6;color:#1b1b1b;font:15px/1.6 ui-monospace,Menlo,Consolas,"DejaVu Sans Mono",monospace}
body{margin:0;padding:48px 4vw 64px}
main{max-width:76ch;margin:0 0 0 max(4vw,calc((100vw - 76ch) * .3))}
pre,p,ol{margin:0 0 1.2em;white-space:pre-wrap}h1,h2{font:inherit;margin:0}
h1{font-weight:700}.r{color:#8a8a80}pre.r{white-space:pre;overflow:hidden}
code{font:inherit;background:none}
#members{padding-left:4ch}a{color:inherit;text-decoration-thickness:1px}#ringnav a{margin-right:2ch}
.side{border-left:1px solid #d7d5cc;padding-left:2ch;color:#55554e}
`, `
<main>
<pre class="r">========================================================================</pre>
<h1>${x.title.toUpperCase()}</h1>
<p>A webring of The New Internet.  Sites on Litecoin.  Characters only.</p>
<pre class="r">========================================================================</pre>
<h2>1. Purpose</h2>
<p>   ${x.line}
   ${x.about}</p>
<h2>2. Joining</h2>
<p>   ${x.app}

   From a terminal:

       ${x.cli}

   ${x.cliNote}

   ${x.keeper}</p>
<h2>3. Sites in the ring</h2>
${x.members}${x.nav()}
<h2>4. History</h2>
<p class="side">${x.echo}
Source: ${x.src}</p>
<pre class="r">------------------------------------------------------------------------</pre>
<p class="r">${x.credit}</p>
</main>
`);
