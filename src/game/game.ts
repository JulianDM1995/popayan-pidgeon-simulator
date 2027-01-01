import * as THREE from 'three'
import { Bird } from './bird'
import { BIRD, CAMERA, plaza } from './config'
import { Dusk, WEST, type Light } from './dusk'
import { Follow } from './follow'
import { Input, type Intent } from './input'
import { LANDMARKS, Landmarks, type CustomPin, type Labels, type NavDest, type View } from './landmarks'
import { Aim } from './aim'
import { Intro } from './intro'
import { Lessons } from './lessons'
import { Minimap } from './minimap'
import { Pigeon } from './pigeon'
import { Poop, type Splat } from './poop'
import { Sound } from './sound'
import { Statue } from './statue'
import { Trail } from './trail'
import { World, type Hit, type Version } from './world'

export type Hud = { speed: number; height: number; poops: number; condor?: string; controls?: Intent }
const STEP = 1 / 60
/** Entrega al motor los lienzos y letreros que él mismo pinta en cada cuadro. */
export type Mount = (what: 'landmarks' | 'minimap', el: HTMLElement | null) => void

export class Game {
  renderer: THREE.WebGLRenderer; scene = new THREE.Scene(); world = new World(); bird = new Bird(this.world); pigeon = new Pigeon(); follow: Follow; input: Input; sound = new Sound(); minimap = new Minimap(); landmarks = new Landmarks(); lessons: Lessons; poop = new Poop()
  statue = new Statue(this.world); trail = new Trail()
  /** Belalcázar terminó de caer. */
  onTopple?: () => void
  /** Avisa cada vez que una cae en algo. */
  onSplat?: (s: Splat, visited: number) => void
  /** Sitios de interés, en el aire y en el minimapa. */
  labels: Labels = 'nombres'
  /** El sitio o pin propio al que se va. */
  dest: NavDest = null
  /** Pines propios colocados en el mapa de calles. */
  customPins: CustomPin[] = []
  onArrive?: () => void
  playing = false
  /** Un menú opaco tapa la escena: no hay para qué pintarla. */
  covered = false
  /** Se está en la portada: la ciudad gira detrás del título. */
  menu = false
  /** La luz de la ciudad mientras se vuela. */
  light: Light = 'dia'
  private below: Hit = { point: new THREE.Vector3(), normal: new THREE.Vector3(), distance: 0 }
  private sun = new THREE.DirectionalLight(0xfff0d8, 2.5); private sunDir = new THREE.Vector3(...plaza(-0.5, 0.75, 0.85)).normalize()
  private sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>; private hemi = new THREE.HemisphereLight(0xdcecff, 0x9c8f7c, 1.75); private intro: Intro; private dusk: Dusk; private marker: THREE.Group; private aim: Aim; private ray = new THREE.Vector3(); private at = new THREE.Vector3(); private near = new THREE.Vector3(); private acc = 0; private last = 0; private raf = 0; private hudAt = 0; private slowFrames = 0; private ro: ResizeObserver; private dead = false

