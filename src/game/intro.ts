import * as THREE from 'three'
import type { Bird } from './bird'
import { plaza } from './config'
import { Film } from './film'
import type { Pigeon } from './pigeon'

/** Lo que la portada le cambia a la escena del juego, y devuelve al salir. */
type Stage = { renderer: THREE.WebGLRenderer; scene: THREE.Scene; sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight; sky: THREE.Object3D; pigeon: Pigeon }

const SUN = new THREE.Vector3(...plaza(0.9, 0.36, 0.24)).normalize(), MIST = new THREE.Color(0x93a5ba)
const CENTER = new THREE.Vector3(...plaza(40, 14, 13)), RADIUS = 118, TURN = 170, DUST = 260, BIRDS = 44, BOX = 16
const _p = new THREE.Vector3(), _r = new THREE.Vector3(), _u = new THREE.Vector3(), _f = new THREE.Vector3()

/** Portada viva: la ciudad al amanecer, con la cámara dándole la vuelta, neblina, rayos de sol, polvo y palomas. */
export class Intro {
  on = false
  private cam = new THREE.PerspectiveCamera(40, 1, 0.3, 3200)
  private t = 0; private scale = 1; private slow = 0
  private still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  private group = new THREE.Group(); private time = { value: 0 }; private eye = { value: new THREE.Vector3() }
  private film: Film
  private saved = { fog: null as THREE.FogExp2 | null, sun: new THREE.Color(), power: 0, hemi: 0, up: new THREE.Color(), down: new THREE.Color(), size: 0, side: 0, far: 0, bias: 0 }
  private bird = { mode: 'vuelo', vel: new THREE.Vector3(), speed: 12, fast: false, effort: 0.2, pitch: 0, yaw: 0, roll: 0, groundNormal: new THREE.Vector3(0, 1, 0) }

