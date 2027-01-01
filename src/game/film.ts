import * as THREE from 'three'

/** Cómo se revela la imagen: resplandor, rayos, viñeta, borde de lente, grano, y el tinte de sombras y luces. */
export type Look = { bloom: number; beams: number; vignette: number; lens: number; grain: number; cool: [number, number, number]; warm: [number, number, number] }
const GAIN = 1.25

/** Los efectos de cámara de la portada y del atardecer. El cielo debe dejar el alfa en cero: de ahí salen los rayos. */
export class Film {
  private full: THREE.WebGLRenderTarget; private a: THREE.WebGLRenderTarget; private b: THREE.WebGLRenderTarget; private c: THREE.WebGLRenderTarget; private d: THREE.WebGLRenderTarget
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); private flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); private stage = new THREE.Scene()
  private bright: THREE.ShaderMaterial; private blur: THREE.ShaderMaterial; private rays: THREE.ShaderMaterial; private last: THREE.ShaderMaterial
  private size = new THREE.Vector2(); private at = new THREE.Vector3(); private face = new THREE.Vector3()
  w = 0; h = 0
  /** Sin resplandor ni rayos queda solo el tono. Se sigue pintando por el mismo camino: cambiarlo obligaría a recompilar toda la ciudad en pleno vuelo. */
  rich = true

  constructor(private renderer: THREE.WebGLRenderer, private touch: boolean, private look: Look) {
    const rt = (samples = 0) => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples, depthBuffer: samples > 0 })
    this.full = rt(touch ? 2 : 4); this.a = rt(); this.b = rt(); this.c = rt(); this.d = rt()
    const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, toneMapped = false) => new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped, uniforms, vertexShader: 'varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader })
    const sun = { value: new THREE.Vector3() }
    this.bright = pass(BRIGHT, { map: { value: null }, sun, wide: { value: 1 } })
    this.blur = pass(BLUR, { map: { value: null }, step: { value: new THREE.Vector2() } })
    this.rays = pass(RAYS, { map: { value: null }, sun, reach: { value: 1 } })
    this.last = pass(LAST, { map: { value: null }, bloom: { value: null }, beams: { value: null }, sun, t: { value: 0 }, mixer: { value: new THREE.Vector2(look.bloom, look.beams) }, lens: { value: new THREE.Vector3(look.vignette, look.lens, look.grain) }, cool: { value: look.cool }, warm: { value: look.warm } }, true)
    this.quad.frustumCulled = false; this.stage.add(this.quad)
  }

  /** Ajusta los lienzos a la pantalla. Dice si cambiaron. */
  fit(scale = 1) {
    const s = this.renderer.getSize(this.size), k = Math.min(this.renderer.getPixelRatio(), this.touch ? 1.25 : 1.5) * scale, w = Math.max(2, Math.round(s.x * k)), h = Math.max(2, Math.round(s.y * k))
    if (w === this.w && h === this.h) return false
    this.w = w; this.h = h; this.full.setSize(w, h); for (const t of [this.a, this.b, this.c, this.d]) t.setSize(Math.ceil(w / 4), Math.ceil(h / 4))
    return true
  }

  render(scene: THREE.Scene, cam: THREE.PerspectiveCamera, toSun: THREE.Vector3, t: number) {
    const { renderer, at } = this
    // El sol en la pantalla; z dice cuánto se está mirando hacia él.
    cam.updateMatrixWorld(); const face = Math.max(0, cam.getWorldDirection(this.face).dot(toSun)), sun = this.bright.uniforms.sun.value as THREE.Vector3
    at.setFromMatrixPosition(cam.matrixWorld).addScaledVector(toSun, 1000).project(cam); sun.set(at.x * 0.5 + 0.5, at.y * 0.5 + 0.5, THREE.MathUtils.smoothstep(face, 0.45, 0.9))
    const u = this.last.uniforms; u.t.value = t; u.beams.value = this.d.texture; u.bloom.value = this.b.texture

    u.mixer.value.set(this.rich ? this.look.bloom : 0, this.rich ? this.look.beams : 0)

    renderer.setRenderTarget(this.full); renderer.render(scene, cam)
    if (!this.rich) { this.pass(this.last, this.full, null); return }
    this.pass(this.bright, this.full, this.a)
    for (const k of [1, 2.6]) { this.along(k, 0); this.pass(this.blur, this.a, this.b); this.along(0, k); this.pass(this.blur, this.b, this.a) }
    this.along(0.5, 0.5); this.pass(this.blur, this.a, this.b)
    // De espaldas al sol no hay rayos que calcular.
    if (sun.z > 0) {
      this.bright.uniforms.wide.value = 0; this.pass(this.bright, this.full, this.c); this.bright.uniforms.wide.value = 1
      this.rays.uniforms.reach.value = 0.72; this.pass(this.rays, this.c, this.a); this.rays.uniforms.reach.value = 0.12; this.pass(this.rays, this.a, this.d)
    }
    this.pass(this.last, this.full, null)
  }
  private along(x: number, y: number) { (this.blur.uniforms.step.value as THREE.Vector2).set(x / this.a.width, y / this.a.height) }
  private pass(m: THREE.ShaderMaterial, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget | null) {
    m.uniforms.map.value = from.texture; this.quad.material = m; this.renderer.setRenderTarget(to); this.renderer.render(this.stage, this.flat)
  }

  /** Suelta la memoria de video; el siguiente `fit` la vuelve a pedir. */
  free() { for (const t of [this.full, this.a, this.b, this.c, this.d]) t.dispose(); this.w = 0 }
  dispose() { this.free(); for (const m of [this.bright, this.blur, this.rays, this.last]) m.dispose(); this.quad.geometry.dispose() }
}

