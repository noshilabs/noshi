//@ title: Kaleidoscope
//@ about: Kaleidoscope: eight mirrored segments folded and turned five times over, coloured by the fold each point lands nearest. WebGL1, CSS gradient fallback.
//@ bg: conic-gradient(#f2b134,#d1495b,#30638e,#00798c,#edae49,#d1495b,#30638e,#f2b134)
//@ still: 8
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
void main(){
  vec2 u=(gl_FragCoord.xy-.5*R)/R.y;
  float r=length(u),a=atan(u.y,u.x)+T*.04,s=6.2832/8.;
  a=abs(mod(a,s)-s*.5);
  vec2 p=r*vec2(cos(a),sin(a))*1.1;
  float m=9.,k=0.;
  for(int i=0;i<5;i++){
    p=abs(p)-.32-.06*sin(T*.21);
    p*=rot(.7+.25*sin(T*.13+float(i)))*1.28;
    float d=min(abs(p.x),abs(p.y))/pow(1.28,float(i));
    if(d<m){m=d;k=float(i);}
  }
  vec3 c=.55+.45*cos(6.2832*(k*.17+r*.35+vec3(0.,.15,.32)-T*.03));
  c=c*(.35+.65*smoothstep(0.,.03,m))+.7*exp(-m*260.);
  gl_FragColor=vec4(c*(1.-.5*r*r),1.);
}
