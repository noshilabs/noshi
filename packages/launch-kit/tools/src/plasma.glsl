//@ title: Plasma
//@ about: Plasma: four sine fields summed and stepped through a cycling palette, the way a 256-colour screen did it. WebGL1, CSS gradient fallback.
//@ bg: radial-gradient(circle at 30% 40%,#ffd66b,#e8338a 35%,#2a0a5c 70%)
//@ still: 6
void main(){
  vec2 u=(gl_FragCoord.xy-.5*R)/R.y*13.;
  float t=T*.7;
  float v=sin(u.x+t)+sin(.8*u.y-t*1.1)+sin(.6*(u.x+u.y)+t*.7)
    +sin(length(u+3.*vec2(sin(t*.3),cos(t*.5)))-t);
  float x=floor((.5+.5*cos(1.9*v+T*.6))*12.+.5)/12.;
  vec3 c=mix(mix(vec3(.08,.02,.25),vec3(.95,.18,.58),smoothstep(0.,.6,x)),vec3(1.,.92,.55),smoothstep(.6,1.,x));
  c+=vec3(0.,.4,.55)*pow(.5+.5*sin(v*1.3-T),4.)*(1.-x);
  gl_FragColor=vec4(c,1.);
}
