//@ title: Starfield
//@ about: Starfield: eight layers of stars streaking out of the screen over a faint blue nebula. WebGL1, CSS gradient fallback.
//@ bg: radial-gradient(circle,#0e1d40,#000 70%)
//@ still: 5
float H(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*45758.5);}
float N(vec2 p){vec2 i=floor(p),f=fract(p);f*=f*(3.-2.*f);
  return mix(mix(H(i),H(i+vec2(1,0)),f.x),mix(H(i+vec2(0,1)),H(i+1.),f.x),f.y);}
void main(){
  vec2 u=(gl_FragCoord.xy-.5*R)/R.y,dr=normalize(u+1e-5);
  float n=N(u*2.5+T*.02)*.6+N(u*6.-T*.03)*.4;
  vec3 c=vec3(.01,.015,.04)+vec3(.07,.08,.25)*n*n*max(0.,1.2-length(u)*1.4);
  float px=1./R.y;
  for(int i=0;i<8;i++){
    float l=float(i)/8.,z=fract(l+T*.07),s=mix(22.,1.2,z*z);
    vec2 p=u*s+l*97.,id=floor(p),q=fract(p)-.5;
    float h=H(id+l*13.);
    vec2 o=vec2(H(id+3.1),H(id+7.7))-.5,v=(q-o*.7)/s;
    float a=dot(v,dr),st=1.+30.*z*z*z*length(u);
    float d=length(vec2(a<0.?a/st:a,dot(v,vec2(-dr.y,dr.x)))),r=px*1.2+.01*z*z;
    float b=max(0.,1.-d/r);
    b=(b*b+.25*z*z*px*px/(d*d+px*px))*step(.5,h)*smoothstep(0.,.3,z)*smoothstep(1.,.88,z);
    c+=b*mix(vec3(.7,.8,1.),vec3(1.,.9,.75),fract(h*7.))*2.;
  }
  gl_FragColor=vec4(c,1.);
}
