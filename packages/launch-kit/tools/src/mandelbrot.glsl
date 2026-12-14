//@ title: Mandelbrot Dive
//@ about: Mandelbrot dive: a slow zoom into Seahorse Valley and back out, with smooth iteration colouring. WebGL1, CSS gradient fallback.
//@ bg: radial-gradient(circle at 42% 50%,#000 8%,#163866 30%,#e9c46a 55%,#0a0a18 80%)
//@ still: 20
//@ dpr: 1.5
//@ budget: 2e6
void main(){
  vec2 u=(gl_FragCoord.xy-.5*R)/R.y;
  float z=2.8*exp(-8.*(.5-.5*cos(T*.11)));
  vec2 c=vec2(-.7436439,.1318259)+u*z,w=vec2(0);
  float n=0.;
  for(int i=0;i<320;i++){w=vec2(w.x*w.x-w.y*w.y,2.*w.x*w.y)+c;if(dot(w,w)>256.)break;n++;}
  vec3 col=vec3(0.);
  if(n<320.){
    float s=n-log2(log2(dot(w,w)))+4.;
    col=.5+.5*cos(3.5+s*.13+vec3(0.,.55,1.1));
    col*=smoothstep(0.,6.,s);
  }
  gl_FragColor=vec4(col,1.);
}
