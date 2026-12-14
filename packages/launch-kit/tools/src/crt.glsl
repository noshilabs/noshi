//@ title: CRT
//@ about: CRT: a test card on a curved tube, with scanlines, an aperture grille, a rolling hum bar and a little noise. WebGL1, CSS gradient fallback.
//@ bg: radial-gradient(#3d4a40,#0a0d0b 75%)
//@ still: 2
//@ css: b{position:fixed;top:8%;right:10%;font:bold 7vmin monospace;color:#8f8;text-shadow:0 0 1.5vmin #3f3;opacity:.8}
//@ html: <b>CH 03</b>
float H(vec2 p){return fract(sin(dot(p,vec2(12.9,78.2)))*43758.5);}
vec3 card(vec2 p,float a){
  float i=floor(p.x*7.);
  vec3 c=vec3(1.-mod(floor(i*.5),2.),step(i,3.5),1.-mod(i,2.))*.78;
  if(p.y<.34)c=vec3(floor(p.x*8.)/7.);
  if(p.y<.14)c=vec3(.08+.8*step(abs(p.x-fract(T*.1)),.03));
  vec2 q=(p-.5)*vec2(a,1.);
  float o=smoothstep(.006,0.,abs(length(q)-.3))+smoothstep(.004,0.,abs(q.x))*step(abs(q.y),.3)+smoothstep(.004,0.,abs(q.y))*step(abs(q.x),.3);
  return mix(c,vec3(1.),clamp(o,0.,1.)*.9);
}
void main(){
  vec2 q=gl_FragCoord.xy/R*2.-1.;
  q*=1.+vec2(.05,.08)*q.yx*q.yx;
  vec2 p=q*.5+.5;
  float m=smoothstep(0.,.01,p.x)*smoothstep(1.,.99,p.x)*smoothstep(0.,.01,p.y)*smoothstep(1.,.99,p.y);
  p.x+=.006*sin(p.y*60.+T*20.)*step(.93,H(vec2(floor(T*6.),1.)));
  float a=R.x/R.y;
  vec3 c=vec3(card(p+vec2(.002,0.),a).r,card(p,a).g,card(p-vec2(.002,0.),a).b);
  c*=1.-.15*exp(-pow((fract(p.y-T*.12)-.5)*7.,2.));
  float n=min(240.,R.y/3.);
  c*=.7+.3*sin(p.y*n*3.1416)*sin(p.y*n*3.1416);
  float g=mod(gl_FragCoord.x,3.);
  c*=vec3(g<1.?1.1:.9,g>=1.&&g<2.?1.1:.9,g>=2.?1.1:.9);
  c+=.07*(H(gl_FragCoord.xy+fract(T)*99.)-.5);
  c*=pow(16.*p.x*p.y*(1.-p.x)*(1.-p.y),.2)*m;
  gl_FragColor=vec4(c,1.);
}