  constructor(private canvas: HTMLCanvasElement, private onHud: (h: Hud) => void, readonly touch: boolean) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, touch ? 1.5 : 1.75))
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.02
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.lessons = new Lessons(touch); this.follow = new Follow(1, touch); this.input = new Input(canvas, { mouse: CAMERA.sens, touch: CAMERA.touchSens })
    // La portada gira sobre la plaza. En vuelo manda la paloma. Las
    // cámaras de recorridos e inspección pueden estar lejos del jugador.
    const gl = this.renderer.getContext()
    const samples = gl.getParameter(gl.SAMPLES) as number
    this.scene.onBeforeRender = (_renderer, _scene, camera) => {
      const center = camera === this.follow.cam ? this.at : this.menu && !this.playing ? this.sun.target.position : camera.position
      const radius = this.world.updateDetail(center, this.renderer.getRenderTarget()?.samples ?? samples)
      const statue = this.statue
      statue.group.visible = statue.state !== 'ausente' && statue.group.position.distanceTo(center) <= radius
    }
    this.scene.fog = new THREE.FogExp2(0xb9cedf, 0.00105)
    this.scene.add(this.hemi, this.sun, this.sun.target, this.world.group, this.pigeon.root, this.poop.group, this.statue.group)
    this.sun.castShadow = true; this.sun.shadow.mapSize.setScalar(touch ? 1024 : 2048); const c = this.sun.shadow.camera; c.left = c.bottom = -38; c.right = c.top = 38; c.near = 1; c.far = 260; this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.04
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(2600, 32, 20), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { t: { value: 0 }, sun: { value: this.sunDir } }, vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: SKY })); this.sky.renderOrder = -1; this.sky.frustumCulled = false; this.scene.add(this.sky)
    // El valle va detrás de ambas capas, incluso donde el escaneo usa una profundidad desplazada.
    const valley = new THREE.Mesh(new THREE.CircleGeometry(3000, 48).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x6f7f56, depthWrite: false })); valley.renderOrder = -0.5; valley.position.set(340, -24, -70); this.scene.add(valley)
    this.marker = new THREE.Group(); this.aim = new Aim(); this.scene.add(this.aim.group); const mm = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthTest: false }), edge = new THREE.MeshBasicMaterial({ color: 0x1b222c, transparent: true, opacity: 0.5, depthTest: false }), rim = new THREE.Mesh(new THREE.RingGeometry(0.155, 0.215, 48), edge); rim.renderOrder = 4; this.marker.add(rim, new THREE.Mesh(new THREE.RingGeometry(0.17, 0.2, 48), mm), new THREE.Mesh(new THREE.CircleGeometry(0.035, 20), mm)); this.marker.renderOrder = 5; this.marker.visible = false; this.scene.add(this.marker)
    this.intro = new Intro({ renderer: this.renderer, scene: this.scene, sun: this.sun, hemi: this.hemi, sky: this.sky, pigeon: this.pigeon }, touch)
    this.dusk = new Dusk({ renderer: this.renderer, scene: this.scene, sun: this.sun, hemi: this.hemi, sky: this.sky, pigeon: this.pigeon.root }, touch)
    this.pigeon.onFlap = (f) => this.playing && this.sound.flap(f, this.pigeon.wide)
    this.poop.onSplat = (s) => { this.sound.splat(s.far); this.onSplat?.(s, this.poop.places.size) }
    this.poop.onStatue = (vel, stain) => this.statue.topple(vel, stain); this.poop.atFeet = (p) => this.statue.atFeet(p)
    this.statue.onHit = (heavy) => this.sound.crash(heavy, this.statue.group.position.distanceTo(this.at))
    this.statue.onDown = () => this.onTopple?.()
    this.follow.yaw = this.bird.yaw; this.at.copy(this.bird.pos)
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(canvas.parentElement ?? canvas); this.resize()
  }

  private get big() { return !this.touch && ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) >= 8 && this.renderer.capabilities.maxTextureSize >= 8192 }

  /** Cambia entre el mapa mejorado y el escaneo original, sin mover a la paloma si donde está sigue habiendo aire. */
  async setVersion(version: Version, progress: (f: number, m: string) => void) {
    if (version === this.world.version) return
    await this.world.show(version, this.renderer, this.big, progress)
    if (this.dead) return
    this.trail.send(); this.statue.reset(version === 'mejorado'); this.pigeon.flight?.cancel(); this.poop.clear(); this.bird.rehome(); this.follow.yaw = this.bird.yaw; this.landmarks.measure(this.world)
  }

  async load(version: Version, progress: (f: number, m: string) => void, withCondor = false) {
    // Si la estatua no llega, el pedestal queda vacío, como está hoy.
    const bird = this.pigeon.load(withCondor), statue = this.statue.load().catch(() => {})
    await Promise.all([this.world.show(version, this.renderer, this.big, progress), bird, statue])
    if (this.dead) return
    this.statue.reset(version === 'mejorado')
    this.bird.reset(); this.at.copy(this.bird.pos); this.follow.yaw = this.bird.yaw; this.follow.pitch = -0.14
    this.landmarks.measure(this.world); this.last = performance.now(); this.loop()
  }

  /** Solo al iniciar una partida elegida con el enlace de vuelo. Respeta un destino seleccionado en el mapa. */
  startCondorFlight(fromMorro: boolean) {
    if (fromMorro) this.teleportTo(739.9, -348.8, [739.9, 64, -348.8, 721, 58, -340])
    this.pigeon.selectCondor(true)
    // Desde el primer cuadro, encuadra las alas enteras y apunta hacia el rumbo de salida.
    this.pigeon.root.rotation.set(0, this.bird.yaw, 0)
    this.follow.update(1, this.at, this.bird, this.world, this.pigeon.wide)
  }

  /** Lleva la paloma al instante a un sitio o pin guardado. */
  teleportTo(x: number, z: number, view?: View) {
    this.pigeon.flight?.cancel()
    const { pitch } = this.bird.teleportTo(x, z, view ?? LANDMARKS.find((l) => l.x === x && l.z === z)?.view)
    this.follow.yaw = this.bird.yaw; this.follow.pitch = pitch
    this.at.copy(this.bird.pos)
    this.follow.update(1, this.at, this.bird, this.world, this.pigeon.wide)
    this.redrawMinimap()
  }

  /** Redibuja el minimapa de inmediato (útil en pausa o tras tocar un pin). */
  redrawMinimap() {
    this.minimap.draw(0, this.at, this.follow.yaw, this.bird.yaw, this.bird.speed, this.bird.hasSpot ? this.bird.spot.point : null, this.labels !== 'nada', this.poop.places, this.dest, this.customPins)
  }

  mount: Mount = (what, el) => {
    if (what === 'landmarks') this.landmarks.attach(el)
    else {
      this.minimap.attach(el as HTMLCanvasElement | null)
      if (el) this.redrawMinimap()
    }
  }

  play() { this.playing = true; this.input.clear(); this.input.enabled = true; this.sound.setLow(false); this.sound.start() }
  pause() { this.pigeon.flight?.stopImpulse(); this.playing = false; this.input.enabled = false; this.input.clear(); this.sound.update(0); this.sound.setLow(true); this.trail.send() }

  private resize() {
    const p = this.canvas.parentElement; const w = p?.clientWidth || innerWidth, h = p?.clientHeight || innerHeight
    this.renderer.setSize(w, h, false); this.follow.cam.aspect = w / h; this.follow.viewportHeight = h
    if (this.touch) {
      // En celular desplazamos el eje óptico hacia arriba para que tanto la paloma como el suelo queden más arriba, lejos de los pulgares
      const shiftY = Math.round(h * (h > w ? 0.13 : 0.085))
      this.follow.cam.setViewOffset(w, h, 0, shiftY, w, h)
    } else {
      this.follow.cam.clearViewOffset()
    }
    this.follow.cam.updateProjectionMatrix()
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop)
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000); this.last = now
    this.frame(dt); this.adapt(dt)
  }

  /** Si el equipo no alcanza, primero se van los efectos del atardecer y después baja la resolución. */
  private adapt(dt: number) {
    if (!this.playing || dt >= 0.1) return
    this.slowFrames = dt > 0.026 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 0.5)
    if (this.slowFrames > 90 && this.dusk.on && this.dusk.film.rich) { this.dusk.film.rich = false; this.slowFrames = 0; return }
    const r = this.renderer.getPixelRatio(); if (this.slowFrames > 90 && r > 0.75) { this.renderer.setPixelRatio(Math.max(0.75, r * 0.8)); this.resize(); this.slowFrames = 0 }
  }

  /** Con el dedo se toca directamente el techo; si se tocó junto al círculo, vale el círculo. */
  private tapped() {
    const t = this.input.tap, { bird, follow } = this; if (!t) return
    this.input.tap = null
    const r = this.canvas.getBoundingClientRect(), x = ((t.x - r.left) / r.width) * 2 - 1, y = 1 - ((t.y - r.top) / r.height) * 2
    if (bird.hasSpot) { const v = this.near.copy(bird.spot.point).project(follow.cam); if (v.z < 1 && Math.hypot((v.x - x) * r.width, (v.y - y) * r.height) / 2 < 44) { bird.lock(); this.locked(); return } }
    this.ray.set(x, y, 0.5).unproject(follow.cam).sub(follow.cam.position).normalize()
    const ground = bird.mode === 'suelo'
    if (!bird.find(follow.cam.position, this.ray, BIRD.tapRange)) return
    bird.lock(); if (ground) this.sound.flap(1, this.pigeon.wide); this.locked()
  }
  private locked() { this.aim.start(); this.sound.lock(); if (this.touch) navigator.vibrate?.(14) }

  /** Un cuadro completo. Público para poder avanzar el juego a mano en pruebas. */
  frame(dt: number) {
    if (this.dusk.on !== (this.light === 'tarde')) { this.intro.stop(); this.dusk.set(this.light === 'tarde') }
    this.world.castScan(this.dusk.on && (this.playing || !this.menu))
    if (this.menu && !this.playing) { this.statue.draw(0, this.follow.cam); this.dusk.rest(); this.intro.render(dt); return }
    this.intro.stop()
    const i = this.input.read(dt), { bird, follow } = this
    let pooped = false
    if (this.playing) {
      // Mirar, volar o posarse devuelve el control de la cámara inmediatamente.
      this.tapped(); const free = bird.mode !== 'posandose' || i.perch; follow.look(i); if (this.acc + dt >= STEP) { this.input.consume(); if (i.coo) this.sound.coo(); if (i.poop && this.poop.drop(bird)) { pooped = true; this.pigeon.poop(); this.sound.squirt() } }
      this.acc += dt
      const back = i.reset && this.acc >= STEP
      while (this.acc >= STEP) {
        const condor = this.pigeon.flight
        // Con el cóndor, E busca el techo de abajo si la mira está en el horizonte.
        if (condor && i.perch && !bird.hasSpot && bird.mode !== 'suelo') bird.hasSpot = bird.find(bird.pos, DOWN, 500)
        const controls = condor ? condor.steer(STEP, i, bird, follow) : i
        bird.step(STEP, controls, follow.yaw, condor ? 0 : follow.pitch)
        this.poop.step(STEP, this.world); this.statue.step(STEP); this.trail.step(STEP, bird)
        this.acc -= STEP; i.perch = i.reset = false
        if (bird.event === 'despegar') this.sound.flap(1, this.pigeon.wide)
      }
      if (back) { follow.yaw = bird.yaw; follow.pitch = 0.04 }
      if (free && bird.mode === 'posandose') this.locked()
      this.lessons.update(dt, i, bird, pooped)
      if (this.dest !== null) {
        if (this.dest.kind === 'site') {
          const p = LANDMARKS[this.dest.index]
          if (p && this.poop.places.has(p.name) && Math.hypot(p.x - bird.pos.x, p.z - bird.pos.z) < 22) { this.dest = null; this.onArrive?.() }
        } else {
          const p = this.customPins.find((c) => c.id === this.dest?.kind && false) || this.customPins.find((c) => this.dest?.kind === 'pin' && c.id === this.dest.id)
          if (p && Math.hypot(p.x - bird.pos.x, p.z - bird.pos.z) < 18) { this.dest = null; this.onArrive?.() }
        }
      }
      this.at.lerpVectors(bird.prev, bird.pos, this.acc / STEP)
      follow.update(dt, this.at, bird, this.world, this.pigeon.wide)
      bird.aim(follow.cam.position, follow.dir)
    } else {
      // En pausa todo se queda donde estaba, listo para seguir.
      this.at.lerpVectors(bird.prev, bird.pos, this.acc / STEP); follow.update(0, this.at, bird, this.world, this.pigeon.wide)
    }
    if (this.covered) { this.sound.update(0); return }
    const live = this.playing ? dt : 0
    this.pigeon.update(live, bird, this.at, this.world); this.poop.draw(); this.statue.draw(live, follow.cam)
    this.marker.visible = this.playing && bird.hasSpot && bird.mode !== 'posandose'
    if (bird.hasSpot) { const d = bird.spot.point.distanceTo(follow.cam.position); this.marker.position.copy(bird.spot.point).addScaledVector(bird.spot.normal, 0.02); this.marker.quaternion.setFromUnitVectors(Z, bird.spot.normal); this.marker.scale.setScalar(Math.max(0.6, d * 0.11)) }
    this.aim.update(live, bird.mode === 'posandose', bird.goal, follow.cam)
    const s = 76 / this.sun.shadow.mapSize.x * 8, t = this.sun.target.position; t.set(Math.round(this.at.x / s) * s, Math.round(this.at.y / s) * s, Math.round(this.at.z / s) * s); this.sun.position.copy(t).addScaledVector(this.dusk.on ? WEST : this.sunDir, 130)
    this.sky.position.copy(follow.cam.position); this.sky.material.uniforms.t.value += live
    this.sound.update(this.playing && bird.mode !== 'suelo' ? bird.speed : 0)
    if (this.dusk.on) { this.sky.visible = false; this.dusk.render(live, this.at, follow.cam) } else this.renderer.render(this.scene, follow.cam)
    this.minimap.draw(live, this.at, follow.yaw, bird.yaw, bird.speed, bird.mode === 'posandose' ? bird.goal.point : bird.hasSpot ? bird.spot.point : null, this.labels !== 'nada', this.poop.places, this.dest, this.customPins)
    if (this.playing) this.landmarks.draw(follow.cam, this.at, this.labels, this.poop.places, this.dest, this.customPins)
    const now = performance.now(); if (this.playing && now - this.hudAt > 100) { this.hudAt = now; const height = bird.mode === 'suelo' ? 0 : this.world.raycast(bird.pos, DOWN, 500, this.below) ? Math.max(0, this.below.distance - BIRD.radius) : Math.max(0, bird.pos.y)
      this.onHud({ speed: bird.speed * 3.6, height, poops: this.poop.count, condor: this.pigeon.flight?.activity(bird), controls: this.pigeon.wide ? i : undefined }) }
  }

  dispose() { this.dead = true; cancelAnimationFrame(this.raf); this.ro.disconnect(); this.input.dispose(); this.intro.dispose(); this.dusk.dispose(); this.sound.dispose(); this.world.dispose(); this.pigeon.dispose(); this.poop.dispose(); this.statue.dispose(); this.renderer.dispose() }
}
const Z = new THREE.Vector3(0, 0, 1), DOWN = new THREE.Vector3(0, -1, 0)

