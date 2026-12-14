// hollowrelay/gfx.js — the WebGL2 renderer. Each frame is three batches of triangles. The scene batch is
// the station as it would look under even light, drawn into a texture; its fragment shader paints the
// floor plates, gratings, walls and crates from world position, so no images are needed. The light batch
// is one fan per light, the shape of what that light can see, added into a half-size texture with its
// falloff and cone worked out per pixel. A full-screen pass multiplies the two, adds a little haze where
// beams cross the air, then grain, vignette and the red edge of being hurt. Last, the glow batch (tracers,
// sparks, lamp lenses, the pale lights along a creature's back) is added straight on top.

(function (HR) {
  var cos = Math.cos, sin = Math.sin, hypot = Math.hypot, max = Math.max;
  var gl, W = 1, H = 1, sceneTex, lightTex, sceneFb, lightFb, progS, progL, progC, vaoS, vaoG, vaoL, bufS, bufG, bufL, uni = {};

  var VS = '#version 300 es\nin vec2 p;in vec4 c;in float k;uniform vec4 v;out vec4 vc;out vec2 vw;flat out int vk;' +
    'void main(){vc=c;vw=p;vk=int(k+.5);gl_Position=vec4((p.x-v.x)*v.z,(p.y-v.y)*v.w,0.,1.);}';
  var FS = '#version 300 es\nprecision highp float;in vec4 vc;in vec2 vw;flat in int vk;out vec4 o;' +
    'float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}' +
    'float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}' +
    'void main(){vec3 c=vc.rgb;' +
    // plate floor: big panels with seams, rivets, a fine tread and grime
    'if(vk==1){vec2 q=vw/64.,f=fract(q),e=min(f,1.-f);float s=smoothstep(0.,.03,min(e.x,e.y));' +
    'float r=1.-step(.02,length(e-.075));c*=(.8+.2*h(floor(q)))*(.5+.5*s)*(.62+.5*n2(vw/27.));' +
    'c*=.9+.1*step(.5,fract((vw.x+vw.y)/7.))*step(.5,fract((vw.x-vw.y)/7.));c+=r*.1*vc.rgb;}' +
    // corridor grating: open mesh over a dark under-floor
    'else if(vk==4){vec2 f=fract(vw/9.);float b=step(.22,f.x)*step(.22,f.y);c*=mix(1.,.28,b)*(.65+.45*n2(vw/31.));}' +
    'else if(vk==2){c*=.3+.7*step(.45,fract(vw.y/5.));}' +
    'else if(vk==3){c*=.75+.3*n2(vw/11.)+.12*h(floor(vw/16.));}' +
    'else if(vk==5){vec2 f=fract(vw/32.),e=min(f,1.-f);float fr=step(min(e.x,e.y),.1),x=step(abs(f.x-f.y),.05)+step(abs(f.x+f.y-1.),.05);' +
    'c*=(.62+.38*max(fr,min(x,1.)))*(.85+.25*n2(vw/6.));}' +
    'else if(vk==6){c=mix(c*.12,c,step(.5,fract((vw.x+vw.y)/18.)));}' +
    'o=vec4(c*vc.a,vc.a);}';
  var VL = '#version 300 es\nin vec2 p;in vec2 lc;in vec3 col;in vec3 prm;uniform vec4 v;out vec2 vw;out vec2 vl;out vec3 vcol;out vec3 vp;' +
    'void main(){vw=p;vl=lc;vcol=col;vp=prm;gl_Position=vec4((p.x-v.x)*v.z,(p.y-v.y)*v.w,0.,1.);}';
  var FL = '#version 300 es\nprecision highp float;in vec2 vw;in vec2 vl;in vec3 vcol;in vec3 vp;out vec4 o;' +
    'void main(){vec2 d=vw-vl;float r=length(d),a=clamp(1.-r/vp.x,0.,1.);a*=a;float cn=1.,hf=abs(vp.z);' +
    'if(hf<3.){vec2 dir=vec2(cos(vp.y),sin(vp.y));float c=dot(d/max(r,.001),dir);' +
    'cn=smoothstep(cos(hf),cos(hf*.7),c)+smoothstep(cos(hf*.38),1.,c)*.55;' +
    'cn=vp.z<0.?max(cn,.14):max(cn,clamp(1.-r/34.,0.,1.)*.7);}' +
    'o=vec4(vcol*a*cn*.5,1.);}';
  var VC = '#version 300 es\nout vec2 uv;void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));uv=p;gl_Position=vec4(p*2.-1.,0.,1.);}';
  var FC = '#version 300 es\nprecision highp float;in vec2 uv;uniform sampler2D s;uniform sampler2D l;uniform float t,hurt,amb;out vec4 o;' +
    'void main(){vec3 sc=texture(s,uv).rgb,li=texture(l,uv).rgb*2.;' +
    'vec3 c=sc*(li+amb*vec3(.7,.85,1.))+li*.022+li*li*.03;c=c/(1.+c*.22);' +
    'vec2 q=uv-.5;float r=length(q*vec2(1.25,1.));c*=clamp(1.-r*r*1.3,0.,1.);' +
    'c+=vec3(.42,0.,.01)*hurt*smoothstep(.25,.75,r);' +
    'vec2 g=gl_FragCoord.xy+fract(t*7.13)*vec2(193.,117.);c+=(fract(sin(dot(g,vec2(12.9898,78.233)))*43758.5453)-.5)*.05;' +
    'o=vec4(c,1.);}';

  function shader(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function program(vs, fs, attrs) {
    var p = gl.createProgram();
    gl.attachShader(p, shader(gl.VERTEX_SHADER, vs)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
    attrs.forEach(function (a, i) { gl.bindAttribLocation(p, i, a); });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }
  function layout(buf, sizes) {
    var vao = gl.createVertexArray(), stride = sizes.reduce(function (a, b) { return a + b; }, 0) * 4, off = 0;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    sizes.forEach(function (n, i) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, off); off += n * 4; });
    gl.bindVertexArray(null);
    return vao;
  }
  function target(w, h) {
    var tex = gl.createTexture(), fb = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return [tex, fb];
  }

  /** A growing list of triangles, seven floats a vertex: x, y, r, g, b, a and the shader's kind. */
  function Batch(floats) { this.a = new Float32Array(floats); this.n = 0; }
  var B = Batch.prototype;
  B.v = function (x, y, c, a, k) {
    var i = this.n, f = this.a;
    if (i + 7 > f.length) return;
    f[i] = x; f[i + 1] = y; f[i + 2] = c[0]; f[i + 3] = c[1]; f[i + 4] = c[2]; f[i + 5] = a; f[i + 6] = k;
    this.n = i + 7;
  };
  B.tri = function (x1, y1, x2, y2, x3, y3, c, a, k) { this.v(x1, y1, c, a, k); this.v(x2, y2, c, a, k); this.v(x3, y3, c, a, k); };
  B.quad = function (x1, y1, x2, y2, x3, y3, x4, y4, c, a, k) { this.tri(x1, y1, x2, y2, x3, y3, c, a, k); this.tri(x1, y1, x3, y3, x4, y4, c, a, k); };
  B.rect = function (x, y, w, h, c, a, k) { this.quad(x, y, x + w, y, x + w, y + h, x, y + h, c, a, k || 0); };
  B.box = function (cx, cy, hw, hh, ang, c, a, k) {
    var co = cos(ang), si = sin(ang), ax = co * hw, ay = si * hw, bx = -si * hh, by = co * hh;
    this.quad(cx - ax - bx, cy - ay - by, cx + ax - bx, cy + ay - by, cx + ax + bx, cy + ay + by, cx - ax + bx, cy - ay + by, c, a, k || 0);
  };
  B.line = function (x1, y1, x2, y2, w, c, a, a2) {
    var dx = x2 - x1, dy = y2 - y1, l = hypot(dx, dy) || 1, nx = -dy / l * w / 2, ny = dx / l * w / 2, e = a2 === undefined ? a : a2;
    this.v(x1 + nx, y1 + ny, c, a, 0); this.v(x2 + nx, y2 + ny, c, e, 0); this.v(x2 - nx, y2 - ny, c, e, 0);
    this.v(x1 + nx, y1 + ny, c, a, 0); this.v(x2 - nx, y2 - ny, c, e, 0); this.v(x1 - nx, y1 - ny, c, a, 0);
  };
  B.oval = function (x, y, rx, ry, ang, c, a, seg, k) {
    seg = seg || 12;
    var co = cos(ang), si = sin(ang), px = x + co * rx, py = y + si * rx;
    for (var i = 1; i <= seg; i++) {
      var t = i / seg * 6.2832, ex = cos(t) * rx, ey = sin(t) * ry, qx = x + co * ex - si * ey, qy = y + si * ex + co * ey;
      this.tri(x, y, px, py, qx, qy, c, a, k || 0);
      px = qx; py = qy;
    }
  };
  B.disc = function (x, y, r, c, a, seg) { this.oval(x, y, r, r, 0, c, a, seg || 14); };
  /** A soft round glow: bright at the centre, gone at the rim. */
  B.glow = function (x, y, r, c, a) {
    var px = x + r, py = y, mx = x + r * 0.35, my = y;
    for (var i = 1; i <= 14; i++) {
      var t = i / 14 * 6.2832, co = cos(t), si = sin(t), qx = x + co * r, qy = y + si * r, nx = x + co * r * 0.35, ny = y + si * r * 0.35;
      this.v(x, y, c, a, 0); this.v(mx, my, c, a * 0.5, 0); this.v(nx, ny, c, a * 0.5, 0);
      this.v(mx, my, c, a * 0.5, 0); this.v(px, py, c, 0, 0); this.v(qx, qy, c, 0, 0);
      this.v(mx, my, c, a * 0.5, 0); this.v(qx, qy, c, 0, 0); this.v(nx, ny, c, a * 0.5, 0);
      px = qx; py = qy; mx = nx; my = ny;
    }
  };
  B.ring = function (x, y, r, w, c, a, seg, from, to) {
    seg = seg || 40; from = from || 0; to = to === undefined ? 6.2832 : to;
    for (var i = 0; i < seg; i++) {
      var t0 = from + (to - from) * i / seg, t1 = from + (to - from) * (i + 1) / seg, c0 = cos(t0), s0 = sin(t0), c1 = cos(t1), s1 = sin(t1);
      this.quad(x + c0 * (r - w), y + s0 * (r - w), x + c0 * r, y + s0 * r, x + c1 * r, y + s1 * r, x + c1 * (r - w), y + s1 * (r - w), c, a, 0);
    }
  };

  /** The lights for a frame: each one a fan over its visibility polygon, ten floats a vertex. */
  var Lb = { a: new Float32Array(10 * 120000), n: 0 };
  function lv(x, y, L) {
    var f = Lb.a, i = Lb.n;
    f[i] = x; f[i + 1] = y; f[i + 2] = L.x; f[i + 3] = L.y; f[i + 4] = L.c[0] * L.i; f[i + 5] = L.c[1] * L.i; f[i + 6] = L.c[2] * L.i; f[i + 7] = L.r; f[i + 8] = L.dir; f[i + 9] = L.half;
    Lb.n = i + 10;
  }
  Lb.fan = function (L, poly, m, closed) {
    if (Lb.n + m * 30 + 30 > Lb.a.length || m < 2) return;
    for (var i = 0; i < m - 1; i++) { lv(L.x, L.y, L); lv(poly[i * 2], poly[i * 2 + 1], L); lv(poly[i * 2 + 2], poly[i * 2 + 3], L); }
    if (closed) { lv(L.x, L.y, L); lv(poly[m * 2 - 2], poly[m * 2 - 1], L); lv(poly[0], poly[1], L); }
  };

  var gfx = HR.gfx = { S: new Batch(7 * 260000), G: new Batch(7 * 90000), L: Lb };
  gfx.init = function (canvas) {
    gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: !!(window.ni && window.ni.still) });
    if (!gl) return false;
    progS = program(VS, FS, ['p', 'c', 'k']);
    progL = program(VL, FL, ['p', 'lc', 'col', 'prm']);
    progC = program(VC, FC, []);
    bufS = gl.createBuffer(); bufG = gl.createBuffer(); bufL = gl.createBuffer();
    vaoS = layout(bufS, [2, 4, 1]); vaoG = layout(bufG, [2, 4, 1]); vaoL = layout(bufL, [2, 2, 3, 3]);
    ['v'].forEach(function (n) { uni.sv = gl.getUniformLocation(progS, n); uni.lv = gl.getUniformLocation(progL, n); });
    ['s', 'l', 't', 'hurt', 'amb'].forEach(function (n) { uni[n] = gl.getUniformLocation(progC, n); });
    gl.disable(gl.DEPTH_TEST);
    return true;
  };
  gfx.resize = function (w, h) {
    if (!gl || (w === W && h === H && sceneTex)) return;
    W = w; H = h;
    if (sceneTex) { gl.deleteTexture(sceneTex); gl.deleteTexture(lightTex); gl.deleteFramebuffer(sceneFb); gl.deleteFramebuffer(lightFb); }
    var a = target(W, H), b = target(max(1, W >> 1), max(1, H >> 1));
    sceneTex = a[0]; sceneFb = a[1]; lightTex = b[0]; lightFb = b[1];
  };
  gfx.begin = function () { gfx.S.n = 0; gfx.G.n = 0; Lb.n = 0; };
  function draw(buf, vao, f, n, stride) {
    if (!n) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, f.subarray(0, n), gl.STREAM_DRAW);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, n / stride);
  }
  /** Draws the batches with the camera at (cx, cy) and zoom device pixels to a world unit. */
  gfx.render = function (cx, cy, zoom, o) {
    var vz = 2 * zoom / W, vw = -2 * zoom / H;
    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFb); gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(progS); gl.uniform4f(uni.sv, cx, cy, vz, vw);
    draw(bufS, vaoS, gfx.S.a, gfx.S.n, 7);

    gl.bindFramebuffer(gl.FRAMEBUFFER, lightFb); gl.viewport(0, 0, max(1, W >> 1), max(1, H >> 1));
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(progL); gl.uniform4f(uni.lv, cx, cy, vz, vw);
    draw(bufL, vaoL, Lb.a, Lb.n, 10);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
    gl.disable(gl.BLEND);
    gl.useProgram(progC);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sceneTex);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, lightTex);
    gl.uniform1i(uni.s, 0); gl.uniform1i(uni.l, 1);
    gl.uniform1f(uni.t, o.t); gl.uniform1f(uni.hurt, o.hurt); gl.uniform1f(uni.amb, o.amb);
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(progS); gl.uniform4f(uni.sv, cx, cy, vz, vw);
    draw(bufG, vaoG, gfx.G.a, gfx.G.n, 7);
  };
})(window.HR = window.HR || {});
