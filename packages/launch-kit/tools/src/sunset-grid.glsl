//@ title: Sunset Grid
//@ about: Sunset grid: a striped sun sinking behind noise mountains over an endless neon floor grid. WebGL1, CSS gradient fallback.
//@ bg: linear-gradient(#1a0638,#7a1f6e 45%,#ff8a5c 50%,#14052c 51%,#2a0a4a)
//@ still: 2
float H(float x){return fract(sin(x*91.7)*43758.5);}
float N(float x){float i=floor(x),f=fract(x);return mix(H(i),H(i+1.),f*f*(3.-2.*f));}
void main(){
  vec2 u=(gl_FragCoord.xy-.5*R)/R.y;
  float hz=-.06,px=1./R.y;
  vec3 c;
  if(u.y>hz){
    float y=u.y-hz;
    c=mix(vec3(1.,.45,.4),vec3(.1,.02,.25),smoothstep(0.,.5,y));
    vec2 s=u-vec2(0.,.14);
    float sr=length(s),cut=step(.5,fract((s.y+T*.02)*28.))+step(-.02,s.y);
    float sun=smoothstep(.27,.27-2.*px,sr)*min(cut,1.);
    c=mix(c,mix(vec3(1.,.25,.55),vec3(1.,.9,.35),smoothstep(-.2,.22,s.y)),sun);
    c+=vec3(1.,.4,.5)*.25*exp(-sr*5.);
    float m=hz+.05+.09*N(u.x*3.+7.)+.04*N(u.x*9.);
    if(u.y<m)c=mix(vec3(.12,.03,.22),vec3(.4,.1,.5),smoothstep(m-.02,m,u.y));
  }else{
    float y=hz-u.y,z=.25/y,x=u.x*z*5.;
    z*=2.;
    float wz=px*.5/(y*y),wx=px*z*2.5;
    float gz=abs(fract(z+T*1.5+.5)-.5),gx=abs(fract(x+.5)-.5);
    float l=max(1.-smoothstep(0.,wz*1.5+.01,gz),1.-smoothstep(0.,wx*1.5+.01,gx));
    c=mix(vec3(.08,.02,.18),vec3(1.,.3,.9),l*exp(-z*.03));
    c+=vec3(1.,.4,.5)*.35*exp(-y*12.);
  }
  gl_FragColor=vec4(c,1.);
}
