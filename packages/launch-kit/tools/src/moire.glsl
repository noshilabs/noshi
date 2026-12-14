//@ title: Moire
//@ about: Moire: three drifting sets of rings combined black and silver, an op-art interference pattern. WebGL1, CSS gradient fallback.
//@ bg: repeating-radial-gradient(circle,#d8dbe0 0 6px,#0d0f13 6px 12px)
//@ still: 5
void main(){
  vec2 u=(gl_FragCoord.xy-.5*R)/R.y;
  float k=70.,v=0.;
  for(int i=0;i<3;i++){
    float f=float(i)*2.1;
    vec2 a=.32*vec2(sin(T*.21+f),cos(T*.17+f*1.3));
    v+=step(0.,sin(length(u-a)*k));
  }
  v=mod(v,2.);
  vec3 c=mix(vec3(.05,.06,.08),vec3(.83,.85,.89),v);
  gl_FragColor=vec4(c*(1.-.35*length(u)),1.);
}