  constructor(private s: Stage, private touch: boolean) {
    this.film = new Film(s.renderer, touch, { bloom: 0.55, beams: 0.62, vignette: 0.72, lens: 0.007, grain: 0.028, cool: [0.8, 0.94, 1.16], warm: [1.06, 1, 0.93] })
    const sky = new THREE.Mesh(new THREE.SphereGeometry(2600, 48, 28), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, blending: THREE.NoBlending, uniforms: { t: this.time, sun: { value: SUN } }, vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: DAWN }))
    sky.renderOrder = -1; sky.frustumCulled = false; sky.onBeforeRender = (_r, _s, cam) => { sky.position.copy(cam.position); sky.updateMatrixWorld(); sky.modelViewMatrix.multiplyMatrices(cam.matrixWorldInverse, sky.matrixWorld) }
    const g = new THREE.BufferGeometry(), at = new Float32Array(DUST * 3).map(() => Math.random() * BOX); g.setAttribute('position', new THREE.BufferAttribute(at, 3))
    const dust = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, uniforms: { t: this.time, eye: this.eye, sun: { value: SUN }, px: { value: 1 } }, vertexShader: MOTE, fragmentShader: 'varying float a;void main(){float r=length(gl_PointCoord-.5)*2.;gl_FragColor=vec4(vec3(1.,.84,.6)*a*smoothstep(1.,.1,r),0.);}' })); dust.frustumCulled = false; dust.renderOrder = 8
    // Bandada: dos alas por paloma, movidas en el sombreador.
    const q = new THREE.BufferGeometry(), wing: number[] = [], who: number[] = []
    for (let i = 0; i < BIRDS; i++) for (const k of [-1, 1]) { wing.push(0, 0, 0.3, 0, 0, -0.25, k * 0.62, 1, -0.08); for (let j = 0; j < 3; j++) who.push(i / BIRDS, Math.random() * 0.0001 + ((i * 0.618) % 1), (i * 0.377) % 1) }
    q.setAttribute('position', new THREE.Float32BufferAttribute(wing, 3)); q.setAttribute('who', new THREE.Float32BufferAttribute(who, 3))
    const flock = new THREE.Mesh(q, new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { t: this.time, mid: { value: new THREE.Vector3(...plaza(44, -10, 44)) } }, vertexShader: FLOCK, fragmentShader: 'void main(){gl_FragColor=vec4(.055,.065,.085,1.);}' })); flock.frustumCulled = false
    this.group.add(sky, dust, flock); this.dust = dust
  }
  private dust: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>

  private start() {
    const { renderer, scene, sun, hemi, sky, pigeon } = this.s, v = this.saved, c = sun.shadow.camera
    this.on = true; v.fog = scene.fog as THREE.FogExp2; v.sun.copy(sun.color); v.power = sun.intensity; v.hemi = hemi.intensity; v.up.copy(hemi.color); v.down.copy(hemi.groundColor); v.size = sun.shadow.mapSize.x; v.side = c.right; v.far = c.far; v.bias = sun.shadow.normalBias
    scene.fog = new THREE.FogExp2(MIST, 0.0037); sun.color.set(0xffc58a); sun.intensity = 4.6; hemi.intensity = 0.95; hemi.color.set(0xa9c2e6); hemi.groundColor.set(0x6d675f)
    this.shade(this.touch ? 2048 : 4096, 165, 640, 0.22)
    sun.target.position.copy(CENTER); sun.position.copy(CENTER).addScaledVector(SUN, 320); sun.target.updateMatrixWorld(); sun.updateMatrixWorld()
    // La ciudad no se mueve: la sombra se calcula una vez, sin la paloma del primer plano.
    pigeon.root.visible = false; renderer.shadowMap.needsUpdate = true; renderer.shadowMap.autoUpdate = false
    sky.visible = false; scene.add(this.group)
  }
  stop() {
    if (!this.on) return
    const { renderer, scene, sun, hemi, sky, pigeon } = this.s, v = this.saved
    this.on = false; scene.fog = v.fog; sun.color.copy(v.sun); sun.intensity = v.power; hemi.intensity = v.hemi; hemi.color.copy(v.up); hemi.groundColor.copy(v.down)
    this.shade(v.size, v.side, v.far, v.bias); renderer.shadowMap.autoUpdate = true; sky.visible = true; pigeon.root.visible = true; scene.remove(this.group)
    this.film.free()
  }
  private shade(size: number, side: number, far: number, bias: number) {
    const { shadow } = this.s.sun, c = shadow.camera
    if (shadow.mapSize.x !== size) { shadow.mapSize.setScalar(size); shadow.map?.dispose(); shadow.map = null }
    c.left = c.bottom = -side; c.right = c.top = side; c.far = far; shadow.normalBias = bias; c.updateProjectionMatrix()
  }

  private fit() {
    if (!this.film.fit(this.scale)) return
    const { w, h } = this.film
    this.cam.aspect = w / h; this.cam.fov = this.cam.aspect < 1 ? 58 : 40; this.cam.updateProjectionMatrix(); this.dust.material.uniforms.px.value = h / 900
  }

  render(dt: number) {
    const { renderer, scene, pigeon } = this.s, { cam } = this
    if (!this.on) this.start()
    // Si el equipo no alcanza, menos puntos antes que menos cuadros.
    this.slow = dt > 0.034 ? this.slow + 1 : Math.max(0, this.slow - 0.5); if (this.slow > 40 && this.scale > 0.5) { this.scale *= 0.8; this.slow = 0 }
    this.fit(); if (!this.still) this.t += dt; const t = this.t; this.time.value = t
    // Arranca a contraluz: la cúpula y la torre recortadas contra el sol.
    const a = Math.atan2(-SUN.z, -SUN.x) - 0.34 + (t / TURN) * Math.PI * 2, tall = this.cam.aspect < 1
    cam.position.set(CENTER.x + Math.cos(a) * RADIUS, 33 + 7 * Math.sin(t * 0.045), CENTER.z + Math.sin(a) * RADIUS); _p.copy(CENTER); _p.y += tall ? 0 : 5 + 2 * Math.sin(t * 0.06); cam.lookAt(_p); cam.updateMatrixWorld()
    cam.matrixWorld.extractBasis(_r, _u, _f); _f.negate(); this.eye.value.copy(cam.position)

    const { bird } = this, way = Math.atan2(-Math.sin(a), Math.cos(a)) + 0.75 + 0.22 * Math.sin(t * 0.31)
    bird.roll = 0.3 * Math.sin(t * 0.31 + 1.2); bird.pitch = 0.1 * Math.sin(t * 0.43); bird.yaw = way; bird.effort = 0.25 + 0.25 * Math.sin(t * 0.37)
    _p.copy(cam.position).addScaledVector(_f, tall ? 3.6 : 2.7).addScaledVector(_r, (tall ? 0.28 : 1.0) + 0.16 * Math.sin(t * 0.23)).addScaledVector(_u, (tall ? -0.2 : -0.08) + 0.1 * Math.sin(t * 0.37))
    const lit = !renderer.shadowMap.needsUpdate; pigeon.root.visible = lit; pigeon.update(dt, bird as unknown as Bird, _p)

    this.film.render(scene, cam, SUN, t)
  }

  dispose() {
    this.stop(); this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.geometry) { m.geometry.dispose(); (m.material as THREE.Material).dispose() } })
    this.film.dispose()
  }
}

