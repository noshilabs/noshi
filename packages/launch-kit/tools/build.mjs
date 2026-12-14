// Wraps each src/*.glsl into a stand-alone HTML piece in the launch kit, with one shared WebGL1 harness.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const SRC = new URL('./src/', import.meta.url).pathname;
const OUT = new URL('../', import.meta.url).pathname;

function minGlsl(s) {
  s = s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const out = [];
  let depth = 0, line = '';
  for (let raw of s.split('\n')) {
    raw = raw.trim();
    if (!raw) continue;
    if (raw.startsWith('#')) { if (line) out.push(line), line = ''; out.push(raw); continue; }
    line += (line && /[A-Za-z0-9_.]$/.test(line) && /^[A-Za-z0-9_.]/.test(raw) ? ' ' : '') + raw;
    for (const ch of raw) { if (ch === '{') depth++; if (ch === '}') depth--; }
    if (depth === 0 && /[};]$/.test(raw)) { out.push(line); line = ''; }
  }
  if (line) out.push(line);
  return out.map(l => l.replace(/\s*([-+*/=<>!&|,;:?(){}\[\]])\s*/g, '$1').replace(/\s+/g, ' ')).join('\n');
}

const harness = (still, dpr, budget) =>
  "(function(){var c=document.querySelector('canvas'),g=c.getContext('webgl',{antialias:!1}),M=matchMedia('(prefers-reduced-motion: reduce)'),Z=performance.now(),p,R,T;" +
  "if(!g)return;p=g.createProgram();" +
  "[[35633,'attribute vec2 a;void main(){gl_Position=vec4(a,0,1);}'],[35632,'precision highp float;uniform vec2 R;uniform float T;\\n'+document.getElementById('f').text]].forEach(function(s){var h=g.createShader(s[0]);g.shaderSource(h,s[1]);g.compileShader(h);g.attachShader(p,h)});" +
  "g.bindAttribLocation(p,0,'a');g.linkProgram(p);if(!g.getProgramParameter(p,35714))return c.remove();" +
  "g.useProgram(p);g.bindBuffer(34962,g.createBuffer());g.bufferData(34962,new Float32Array([-1,-1,3,-1,-1,3]),35044);g.enableVertexAttribArray(0);g.vertexAttribPointer(0,2,5126,!1,0,0);" +
  "R=g.getUniformLocation(p,'R');T=g.getUniformLocation(p,'T');" +
  `function d(t){var x=c.clientWidth,y=c.clientHeight,k=Math.min(devicePixelRatio||1,${dpr},Math.sqrt(${budget}/(x*y+1))),w=x*k|0||1,h=y*k|0||1;if(c.width!=w||c.height!=h){c.width=w;c.height=h;g.viewport(0,0,w,h)}g.uniform2f(R,w,h);g.uniform1f(T,t);g.drawArrays(4,0,3)}` +
  `function f(n){M.matches?d(${still}):(d((n-Z)/1e3),requestAnimationFrame(f))}` +
  `M.onchange=function(){requestAnimationFrame(f)};onresize=function(){M.matches&&d(${still})};requestAnimationFrame(f)})()`;

const sizes = {};
for (const file of readdirSync(SRC).filter(f => f.endsWith('.glsl')).sort()) {
  const text = readFileSync(SRC + file, 'utf8');
  const meta = {};
  for (const m of text.matchAll(/^\/\/@ (\w+): (.*)$/gm)) meta[m[1]] = m[2];
  const glsl = minGlsl(text);
  const html = `<!doctype html><!-- ${meta.about} -->\n` +
    `<meta charset="utf-8"><title>${meta.title}</title><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width,initial-scale=1">\n` +
    `<style>html,body{margin:0;height:100%;overflow:hidden;background:${meta.bg}}canvas{position:fixed;top:0;left:0;width:100%;height:100%;display:block}${meta.css || ''}</style>\n` +
    `<canvas></canvas>${meta.html || ''}\n<script type="x-shader/x-fragment" id="f">\n${glsl}\n</script>\n` +
    `<script>${harness(meta.still || 8, meta.dpr || 2, meta.budget || 4e6)}</script>\n`;
  const name = file.replace('.glsl', '.html');
  writeFileSync(OUT + name, html);
  sizes[name] = Buffer.byteLength(html);
}
console.log(sizes);
