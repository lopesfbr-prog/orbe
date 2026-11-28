// orb.js — orbe de névoa reativo ao áudio (WebGL1, sem dependências)
// Uso:
//   const orb = new Orb(canvas);
//   orb.setState('idle' | 'listening' | 'thinking' | 'speaking');
//   orb.feed(analyserNode)   // liga uma fonte de áudio (mic ou TTS)
//   orb.feed(null)           // desliga
//   orb.setLevel(0..1)       // ou empurra nível manualmente (sem analyser)

const VERT = `
attribute vec2 aPos;
void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAG = `
precision highp float;
uniform vec2  uRes;
uniform float uTime;
uniform float uLevel;   // energia geral suavizada 0..1
uniform vec3  uBands;   // graves, médios, agudos 0..1
uniform vec4  uMix;     // pesos: ocioso, ouvindo, pensando, falando
uniform float uScale;   // raio base relativo

// --- simplex noise 3D (Ashima Arts / Stefan Gustavson, MIT) ---
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g;
  vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z);
  vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
float fbm(vec3 p){
  float s=0.0, a=0.5;
  for(int i=0;i<4;i++){ s+=a*snoise(p); p=p*2.03+vec3(1.7,9.2,3.1); a*=0.5; }
  return s;
}
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }

void main(){
  float px = 1.0/min(uRes.x,uRes.y);
  vec2 uv = (gl_FragCoord.xy-0.5*uRes)*px;
  float t = uTime;
  float idle=uMix.x, listen=uMix.y, think=uMix.z, speak=uMix.w;
  float e = uLevel;

  // --- contorno: respiração + ondulação angular guiada pelo áudio ---
  float r = length(uv);
  float ang = atan(uv.y, uv.x);
  float breath = 0.012*sin(t*1.1) * (idle + 0.4*think);
  float baseR = uScale + breath + e*0.045 + think*0.008*sin(t*5.0);
  vec2 cs = vec2(cos(ang), sin(ang));
  float wob = snoise(vec3(cs*1.3, t*0.6)) * (0.004 + 0.030*e + 0.010*uBands.x)
            + snoise(vec3(cs*3.1, t*1.4+7.0)) * (0.010*uBands.z + 0.006*uBands.y);
  float R = baseR + wob;
  float d = r - R;

  // descarta longe do halo (economiza GPU)
  if (d > 0.42) { gl_FragColor = vec4(0.0); return; }

  // --- interior: coordenadas "esféricas" ---
  vec2 p = uv / R;
  float pp = clamp(dot(p,p), 0.0, 1.0);
  float z = sqrt(1.0 - pp);
  // leve refração: comprime perto da borda, como olhar através de vidro
  vec2 q = p * (1.0 + 0.35*(1.0 - z));

  float spin = t*(0.10 + 0.08*listen + 0.85*think + 0.25*speak);
  q = rot(spin) * q;

  float flow = t*(0.10 + 0.25*think + 0.30*speak + 0.15*listen) + e*0.6;
  vec3 P = vec3(q*1.25, flow);

  // domain warping em dois níveis -> volutas de névoa
  vec2 w1 = vec2(fbm(P + vec3(0.0,0.0,0.0)), fbm(P + vec3(5.2,1.3,2.8)));
  vec3 P2 = P + vec3(1.6*w1, 0.0) * (1.0 + 0.8*e);
  vec2 w2 = vec2(fbm(P2 + vec3(1.7,9.2,0.4)), fbm(P2 + vec3(8.3,2.8,4.1)));
  float n1 = fbm(P + vec3(2.0*w2, 0.0));
  float n2 = fbm(P*1.4 + vec3(-1.8*w1.yx, 0.5) + vec3(3.1,7.7,0.0));

  // paleta: coral Claude, creme, violeta, azul, rosa
  vec3 coral  = vec3(0.851,0.467,0.341);
  vec3 amber  = vec3(0.980,0.640,0.380);
  vec3 cream  = vec3(0.980,0.925,0.860);
  vec3 violet = vec3(0.500,0.380,0.980);
  vec3 blue   = vec3(0.280,0.560,1.000);
  vec3 rose   = vec3(0.930,0.360,0.560);

  // tom do estado: ouvindo puxa pra azul, pensando pra violeta, falando pra coral/âmbar
  vec3 cA = mix(coral, blue,   listen*0.55);
  cA = mix(cA, violet, think*0.55);
  cA = mix(cA, amber,  speak*0.35);
  vec3 cB = mix(violet, rose,  speak*0.5 + 0.25*sin(t*0.3));
  cB = mix(cB, blue, listen*0.4);
  vec3 cC = mix(blue, coral, 0.5+0.5*sin(t*0.21+1.0));

  // névoa de fundo + filamentos luminosos
  float mist  = smoothstep(-0.45, 0.65, n1);
  float fil1  = pow(1.0 - abs(n1), 7.0);
  float fil2  = pow(1.0 - abs(n2), 9.0);
  float fil3  = pow(1.0 - abs(n1 - n2), 12.0);

  float gain = 0.55 + 0.25*idle + 0.9*e + 0.25*think*(0.5+0.5*sin(t*3.0));
  vec3 col = vec3(0.0);
  col += cA * mist * 0.55;
  col += cB * smoothstep(-0.2, 0.7, n2) * 0.40;
  col += cA * fil1 * 1.10 * gain;
  col += cB * fil2 * 1.00 * gain;
  col += cream * fil3 * (0.55 + 1.2*e) * gain;
  col += cC * pow(w2.x*0.5+0.5, 3.0) * 0.35;

  // núcleo: brilha com os graves
  float core = exp(-pp*3.2) * (0.10 + 0.55*uBands.x + 0.35*e);
  col += mix(cream, amber, 0.4) * core;

  // vidro: centro mais profundo, borda acesa (fresnel), reflexo
  float fres = pow(1.0 - z, 2.5);
  col *= 0.55 + 0.65*z;
  col += mix(cA, cB, 0.5+0.5*sin(ang*2.0 + t*0.7)) * fres * (0.75 + 1.2*e);
  vec3 nrm = normalize(vec3(p, z));
  float spec = pow(max(dot(nrm, normalize(vec3(-0.45, 0.6, 0.75))), 0.0), 38.0);
  col += cream * spec * 0.45;

  // tonemap suave (evita estourar no branco)
  col = 1.0 - exp(-col*1.35);

  float aa = 1.5*px;
  float inside = smoothstep(aa, -aa, d);

  // halo externo
  float hd = max(d, 0.0);
  float halo = exp(-hd*(22.0 - 9.0*e)) * (0.30 + 0.9*e + 0.15*think);
  vec3 hcol = mix(cA, cB, 0.5+0.5*sin(ang*1.0 - t*0.9)) ;
  hcol = mix(hcol, cream, 0.15);

  float alphaIn = 0.96;
  vec3  outC = col*alphaIn*inside + hcol*halo*(1.0-inside);
  float outA = alphaIn*inside + clamp(halo,0.0,1.0)*(1.0-inside)*0.85;
  gl_FragColor = vec4(outC, outA); // pré-multiplicado
}
`;

const STATES = { idle: 0, listening: 1, thinking: 2, speaking: 3 };

export class Orb {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.scale = opts.scale ?? 0.30;        // raio relativo ao menor lado
    this.maxDpr = opts.maxDpr ?? 1.0;        // névoa não perde nada em resolução menor
    this.idleFps = opts.idleFps ?? 30;
    const gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false });
    if (!gl) throw new Error('WebGL indisponível');
    this.gl = gl;
    this.prog = this._program(VERT, FRAG);
    gl.useProgram(this.prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(this.prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.u = {};
    for (const n of ['uRes','uTime','uLevel','uBands','uMix','uScale'])
      this.u[n] = gl.getUniformLocation(this.prog, n);

    this.mix = [1,0,0,0];      // pesos atuais
    this.target = [1,0,0,0];   // pesos alvo
    this.level = 0; this.bands = [0,0,0];
    this.manual = 0;           // nível empurrado manualmente
    this.analyser = null; this.fft = null; this.td = null;
    this.t0 = performance.now(); this.last = this.t0; this.lastDraw = 0;
    this._resize = this._resize.bind(this);
    new ResizeObserver(this._resize).observe(canvas);
    this._resize();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  setState(name) {
    const i = STATES[name] ?? 0;
    this.state = name;
    this.target = [0,0,0,0]; this.target[i] = 1;
  }

  feed(analyser) {
    this.analyser = analyser;
    if (analyser) {
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.6;
      this.fft = new Uint8Array(analyser.frequencyBinCount);
      this.td = new Float32Array(analyser.fftSize);
    }
  }

  setLevel(v) { this.manual = Math.max(0, Math.min(1, v)); }

  _program(vs, fs) {
    const gl = this.gl;
    const mk = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  _resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w; this.canvas.height = h;
    }
  }

  _readAudio() {
    let rms = this.manual, b = [0,0,0];
    if (this.analyser) {
      const a = this.analyser;
      a.getFloatTimeDomainData(this.td);
      let s = 0; for (let i = 0; i < this.td.length; i++) s += this.td[i]*this.td[i];
      rms = Math.max(rms, Math.min(1, Math.sqrt(s/this.td.length) * 4.0));
      a.getByteFrequencyData(this.fft);
      const hz = a.context.sampleRate / 2 / this.fft.length;
      const band = (lo, hi) => {
        let sum = 0, n = 0;
        for (let i = Math.floor(lo/hz); i <= Math.min(this.fft.length-1, Math.ceil(hi/hz)); i++) { sum += this.fft[i]; n++; }
        return n ? Math.min(1, (sum/n)/170) : 0;
      };
      b = [band(80, 300), band(300, 2000), band(2000, 6000)];
    } else {
      b = [rms*0.9, rms*0.7, rms*0.5];
    }
    return { rms, b };
  }

  _loop(now) {
    requestAnimationFrame(this._loop);
    const quiet = this.state === 'idle' || !this.state;
    if (quiet && now - this.lastDraw < 1000/this.idleFps) return;
    const dt = Math.min(0.1, (now - this.last)/1000); this.last = now; this.lastDraw = now;

    // transição suave entre estados
    const k = 1 - Math.exp(-dt*4.0);
    for (let i = 0; i < 4; i++) this.mix[i] += (this.target[i]-this.mix[i])*k;

    // envelope: ataque rápido, soltura lenta
    const { rms, b } = this._readAudio();
    const env = (cur, x) => cur + (x - cur) * (1 - Math.exp(-dt * (x > cur ? 18 : 4)));
    this.level = env(this.level, rms);
    for (let i = 0; i < 3; i++) this.bands[i] = env(this.bands[i], b[i]);

    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(this.u.uRes, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.u.uTime, (now - this.t0)/1000);
    gl.uniform1f(this.u.uLevel, this.level);
    gl.uniform3f(this.u.uBands, ...this.bands);
    gl.uniform4f(this.u.uMix, ...this.mix);
    gl.uniform1f(this.u.uScale, this.scale);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
