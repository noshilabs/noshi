//@ title: Mercury
//@ about: Mercury: six raymarched metaballs of liquid silver melting into each other and reflecting a cold studio. WebGL1, CSS gradient fallback.
//@ bg: radial-gradient(circle at 50% 40%,#9aa6b8,#232a36 60%,#0b0d12)
//@ still: 3
//@ dpr: 1.5
//@ budget: 1.5e6
float sd(vec3 p){
  float s=0.;
  for(int i=0;i<6;i++){
    float f=float(i);
    vec3 c=vec3(sin(T*.5+f*1.7)*1.1,cos(T*.43+f*2.3)*.65,sin(T*.37+f*3.1)*.5);
    s+=exp(-7.*(length(p-c)-.42+.04*f));
  }
  return -log(s)/7.;
}
vec3 env(vec3 d){
  vec3 c=mix(vec3(.04,.05,.08),vec3(.5,.58,.72),smoothstep(-.4,1.,d.y));
  c+=1.8*smoothstep(.3,.15,abs(d.x-.4))*smoothstep(.3,.6,d.y);
  c+=vec3(.2,.35,.7)*smoothstep(-.1,-.5,d.y);
  return c;
}
void main(){
  vec2 u=(gl_FragCoord.xy-.5*R)/R.y;
  vec3 ro=vec3(0,0,4.),rd=normalize(vec3(u,-1.9)),p;
  float t=1.,d;
  for(int i=0;i<80;i++){p=ro+rd*t;d=sd(p);if(d<.001||t>8.)break;t+=d*.9;}
  vec3 c=mix(vec3(.3,.34,.42),vec3(.04,.05,.07),length(u+vec2(0,.2))*1.5);
  if(t<8.){
    vec2 e=vec2(.001,0);
    vec3 n=normalize(vec3(sd(p+e.xyy)-sd(p-e.xyy),sd(p+e.yxy)-sd(p-e.yxy),sd(p+e.yyx)-sd(p-e.yyx)));
    float f=.55+.45*pow(1.-max(dot(n,-rd),0.),2.5);
    c=env(reflect(rd,n))*vec3(.92,.95,1.)*f;
  }
  gl_FragColor=vec4(c,1.);
}
