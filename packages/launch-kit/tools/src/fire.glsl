//@ title: Fire
//@ about: Fire: drifting value noise warped into flames and coloured on a black-body ramp. WebGL1, CSS gradient fallback.
//@ bg: linear-gradient(#000 35%,#6b1500 70%,#ff9a1f)
//@ still: 4
//@ dpr: 1.5
float H(vec2 p){return fract(sin(dot(p,vec2(27.6,173.9)))*31871.3);}
float N(vec2 p){vec2 i=floor(p),f=fract(p);f*=f*(3.-2.*f);
  return mix(mix(H(i),H(i+vec2(1,0)),f.x),mix(H(i+vec2(0,1)),H(i+1.),f.x),f.y);}
float F(vec2 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*N(p);p=p*2.1+vec2(3.1,1.7);a*=.5;}return s;}
void main(){
  vec2 u=gl_FragCoord.xy/R,p=vec2(u.x*R.x/R.y,u.y);
  float w=F(vec2(p.x*3.,p.y*2.-T*1.1));
  float f=F(vec2(p.x*5.+w*1.6,p.y*3.5-T*2.4));
  float k=clamp(f*2.1-u.y*1.5-.2+.25*w,0.,1.);
  vec3 c=pow(vec3(k),vec3(1.,2.3,5.))*vec3(1.7,1.25,1.);
  c+=vec3(.25,.04,0.)*smoothstep(.6,0.,u.y)*w;
  gl_FragColor=vec4(c,1.);
}
