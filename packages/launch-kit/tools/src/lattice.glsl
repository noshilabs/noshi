//@ title: Lattice
//@ about: Lattice: flying through an endless steel scaffold, raymarched, with blue fog and lit joints. WebGL1, CSS gradient fallback.
//@ bg: radial-gradient(circle,#0c1a33 20%,#3d5f8f 50%,#0a1222)
//@ still: 4
//@ dpr: 1.5
//@ budget: 1.5e6
float sd(vec3 p){
  p=mod(p,2.)-1.;
  return min(min(length(p.xy),length(p.yz)),length(p.xz))-.1;
}
void main(){
  vec2 u=(gl_FragCoord.xy-.5*R)/R.y;
  float r=.4*sin(T*.21);
  u*=mat2(cos(r),-sin(r),sin(r),cos(r));
  vec3 ro=vec3(.3*sin(T*.3),.3*cos(T*.23),T*1.3),rd=normalize(vec3(u,1.1)),p;
  float t=0.,d,g=0.;
  for(int i=0;i<90;i++){
    p=ro+rd*t;d=sd(p);
    vec3 q=mod(p,2.)-1.;
    g+=.0025/(.01+dot(q,q));
    if(d<.001||t>30.)break;t+=d;
  }
  vec2 e=vec2(.002,0);
  vec3 n=normalize(vec3(sd(p+e.xyy)-sd(p-e.xyy),sd(p+e.yxy)-sd(p-e.yxy),sd(p+e.yyx)-sd(p-e.yyx)));
  vec3 l=normalize(vec3(.4,.8,-.4));
  vec3 c=vec3(.55,.58,.62)*(.25+.75*max(dot(n,l),0.))+.6*pow(max(dot(reflect(rd,n),l),0.),16.);
  c=mix(c,vec3(.04,.09,.18),1.-exp(-.006*t*t))+vec3(.2,.45,1.)*g;
  gl_FragColor=vec4(c,1.);
}