const SKY = `varying vec3 d;uniform float t;uniform vec3 sun;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*n(p);p=p*2.03+7.1;a*=.5;}return s;}
void main(){vec3 v=normalize(d);float y=max(v.y,0.);
vec3 c=mix(vec3(.62,.76,.88),vec3(.13,.32,.64),pow(y,.55));
float az=atan(v.z,v.x);for(int i=0;i<3;i++){float q=float(i);vec2 u=vec2(cos(az),sin(az))*(2.2+q*1.3)+q*9.;float r=(.115-q*.036)*(.35+fbm(u)*1.25)*(.75+.25*sin(az*2.+q));c=mix(c,mix(vec3(.50,.64,.76),vec3(.30,.42,.42),q*.45),smoothstep(.0025,-.0005,v.y-r)*.9);}
float s=max(dot(v,sun),0.);c+=vec3(1.,.85,.6)*(pow(s,900.)*4.+pow(s,8.)*.12);
if(v.y>.13){vec2 p=v.xz/(v.y+.12)*1.15+t*.004;float k=smoothstep(.48,.78,fbm(p));float l=smoothstep(.4,.9,fbm(p+sun.xz*.12));c=mix(c,mix(vec3(1.),vec3(.7,.76,.84),l),k*.88*smoothstep(.13,.34,v.y));}
gl_FragColor=vec4(c,1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`
