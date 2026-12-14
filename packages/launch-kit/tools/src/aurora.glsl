//@ title: Aurora
//@ about: Aurora: three curtains of northern light waving over dark hills and a field of stars. WebGL1, CSS gradient fallback.
//@ bg: linear-gradient(#020611,#06213a 55%,#1a8a6a 75%,#01040a 76%)
//@ still: 10
//@ dpr: 1.5
float H(vec2 p){return fract(sin(dot(p,vec2(57.1,113.7)))*43758.5);}
float N(vec2 p){vec2 i=floor(p),f=fract(p);f*=f*(3.-2.*f);
  return mix(mix(H(i),H(i+vec2(1,0)),f.x),mix(H(i+vec2(0,1)),H(i+1.),f.x),f.y);}
void main(){
  vec2 u=gl_FragCoord.xy/R,p=vec2((u.x-.5)*R.x/R.y,u.y);
  vec3 c=mix(vec3(.02,.06,.1),vec3(.005,.01,.03),u.y);
  vec2 g=floor(gl_FragCoord.xy/2.);
  c+=step(.997,H(g))*H(g+1.)*.9;
  for(int i=0;i<3;i++){
    float f=float(i);
    float y0=.42+.1*f+.07*sin(p.x*1.6+T*.15+f*2.)+.06*N(vec2(p.x*2.5+T*.1,f*9.));
    float h=p.y-y0;
    float ray=.4+.6*N(vec2(p.x*24.+f*31.,T*.4));
    float a=smoothstep(-.015,.02,h)*exp(-max(h,0.)*(5.-f))*ray;
    c+=a*mix(vec3(.15,1.,.55),vec3(.6,.25,.9),clamp(h*2.5+f*.15,0.,1.))*(.7-f*.15);
  }
  float hill=.16+.05*N(vec2(p.x*2.,0.))+.025*N(vec2(p.x*7.,3.));
  c=mix(c,vec3(.005,.012,.02),smoothstep(hill+.003,hill,u.y));
  gl_FragColor=vec4(c,1.);
}
