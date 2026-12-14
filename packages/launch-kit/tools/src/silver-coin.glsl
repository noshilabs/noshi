//@ title: Silver Coin
//@ about: Silver coin: a raymarched coin with a reeded edge and a guilloche face, spinning under studio lights. WebGL1, CSS gradient fallback.
//@ bg: radial-gradient(circle,#59647a,#12151b 70%)
//@ still: 1.1
//@ dpr: 1.5
//@ budget: 1.5e6
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
float sd(vec3 p){
  float r=length(p.xy),a=atan(p.y,p.x);
  float th=.055+.003*sin(r*95.+4.*sin(a*12.+r*9.))*step(r,.8)
    +.024*smoothstep(.8,.83,r)-.03*smoothstep(.95,1.,r)
    +.012*smoothstep(.02,0.,abs(r-.42));
  vec2 d=vec2(r-1.+.006*abs(sin(a*110.)),abs(p.z)-th);
  return min(max(d.x,d.y),0.)+length(max(d,0.));
}
vec3 env(vec3 d){
  vec3 c=mix(vec3(.06,.07,.09),vec3(.55,.6,.7),smoothstep(-.3,.9,d.y));
  c+=2.2*smoothstep(.25,.1,abs(d.x+.55))*smoothstep(.1,.5,d.y);
  c+=1.2*smoothstep(.1,.02,abs(d.y-.15))*smoothstep(.2,.7,d.x);
  return c;
}
void main(){
  vec2 u=(gl_FragCoord.xy-.5*R)/R.y;
  vec3 ro=vec3(0,0,3.4),rd=normalize(vec3(u,-1.6)),p;
  mat2 A=rot(T*.9),B=rot(.35);
  float t=1.,d;
  for(int i=0;i<90;i++){
    p=ro+rd*t;p.yz*=B;p.xz*=A;
    d=sd(p);
    if(d<.0004||t>6.)break;
    t+=d*.7;
  }
  vec3 c=mix(vec3(.35,.39,.48),vec3(.07,.08,.11),length(u)*1.6);
  if(t<6.){
    vec2 e=vec2(.0008,0);
    vec3 n=normalize(vec3(sd(p+e.xyy)-sd(p-e.xyy),sd(p+e.yxy)-sd(p-e.yxy),sd(p+e.yyx)-sd(p-e.yyx)));
    n.xz*=rot(-T*.9);n.yz*=rot(-.35);
    float f=.65+.35*pow(1.-max(dot(n,-rd),0.),3.);
    c=env(reflect(rd,n))*vec3(.9,.93,.97)*f;
  }
  gl_FragColor=vec4(pow(c,vec3(.8)),1.);
}
