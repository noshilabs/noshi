//@ title: Julia
//@ about: Julia: the Julia set of a point travelling round a circle, coloured by how close each orbit comes to the axes. WebGL1, CSS gradient fallback.
//@ bg: radial-gradient(circle,#dfe4ec,#5a6f96 30%,#0b1226 70%)
//@ still: 9
//@ dpr: 1.5
void main(){
  vec2 u=(gl_FragCoord.xy-.5*R)/R.y*2.7;
  float a=T*.13+1.;
  vec2 c=.7885*vec2(cos(a),sin(a)),w=u;
  float m=9.,n=0.;
  for(int i=0;i<180;i++){
    w=vec2(w.x*w.x-w.y*w.y,2.*w.x*w.y)+c;
    m=min(m,min(abs(w.x),abs(w.y)));
    if(dot(w,w)>16.)break;n++;
  }
  float g=exp(-m*7.);
  vec3 col=mix(vec3(.03,.05,.13),vec3(.2,.36,.66),sqrt(n/180.));
  col=mix(col,vec3(.9,.92,.96),g);
  gl_FragColor=vec4(col,1.);
}