/** Cielo de amanecer. Deja el alfa en cero: así se sabe qué es cielo a la hora de sacar los rayos. */
const DAWN = `varying vec3 d;uniform float t;uniform vec3 sun;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*n(p);p=p*2.03+7.1;a*=.5;}return s;}
void main(){vec3 v=normalize(d);float y=max(v.y,0.),s=max(dot(v,sun),0.);
vec3 c=mix(vec3(.30,.38,.49),vec3(.045,.10,.22),pow(y,.5));c+=vec3(1.,.52,.22)*pow(s,5.)*.42*(1.-y);
float az=atan(v.z,v.x);for(int i=0;i<3;i++){float q=float(i);vec2 u=vec2(cos(az),sin(az))*(2.2+q*1.3)+q*9.;float r=(.115-q*.036)*(.35+fbm(u)*1.25)*(.75+.25*sin(az*2.+q));vec3 m=mix(vec3(.23,.31,.42),vec3(.15,.21,.29),q*.5)+vec3(.8,.42,.2)*pow(s,7.)*.32;c=mix(c,m,smoothstep(.0025,-.0005,v.y-r)*.92);}
if(v.y>.04){vec2 p=v.xz/(v.y+.14)*vec2(1.0,1.35)+t*.006;float k=smoothstep(.42,.8,fbm(p)),l=smoothstep(.35,.95,fbm(p+sun.xz*.16));vec3 w=mix(vec3(.62,.60,.62),vec3(.14,.19,.28),l)+vec3(1.3,.62,.26)*pow(s,3.)*.75;c=mix(c,w,k*.8*smoothstep(.04,.26,v.y));}
c=mix(c,vec3(.291,.376,.491)+vec3(.5,.3,.14)*pow(s,6.)*.5,exp(-y*17.)*.96);
c+=vec3(1.,.78,.5)*(pow(s,1400.)*14.+pow(s,60.)*.7);
gl_FragColor=vec4(c,0.);}`
const MOTE = `uniform float t;uniform vec3 eye;uniform vec3 sun;uniform float px;varying float a;
void main(){float i=fract(position.x*7.13+position.z*3.7);vec3 p=position+vec3(sin(t*.21+i*30.)*.8+t*.22,sin(t*.17+i*50.)*.5-t*.05,cos(t*.19+i*40.)*.8);
p=mod(p-eye,${BOX.toFixed(1)})-${(BOX / 2).toFixed(1)};float l=length(p);vec3 w=p+eye;
a=smoothstep(8.,3.,l)*smoothstep(.6,1.6,l)*(.12+.88*pow(max(dot(p/l,sun),0.),3.))*(.35+.65*sin(t*(.5+i)+i*60.)*sin(t*.3+i*9.))*.55;a=max(a,0.);
gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);gl_PointSize=px*(9.+22.*i*i)/max(l,1.)*2.2;}`
const FLOCK = `attribute vec3 who;uniform float t;uniform vec3 mid;
void main(){float g=step(.62,who.y),q=t*(.16+g*.05)+who.x*(1.5+g*.9)+g*2.6,r=30.+g*26.+who.z*15.,b=q+1.5708;
vec3 c=mid+vec3(cos(q)*r,(who.y-.5)*13.+sin(t*.4+who.z*20.)*1.6+g*7.,sin(q)*r*.85);
float f=sin(t*(9.+who.z*3.)+who.x*80.)*smoothstep(-.35,.45,sin(t*.7+who.y*31.));
vec3 p=vec3(position.x,position.y*(f*.42+.1),position.z);vec2 z=vec2(cos(b),sin(b));
gl_Position=projectionMatrix*viewMatrix*vec4(c+vec3(z.x*p.z-z.y*p.x,p.y,z.y*p.z+z.x*p.x),1.);}`
