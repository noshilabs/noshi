//@ title: Silver Tunnel
//@ about: Silver tunnel: the old polar-lookup tunnel, tiles of silver and Litecoin blue rushing past and twisting. WebGL1, CSS gradient fallback.
//@ bg: radial-gradient(circle,#000 5%,#1d3563 35%,#a6a9aa 100%)
//@ still: 3
void main(){
  vec2 u=(gl_FragCoord.xy-.5*R)/R.y;
  u-=.14*vec2(sin(T*.5),sin(T*.7));
  float r=length(u),a=atan(u.y,u.x)/6.2832;
  vec2 s=vec2(a*20.+.6/r+T*.4,1.2/r+T*2.);
  vec2 f=fract(s)-.5,i=floor(s);
  float k=mod(i.x+i.y,2.);
  float e=max(abs(f.x),abs(f.y));
  vec3 c=mix(vec3(.12,.24,.5),vec3(.74,.76,.79),k);
  c*=1.-.7*smoothstep(.36,.5,e);
  c+=(.2+.4*k)*pow(max(0.,1.-length(f+.15)*1.7),3.);
  c*=smoothstep(.0,.6,r)*(.75+.5*r);
  gl_FragColor=vec4(c,1.);
}