/** wide: lo muy claro, para el resplandor; si no, solo el cielo junto al sol, para los rayos. */
const BRIGHT = `varying vec2 u;uniform sampler2D map;uniform vec3 sun;uniform float wide;
void main(){vec4 c=texture2D(map,u);vec3 k=min(c.rgb,vec3(6.));float l=max(k.r,max(k.g,k.b));
if(wide>.5)gl_FragColor=vec4(k*smoothstep(.62,1.5,l),1.);
else gl_FragColor=vec4(vec3(1.-clamp(c.a,0.,1.))*smoothstep(.16,1.1,l)*sun.z,1.);}`
const BLUR = `varying vec2 u;uniform sampler2D map;uniform vec2 step;
void main(){vec3 c=texture2D(map,u).rgb*.2;for(int i=1;i<5;i++){float f=float(i)*1.4;c+=(texture2D(map,u+step*f).rgb+texture2D(map,u-step*f).rgb)*(.17-float(i)*.028);}gl_FragColor=vec4(c,1.);}`
const RAYS = `varying vec2 u;uniform sampler2D map;uniform vec3 sun;uniform float reach;
void main(){vec2 s=(sun.xy-u)*reach/14.;vec2 p=u;float c=0.,w=1.,n=0.;for(int i=0;i<14;i++){c+=texture2D(map,clamp(p,.002,.998)).r*w;n+=w;w*=.94;p+=s;}gl_FragColor=vec4(vec3(c/n),1.);}`
const LAST = `varying vec2 u;uniform sampler2D map;uniform sampler2D bloom;uniform sampler2D beams;uniform vec3 sun;uniform float t;uniform vec2 mixer;uniform vec3 lens;uniform vec3 cool;uniform vec3 warm;
void main(){vec2 o=u-.5;vec2 e=o*dot(o,o)*lens.y;vec3 c=vec3(texture2D(map,u+e).r,texture2D(map,u).g,texture2D(map,u-e).b);
c+=texture2D(bloom,u).rgb*mixer.x;if(sun.z>0.)c+=vec3(1.,.66,.36)*texture2D(beams,u).r*mixer.y*exp(-length(sun.xy-u)*1.1);
float l=dot(c,vec3(.25,.6,.15));c=mix(vec3(l),c,1.08);c*=mix(cool,warm,smoothstep(.03,.65,l));
c*=1.-smoothstep(.25,.95,length(o*vec2(1.05,1.15)))*lens.x;
gl_FragColor=vec4(c*${GAIN},1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
gl_FragColor.rgb+=(fract(sin(dot(gl_FragCoord.xy+fract(t)*61.,vec2(12.9898,78.233)))*43758.5453)-.5)*lens.z;}`
