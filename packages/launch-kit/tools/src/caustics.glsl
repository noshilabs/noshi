//@ title: Pool Caustics
//@ about: Pool caustics: two drifting, bent Voronoi layers whose edges focus into light lines over the tiles of a pool floor. WebGL1, CSS gradient fallback.
//@ bg: linear-gradient(160deg,#6ad8e4,#0b7090 55%,#03384f)
//@ still: 7
//@ dpr: 1.5
vec2 H(vec2 p){return fract(sin(vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3))))*43758.5);}
float V(vec2 p,float t){
  vec2 i=floor(p),f=fract(p);float a=8.,b=8.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    vec2 g=vec2(x,y),o=.5+.42*sin(t+6.2832*H(i+g));
    float d=length(g+o-f);
    if(d<a){b=a;a=d;}else if(d<b)b=d;
  }
  return b-a;
}
vec2 W(vec2 u,float t){return u+.22*vec2(sin(u.y*2.3+t)+sin(u.x*1.3-t*.7),cos(u.x*2.1+t*1.1)+sin(u.y*1.7+t*.6));}
void main(){
  vec2 u=(gl_FragCoord.xy-.5*R)/R.y*2.5;
  float t=T*.6;
  float a=exp(-V(W(u,t)*1.3,t)*16.),b=exp(-V(W(u*1.1+4.,t*1.2)*1.9,t*1.3)*20.);
  float l=a*.55+b*.4+a*b*1.6;
  vec2 w=u+.05*vec2(sin(u.y*3.+t),cos(u.x*3.+t));
  vec2 g=abs(fract(w*1.5)-.5);
  float tile=smoothstep(.5,.47,max(g.x,g.y));
  vec3 c=mix(vec3(.05,.3,.4),vec3(.08,.48,.6),tile)*(1.-.2*u.y);
  c+=l*vec3(.75,.96,1.);
  gl_FragColor=vec4(c,1.);
}
