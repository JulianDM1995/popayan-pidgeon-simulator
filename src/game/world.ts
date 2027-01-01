import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { MeshBVH } from 'three-mesh-bvh'
import { CityDetail } from './cityDetail'
import { BASE } from './config'
import { load } from './files'

/** `tag`: qué fue lo que tocó, si es algo que reacciona. */
export type Hit = { point: THREE.Vector3; normal: THREE.Vector3; distance: number; tag?: string }
export type Collider = { bvh: MeshBVH; box: THREE.Box3; tag?: string }
/** `mejorado`: calles, plaza y edificios remodelados. `escaneo`: la fotogrametría original, tal cual. */
export type Version = 'mejorado' | 'escaneo'
type Layer = { group: THREE.Group; bounds: THREE.Box3; colliders: Collider[]; detail?: CityDetail }
const FILES: Record<Version, string> = { mejorado: 'popayan.glb?v=47', escaneo: 'escaneo.glb' }, WEIGHT: Record<Version, number> = { mejorado: 54682736, escaneo: 3_703_464 }

const _box = new THREE.Box3(), _p = new THREE.Vector3(), _d = new THREE.Vector3(), _ray = new THREE.Ray(), _v = new THREE.Vector3()
const nextFrame = () => new Promise<void>((r) => setTimeout(r, 0))

/** El mapa: lo que se ve y contra lo que se choca. */
export class World {
  group = new THREE.Group()
  bounds = new THREE.Box3()
  version: Version = 'mejorado'
  /** Lo que se puede mover o quitar: hoy, la estatua del Morro. */
  extra = new Set<Collider>()
  private colliders: Collider[] = []
  private layers: Partial<Record<Version, Layer>> = {}
  private photo: Promise<THREE.Texture> | null = null
  private disposed = false
  private scan?: Promise<THREE.Group>
  distanceDetail = true

  /** Se comparte la descarga con la opción de ver el escaneo original. */
  private original(progress?: (e: ProgressEvent) => void) {
    if (!this.scan) {
      const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
      this.scan = load(`${BASE}/${FILES.escaneo}`, u => loader.loadAsync(u, progress))
        .then(model => model.scene).catch(error => { this.scan = undefined; throw error })
    }
    return this.scan
  }

  updateDetail(center: THREE.Vector3, samples: number) {
    return this.layers[this.version]?.detail?.update(center, this.distanceDetail, samples) ?? Infinity
  }

  /** De día el escaneo no da sombra. Con el sol bajo hace falta: si no, la luz entra por detrás de las casas. */
  private scanCasts = false
  castScan(on: boolean, force = false) {
    if (on === this.scanCasts && !force) return
    this.scanCasts = on
    this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && (m.material as THREE.Material).name === 'Escaneo') m.castShadow = on })
  }

  /** Muestra una versión del mapa. La primera vez la descarga; después el cambio es inmediato. */
  async show(version: Version, renderer: THREE.WebGLRenderer, big: boolean, progress: (f: number, msg: string) => void) {
    const layer = this.layers[version] ?? await this.load(version, renderer, big, progress)
    if (this.disposed) return
    this.layers[version] = layer
    this.group.clear(); this.group.add(layer.group); this.castScan(this.scanCasts, true); this.bounds.copy(layer.bounds); this.colliders = layer.colliders; this.version = version
  }

  private async load(version: Version, renderer: THREE.WebGLRenderer, big: boolean, progress: (f: number, msg: string) => void): Promise<Layer> {
    const layer: Layer = { group: new THREE.Group(), bounds: new THREE.Box3(), colliders: [] }
    const part = { map: 0, tex: 0 }
    const report = () => progress(0.75 * (part.map * 0.5 + part.tex * 0.5), 'Trayendo Popayán…')
    const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder)
    this.photo ??= load(`${BASE}/ciudad-${big ? 8 : 4}k.webp`, (u) => new THREE.TextureLoader().loadAsync(u)).catch((e) => { this.photo = null; throw e })
    const onMap = (e: ProgressEvent) => { part.map = Math.min(1, e.loaded / WEIGHT[version]); report() }
    const [scene, tex] = await Promise.all([
      version === 'escaneo' ? this.original(onMap) :
        load(`${BASE}/${FILES.mejorado}`, u => loader.loadAsync(u, onMap)).then(model => model.scene),
      this.photo.then((t) => { part.tex = 1; report(); return t }),
    ])
    tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = false
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
    const city = new THREE.MeshLambertMaterial({ name: 'Escaneo', map: tex, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.22 })
    if (version === 'mejorado') {
      roofs(city)
      const detail = layer.detail = new CityDetail()
      // Es opcional. Si fallan las dos rutas del escaneo se
      // mantiene la ciudad detallada completa, sin bloquear el despegue.
      void this.original().then(original => {
        if (!this.disposed) {
          detail.attach(layer.group, original, tex)
          renderer.shadowMap.needsUpdate = true
        }
      }, () => {})
    }
    scene.updateMatrixWorld(true)
    const meshes: THREE.Mesh[] = []
    scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh) })
    for (const m of meshes) {
      const mat = m.material as THREE.MeshStandardMaterial
      if (mat.name.startsWith('Escaneo')) { mat.dispose(); m.material = city; m.receiveShadow = true }
      else {
        m.castShadow = m.receiveShadow = true
        const name = mat.name
        if (name.startsWith('w_Teja')) mat.side = THREE.DoubleSide
        if (name.startsWith('w_Farol vidrio')) { mat.emissive.setRGB(.5, .45, .33); mat.emissiveIntensity = .22; mat.roughness = .35 }
        if (name === 'w_Farol') {
          mat.emissive.setRGB(0.95, 0.88, 0.68)
          mat.emissiveIntensity = 0.32
        }
        if (/Sillar|Ladrillo (puente|claro)|Piedra (cuneta|sardinel)|_Laja/.test(name)) masonry(mat)
        else if (/Cal|Ladrillo|Laja|Gris|Teja|Terracota|Rojo|Granito|Hormigon|Placa ocre|Pedestal base|Piedra (clara|tallada|portada)/.test(name)) weather(mat)
        if (name.includes('Vidrio oscuro')) curtains(mat)
        if (name.includes('Arena')) parkBricks(mat)
        else if (/Anden/.test(name)) paving(mat)
        if (name.startsWith('w_Escalinata')) weather(mat)
        if (name.startsWith('w_Paso peatonal')) m.visible = false
        if (name.startsWith('w_Asfalto')) asphalt(mat)
        if (/^w_(Pintura|Rampa) /.test(name)) {
          m.castShadow = false
          roadPaint(mat)
        }
        if (name.includes('Empedrado') || name.includes('Guijarro')) riverStones(mat)
        if (name.includes('Losa grande')) bigSlabs(mat)
        if (name.includes('Piso banco')) marble(mat)
        if (name.includes('Muro piedra')) rubble(mat)
        if (name.startsWith('w_Escalinata Empedrado') || name.startsWith('w_Escalinata Muro piedra') || name.startsWith('w_Muro piedra oscuro') || name.startsWith('w_Canto rodado')) hillStone(mat)
        if (name.startsWith('w_Losa monte')) flagstones(mat)
        if (name.startsWith('w_Recebo') || name.startsWith('w_Tierra roja')) gravel(mat)
        if (name === 'w_Adoquin') cobbles(mat)
        if (name.startsWith('w_Prado')) lawn(mat)
        if (name.startsWith('w_Parque deportivo')) sportsSurface(mat)
        if (name === 'w_Follaje') leaves(mat)
        if (name.startsWith('w_Copa ribera')) {
          mat.side = THREE.DoubleSide
          leaves(mat)
        }
        if (name.startsWith('w_Agua rio')) river(mat)
        if (name === 'w_Piso') m.material = ground(mat)
      }
    }
    if (layer.detail && big) {
      const leaf = foliage(tex)
      for (const m of meshes) if (m.material === city) {
        const crown = crowns(m, leaf)
        if (crown) {
          layer.group.add(crown)
          layer.detail.add(crown, new THREE.Box3().setFromObject(crown).expandByScalar(1))
        }
      }
    }
    layer.group.add(scene)
    // Colisiones: geometría en metros y un árbol por bloque, cediendo el hilo entre uno y otro.
    for (let i = 0; i < meshes.length; i++) {
      if (this.disposed) return layer
      const m = meshes[i]
      // La pintura comparte la calzada. Su leve separación solo evita el parpadeo.
      // Los senderos escalonados tienen su propio perfil de circulación
      // entre las huellas y descansos. La esfera sigue el centro de la pisada.
      const materialName = (m.material as THREE.Material).name
      const visualOnly = /^w_(Pintura|Rampa) /.test(materialName) || materialName.startsWith('w_Escalinata')
      const src = m.geometry.attributes.position, pos = new Float32Array(src.count * 3)
      for (let j = 0; j < src.count; j++) { _v.fromBufferAttribute(src, j).applyMatrix4(m.matrixWorld); _v.toArray(pos, j * 3) }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
      if (m.geometry.index) g.setIndex(new THREE.BufferAttribute(new Uint32Array(m.geometry.index.array), 1))
      const bvh = new MeshBVH(g), box = bvh.getBoundingBox(new THREE.Box3())
      layer.detail?.add(m, box, bvh)
      if (!visualOnly) { layer.colliders.push({ bvh, box }); layer.bounds.union(box) }
      progress(0.75 + 0.25 * ((i + 1) / meshes.length), 'Midiendo cornisas para posarse…')
      if (i % 3 === 0) await nextFrame()
    }
    return layer
  }

  private *solid() { yield* this.colliders; yield* this.extra }

  raycast(origin: THREE.Vector3, dir: THREE.Vector3, max: number, out: Hit): boolean {
    _ray.origin.copy(origin); _ray.direction.copy(dir)
    let best = max, found = false
    for (const c of this.solid()) {
      if (!c.box.containsPoint(origin)) { const q = _ray.intersectBox(c.box, _p); if (!q || q.distanceTo(origin) > best) continue }
      const h = c.bvh.raycastFirst(_ray, THREE.DoubleSide, 0, best)
      if (h && h.distance < best) { best = h.distance; out.point.copy(h.point); out.normal.copy(h.face!.normal); out.distance = best; out.tag = c.tag; found = true }
    }
    if (found && out.normal.dot(dir) > 0) out.normal.negate()
    return found
  }

  /** Saca una esfera de todo lo que toque. Devuelve la normal más «piso» que encontró. */
  resolve(center: THREE.Vector3, radius: number, floor: THREE.Vector3): boolean {
    let touched = false; floor.set(0, -1, 0)
    for (const c of this.solid()) {
      _box.min.copy(center).subScalar(radius); _box.max.copy(center).addScalar(radius)
      if (!c.box.intersectsBox(_box)) continue
      c.bvh.shapecast({
        intersectsBounds: (b) => b.distanceToPoint(center) <= radius,
        intersectsTriangle: (t) => {
          t.closestPointToPoint(center, _p); _d.subVectors(center, _p)
          const l = _d.length()
          if (l < radius && l > 1e-7) { _d.divideScalar(l); center.addScaledVector(_d, radius - l); touched = true; if (_d.y > floor.y) floor.copy(_d) }
          return false
        },
      })
    }
    return touched
  }

  dispose() {
    this.disposed = true
    const resources = new Set<{ dispose(): void }>()
    for (const layer of Object.values(this.layers)) layer.group.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return
      const mat = o.material as THREE.MeshStandardMaterial
      resources.add(o.geometry)
      resources.add(mat)
      if (mat.map) resources.add(mat.map)
      if (o instanceof THREE.InstancedMesh) resources.add(o)
    })
    for (const resource of resources) resource.dispose()
    this.scan = undefined
    this.layers = {}
    this.group.clear()
    this.colliders = []
  }
}

/** Manchas y chorreaduras sobre la cal, calculadas en el sombreador: sin texturas que descargar. */
function weather(mat: THREE.MeshStandardMaterial) {
  // La mugre del zócalo se mide desde la plaza; los sitios de más lejos están a otra altura.
  const foot = /crema|blanca|ocre|naranja|Terracota|Rojo|Granito|Pedestal/.test(mat.name) ? '0.' : 'smoothstep(2.1,.2,vW.y+n3(vW*1.6)*1.6)'
  // Solo la cal pintada se descascara. Nada de letras ni rayones: manchas, parches, grietas y el filo del aguacero.
  const estriada = /estriada/.test(mat.name)
  const plaster = /Cal/.test(mat.name) ? `
      { float fw=length(fwidth(vW)), cerca=1.-smoothstep(.012,.11,fw), media=1.-smoothstep(.06,.5,fw);
        vec3 nw=normalize(cross(dFdx(vW),dFdy(vW))); float pared=1.-smoothstep(.25,.5,abs(nw.y));
        float mapa=n3(vW*.9+31.)*.55+n3(vW*3.3)*.30+n3(vW*11.)*.15+foot*.05, piel=smoothstep(.800,.812,mapa)*pared, orilla=smoothstep(.780,.800,mapa)*pared-piel;
        vec3 pa=diffuseColor.rgb*mix(vec3(.90,.86,.78),vec3(.80,.72,.60),smoothstep(.82,.88,mapa))*(.92+.16*n3(vW*26.));
        diffuseColor.rgb=mix(diffuseColor.rgb,pa,piel*media*.85); diffuseColor.rgb*=1.-.08*orilla*media;
        float llana=n3(vW*vec3(5.,3.2,5.)), o=n3(vW*vec3(5.,3.2,5.)+vec3(0.,.22,0.)); diffuseColor.rgb*=1.+clamp((llana-o)*.30,-.07,.07)*cerca*pared;
        diffuseColor.rgb*=1.-.10*(n3(vW*47.)-.35)*cerca*pared; }` : ''
  // Las casas del centro. Va en la clave: si no, dos cales comparten programa y gana la que compile primero.
  const bright = /_Cal( blanca| blanca casco| estriada)?$/.test(mat.name.replace(/\.\d+$/, ''))
  mat.customProgramCacheKey = () => 'cal' + foot + !!plaster + bright + estriada
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=(modelMatrix*vec4(position,1.)).xyz;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vW;
      float h3(vec3 p){p=fract(p*.3183+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
      float n3(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
        return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1)),f.x),f.y),f.z);}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      float big=n3(vW*.55)*.6+n3(vW*2.1)*.4, run=n3(vec3(vW.x*4.,vW.y*.3,vW.z*4.)), fine=n3(vW*14.);
      float foot=${foot};
      diffuseColor.rgb*=mix(1.,${/Cal/.test(mat.name) ? '.95' : '.86'},smoothstep(.35,.8,big))*mix(1.,${/Cal/.test(mat.name) ? '.95' : '.87'},smoothstep(.55,.9,run))*(.96+.07*fine);
      diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.72,.65,.56),foot*${/Cal/.test(mat.name) ? '.16' : '.7'});${plaster}${estriada ? `
      { vec3 nr=normalize(cross(dFdx(vW),dFdy(vW))); vec2 tr=normalize(vec2(-nr.z,nr.x)+1e-5); float u=dot(vW.xz,tr)/.17, fu=fwidth(u); diffuseColor.rgb*=1.-.13*smoothstep(.30,.5,abs(fract(u)-.5))*(1.-smoothstep(.15,.6,fu))*(1.-smoothstep(.3,.6,abs(nr.y))); }` : ''}`)
    // La cal blanca a la sombra sigue viéndose blanca: devuelve la luz de la calle y del cielo.
    if (bright) s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n      totalEmissiveRadiance+=diffuseColor.rgb*hemisphereLights[0].skyColor*(.155+.16*smoothstep(-.3,-.9,normalize(cross(dFdx(vW),dFdy(vW))).y))*smoothstep(.25,.6,diffuseColor.g);')
  }
}

const NOISE = `
      varying vec3 vW;
      float h2(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
      float n2(vec2 x){vec2 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1)),f.x),f.y);}`
/** Calzada peatonal del Parque Caldas: adoquín gris de fachada a fachada, trabado. Deja en `slab` el color y cuánto cubre. */
const SLABS = (cover: string) => `
        vec2 pq=mat2(.9455,.3256,-.3256,.9455)*vec2(vW.x,-vW.z), pc=abs(pq-vec2(43.8,60.8)); float pz=(${cover})*step(pc.x,57.)*step(pc.y,58.5);
        if(pz>0.){
          // Hiladas de 20 y 28 cm con piezas de largo distinto, como en IMG_7443 y 7529 (1-ene-2027).
          float ht=pq.y/.56, hb=floor(ht), hf=(ht-hb)*.56, hi=step(.165,hf)+step(.33,hf), hh=hi>1.5?.23:.165, hy=hf-hi*.165, hl=hi>1.5?.38:.42, id=hb*3.+hi;
          float hx=pq.x/hl+h2(vec2(id,3.))*.55+.5*mod(id,2.), hc=floor(hx), fw=max(fwidth(pq.x),fwidth(pq.y)), lejos=smoothstep(.05,.22,fw); vec2 e=vec2(min(hx-hc,1.-hx+hc)*hl,min(hy,hh-hy));
          float junta=mix(1.-smoothstep((.002+fw*.3),.008+fw,min(e.x,e.y)),.10,lejos), tono=mix(.80+.22*h2(vec2(hc,id)),.91,lejos)*(.84+.24*n2(pq*.22)+.08*n2(pq*1.3))*(.93+.13*n2(pq*31.)*(1.-lejos));
          vec3 piedra=mix(vec3(.158,.157,.152),vec3(.170,.147,.122),clamp(n2(pq*.13+9.)*.75+mix(.5*h2(vec2(hc,id)+5.),.25,lejos)-.12,0.,1.));
          slab=vec4(piedra*tono*(1.-.46*junta),pz*.96); diffuseColor.rgb=mix(diffuseColor.rgb,slab.rgb,slab.a);
        }`
const vertexWorld = (v: string) => v.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=(modelMatrix*vec4(position,1.)).xyz;')

/** Sillares de cantera o hiladas de ladrillo, según el material, siguiendo la cara del muro. */
function masonry(mat: THREE.MeshStandardMaterial) {
  const brick = mat.name.includes('Ladrillo'), cordon = /cuneta|sardinel/.test(mat.name), piso = cordon || mat.name.includes('_Laja'), size = brick ? 'vec2(.38,.115)' : cordon ? 'vec2(.74,9.)' : piso ? 'vec2(.66,.46)' : 'vec2(.78,.4)'
  mat.customProgramCacheKey = () => 'muro' + size + piso + /cuneta/.test(mat.name)
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec3 nw=normalize(cross(dFdx(vW),dFdy(vW))); vec2 t2=normalize(vec2(-nw.z,nw.x)+1e-5);
      // El muro gira por tramos rectos: con el ángulo redondeado a 1/8 de vuelta la junta no tiembla.
      float an=floor(atan(t2.y,t2.x)*8./3.14159+.5)*3.14159/8.; vec2 q=vec2(dot(vW.xz,vec2(cos(an),sin(an))),vW.y), sz=${size}, c=q/sz; ${/cuneta/.test(mat.name) ? 'c.x+=h2(vec2(floor(vW.y*6.3),3.));' : 'c.x+=.5*mod(floor(c.y),2.);'}
      vec2 e=min(fract(c),1.-fract(c))*sz; float far=clamp(max(fwidth(q.x),fwidth(q.y))/sz.y*2.2,0.,1.), wall=smoothstep(.75,.5,abs(nw.y));
      float joint=mix(1.-smoothstep(.003,${brick ? '.012' : '.018'},min(e.x,e.y)),.06,far)*wall;
      diffuseColor.rgb*=mix(.74+.5*h2(floor(c)),1.,max(far*.75,1.-wall))*(.82+.34*n2(q*1.3))*(.9+.18*n2(q*11.)); diffuseColor.rgb*=1.-.42*joint;${piso ? `
      // La misma piedra acostada: huellas, rampas y tapas de sardinel, en losas trabadas al hilo de la calle.
      vec2 h=mat2(.9455,.3256,-.3256,.9455)*vec2(vW.x,-vW.z), hs=vec2(.74,.37), hc=h/hs; hc.x+=.5*mod(floor(hc.y),2.); vec2 he=min(fract(hc),1.-fract(hc))*hs; float hw=max(fwidth(h.x),fwidth(h.y)), hf=smoothstep(.06,.3,hw);
      diffuseColor.rgb*=mix(1.,mix(.80+.34*h2(floor(hc)+7.),.97,hf)*(.90+.18*n2(h*17.)*(1.-hf))*(1.-.5*mix(1.-smoothstep(.004+hw*.3,.011+hw,min(he.x,he.y)),.08,hf)),1.-wall);` : ''}`)
  }
}

/** Hileras de teja sobre los techos del escaneo y grano en el follaje: la foto pone el color y esto, el detalle que ella no alcanza. */
function roofs(mat: THREE.MeshLambertMaterial) {
  mat.customProgramCacheKey = () => 'escaneo-techos'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader).replace('varying vec3 vW;', 'attribute vec4 color;\nvarying vec3 vW;\nvarying vec3 vG;\nvarying vec2 vK;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG=mat3(modelMatrix)*normal;\nvK=color.rg;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}
      varying vec3 vG;
      varying vec2 vK;${GRASS}
      vec3 det=vec3(1.); vec4 slab=vec4(0.);`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec3 g=normalize(vG), k=diffuseColor.rgb; float l=max(dot(k,vec3(.3,.6,.1)),.001);
        // La cuadrícula de la ciudad gira 19°: las aguas de los techos miran a uno de sus cuatro lados.
        mat2 R=mat2(.9455,.3256,-.3256,.9455); vec2 q=R*vec2(vW.x,-vW.z), d=R*vec2(g.x,-g.z); bool a=abs(d.x)>abs(d.y);
        vec2 c=(a?q.yx:q)/vec2(.4,.46); float w=max(fwidth(q.x),fwidth(q.y))/.4, near=1.-smoothstep(.18,.6,w), v=h2(floor(c));
        float rg=k.r/max(k.g,.001), gb=k.g/max(k.b,.001);      // el follaje seco es tan pardo como la teja, pero con menos azul
        float warm=smoothstep(1.12,1.4,k.r/max(k.b,.001))*smoothstep(1.04,1.16,rg)*(1.-smoothstep(1.55,2.1,gb)*smoothstep(1.7,1.35,rg)), up=smoothstep(.42,.6,abs(g.y))*smoothstep(1.,.985,abs(g.y));
        float roof=warm*up*vK.x*smoothstep(.5,.3,l), rib=.5-.5*cos(6.2832*c.x), row=fract(c.y);
        float t=(.52+.62*rib)*(.86+.3*v)*(1.-.3*smoothstep(.86,1.,row));
        det=mix(det,vec3(1.04,.98,.93)*mix(.96,t,near)*(.86+.28*n2(q*.9)),roof);
        float leaf=max(smoothstep(1.02,1.18,1./max(rg,.001)),smoothstep(1.55,2.1,gb)*smoothstep(1.7,1.35,rg))*(1.-roof), nl=1.-smoothstep(.25,1.2,w);
        det*=mix(1.,.62+.5*n2(vW.xz*3.1+vW.y*2.3)+.3*n2(vW.zy*8.3+vW.x*5.),leaf*nl);
        // A ras de calle solo el grano del pavimento, visto de cerca.
        det*=mix(1.,.86+.17*n2(vW.xz*6.)+.11*n2(vW.xz*23.),vK.y*(1.-smoothstep(.12,.5,w)));
        diffuseColor.rgb*=det;
        // Ladera del Morro: la foto aérea salió borrosa y amarillenta; en las fotos del 31-dic el pasto es verde, corto y con calvas de tierra.
        vec2 mo=(vec2(vW.x,-vW.z)-vec2(788.,330.))/vec2(96.,74.); float loma=(1.-smoothstep(.72,1.,dot(mo,mo)))*smoothstep(.45,.7,abs(g.y))*smoothstep(38.,41.,vW.y)*smoothstep(.10,.22,l);
        if(loma>0.){ float claro=clamp(l*2.1,.55,1.35), calva=smoothstep(.62,.80,n2(vW.xz*.23+5.)*.7+n2(vW.xz*1.3)*.3);
          vec3 pasto=mix(vec3(.110,.215,.040),vec3(.205,.275,.070),n2(vW.xz*.11)*.7+n2(vW.xz*.6)*.3); pasto=mix(grassAt(pasto)*1.25,vec3(.235,.175,.105)*(.7+.6*n2(vW.xz*9.)),calva*.42);
          diffuseColor.rgb=mix(diffuseColor.rgb,pasto*claro,loma*.82); }
        ${SLABS('max(vK.y*smoothstep(.9,.97,abs(g.y)),smoothstep(1.9,1.4,vW.y)*smoothstep(.55,.8,abs(g.y)))')}
      }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance=mix(totalEmissiveRadiance*det,slab.rgb*.22,slab.a);')
  }
}

const SHELLS = 5
/** Capas de hojas sobre las copas de un bloque del escaneo. El mapa marca en el azul del vértice qué es árbol. No cuentan para los choques. */
function crowns(block: THREE.Mesh, leaf: THREE.Material): THREE.InstancedMesh | null {
  const from = block.geometry, mark = from.attributes.color, index = from.index; if (!mark || !index) return null
  const keep: number[] = []
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2)
    if (mark.getZ(a) + mark.getZ(b) + mark.getZ(c) > 1.5) keep.push(a, b, c)
  }
  if (!keep.length) return null
  const g = new THREE.BufferGeometry(); for (const k of ['position', 'normal', 'uv', 'color']) g.setAttribute(k, from.attributes[k])
  g.setIndex(keep)
  const m = new THREE.InstancedMesh(g, leaf, SHELLS), I = new THREE.Matrix4()
  for (let i = 0; i < SHELLS; i++) m.setMatrixAt(i, I)
  m.applyMatrix4(block.matrixWorld); m.receiveShadow = true; return m
}

function foliage(tex: THREE.Texture) {
  const mat = new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.22 })
  mat.customProgramCacheKey = () => 'copas'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 color;\nvarying vec3 vW;\nvarying vec2 vH;')
      .replace('#include <project_vertex>', `
      // Cada capa se separa de la copa en metros del mundo, sin importar la escala del bloque.
      vec3 gn=normalize(mat3(modelMatrix)*normal); float lay=(float(gl_InstanceID)+1.)/${SHELLS}.;
      vec4 wp=modelMatrix*vec4(transformed,1.); wp.xyz+=gn*lay*.85*color.b; vW=wp.xyz; vH=vec2(lay,color.b);
      vec4 mvPosition=viewMatrix*wp; gl_Position=projectionMatrix*mvPosition;`)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vW; varying vec2 vH; vec3 det=vec3(1.);
      float h3(vec3 p){p=fract(p*vec3(.1031,.1030,.0973));p+=dot(p,p.yxz+33.33);return fract((p.x+p.y)*p.z);}
      float n3(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
        return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1)),f.x),f.y),f.z);}`)
      .replace('#include <map_fragment>', `
      float w=length(fwidth(vW)), n=n3(vW*1.7)*.45+n3(vW*5.3+7.)*.55;
      if(vH.y<.6||w>.55||n<.40+.27*vH.x) discard;
      #include <map_fragment>
      det=vec3(.98,1.,.88)*mix(.72,1.5,vH.x)*(.75+.5*n3(vW*9.)); diffuseColor.rgb*=det;`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance*=det;')
  }
  return mat
}

/** Relleno bajo el escaneo: el color de la calle va en los vértices y recibe la misma luz que la foto. */
function ground(from: THREE.MeshStandardMaterial) {
  from.dispose()
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }); mat.name = 'w_Piso'
  mat.customProgramCacheKey = () => 'relleno'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}\nvec4 slab=vec4(0.);`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      diffuseColor.rgb*=.9+.13*n2(vW.xz*.7)+.07*n2(vW.xz*5.);${SLABS('1.')}`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance=diffuseColor.rgb*.22;')
  }
  return mat
}

/** Grano fino y desgaste del asfalto. Se desvanece a distancia para evitar parpadeos. */
function asphalt(mat: THREE.MeshStandardMaterial) {
  mat.roughness = .96
  mat.customProgramCacheKey = () => 'asfalto'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 p=vW.xz;
      float fw=max(fwidth(p.x),fwidth(p.y));
      float coarse=n2(.34*p)-.5;
      float wear=(n2(p*2.8)-.5)*(1.-smoothstep(.04,.35,fw));
      float grain=(n2(p*43.)-.5)*(1.-smoothstep(.003,.047,fw));
      float flecks=(h2(floor(p*115.))-.5)*(1.-smoothstep(.002,.012,fw));
      diffuseColor.rgb*=.94+.18*coarse+.13*wear+.26*grain+.25*flecks;
      // Remiendos más oscuros, grietas selladas y el canto lavado: la calzada del centro está hecha de parches.
      float cerca=1.-smoothstep(.02,.12,fw), remiendo=smoothstep(.66,.69,n2(p*.13+40.)+.05*n2(p*1.7)); diffuseColor.rgb*=1.-.16*remiendo;
      float gr=abs(n2(p*.31+n2(p*1.9)*.35+90.)-.5), fis=(1.-smoothstep(.0015,.006+fw*.25,gr))*smoothstep(.5,.62,n2(p*.17+15.)); diffuseColor.rgb*=1.-.34*fis*cerca;
      // Calle 5 de la carrera 11 a la 8: placas de concreto con estriado transversal, no asfalto (IMG_7199 a 7275).
      vec2 c5=mat2(.9455,.3256,-.3256,.9455)*vec2(p.x,-p.y); float en5=step(-3.5,c5.y)*step(c5.y,13.)*max(step(-430.,c5.x)*step(c5.x,-318.5),max(step(-309.5,c5.x)*step(c5.x,-222.),step(-207.5,c5.x)*step(c5.x,-121.5)));
      if(en5>0.){
        float fx5=fwidth(c5.x), est=abs(fract(c5.x/.034)-.5)*2., pl=fract(c5.x/4.6)*4.6, ce=abs(c5.y-4.9-(c5.x+300.)*.018);
        vec3 co5=vec3(.262,.252,.232)*(.84+.14*h2(vec2(floor(c5.x/4.6),step(0.,c5.y-4.9-(c5.x+300.)*.018)))+.22*(n2(p*.55)-.5)+.14*(n2(p*5.)-.5)); co5*=1.-.20*est*(1.-smoothstep(.006,.03,fx5));
        co5*=1.-.42*(1.-smoothstep(.006,.014+fx5,min(min(pl,4.6-pl),ce)))*(1.-smoothstep(.05,.3,fx5)); co5*=1.-.22*smoothstep(.62,.80,n2(p*.9+31.)); diffuseColor.rgb=co5;
      }`)
  }
}

/** Vidrios con cortina: cada ventana refleja el cielo distinto y deja ver una tela clara detrás, no un hueco negro (IMG_7529 y 7543). */
function curtains(mat: THREE.MeshStandardMaterial) {
  mat.roughness = .22
  mat.customProgramCacheKey = () => 'vidrio-cortina'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec3 nv=normalize(cross(dFdx(vW),dFdy(vW))); vec2 tv=normalize(vec2(-nv.z,nv.x)+1e-5); float uv5=dot(vW.xz,tv), cv=h2(floor(vec2(uv5/1.9,vW.y/3.2))), lj=smoothstep(.01,.08,fwidth(uv5));
      float tela=step(.38,cv), pliegue=mix(.82+.30*n2(vec2(uv5*17.,cv*40.)),.95,lj), vel=n2(vec2(uv5*1.3,vW.y*.9)+cv*9.);
      diffuseColor.rgb=mix(vec3(.050,.056,.064)+.07*vel,vec3(.235,.240,.245)*pliegue*(.7+.5*vel),tela);`)
  }
}

/** Ladrillo durazno del Parque Caldas, de 26 × 7 cm, con el aparejo de cada sitio: en sardinel contra los bordillos, al hilo del octógono alrededor
 * de Caldas, radial en el aro y a lo largo de cada sendero. La plataforma del monumento lleva ladrillo rojizo en diagonal (IMG_7377 y 7391). */
function parkBricks(mat: THREE.MeshStandardMaterial) {
  mat.roughness = .9
  mat.customProgramCacheKey = () => 'ladrillo-parque'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      { vec2 q=mat2(.9455,.3256,-.3256,.9455)*vec2(vW.x,-vW.z), p=mat2(1.0029,-.0116,-.0205,1.0063)*(q-vec2(43.35,62.325)), ap=abs(p), sg=vec2(p.x<0.?-1.:1.,p.y<0.?-1.:1.);
        float w=max(fwidth(q.x),fwidth(q.y)), a=max(ap.x,ap.y), b=min(ap.x,ap.y), r=length(p), rec=a-4., dia=(a+b-6.25)*.70711, d8=max(rec,dia);
        vec2 eje=ap.x>ap.y?vec2(sg.x,0.):vec2(0.,sg.y), cru=sg*.70711, n=rec>dia?eje:cru, e, u; float sardinel=0.;
        bool tabla=d8<-.05;
        if(tabla){ e=vec2(.70711); u=vec2(dot(p,e),dot(p,vec2(-e.y,e.x))); if(d8>-.50){ e=vec2(-n.y,n.x); u=vec2(-d8-.24,dot(p,e)); sardinel=1.; } }
        else if(d8<.27){ e=vec2(-n.y,n.x); u=vec2(d8,dot(p,e)); sardinel=1.; }
        else if(r<5.85){ e=vec2(-n.y,n.x); u=vec2(dot(p,e),d8); }
        else if(r<6.12){ u=vec2(r-5.85,atan(p.y,p.x)*6.01); sardinel=1.; }
        else { float lado=b, diag=(a-b)*.70711; bool enDiag=diag<1.69; e=enDiag?cru:eje; float fuera=enDiag?diag:b;
          if(!enDiag&&b>1.69){ if(a>31.&&a<34.7) e=vec2(-eje.y,eje.x); else if(abs(r-26.)<1.75) { e=vec2(-p.y,p.x)/r; } }
          u=vec2(dot(p,e),dot(p,vec2(-e.y,e.x))); if(!enDiag&&b>1.69&&a<31.&&abs(r-26.)<1.75) u=vec2(atan(p.y,p.x)*26.,r);
          if(fuera>1.42&&fuera<1.69&&r>7.6&&r<24.2){ u=vec2(fuera-1.42,dot(p,e)); sardinel=1.; } }
        vec2 sz=tabla?vec2(.25,.085):vec2(.26,.072), c=u/sz; c.x+=(1.-sardinel)*.5*mod(floor(c.y),2.);
        vec2 id=floor(c), m=min(fract(c),1.-fract(c))*sz; float far=smoothstep(.012,.075,w), v=h2(id+sardinel*17.), v2=h2(id+41.);
        float junta=mix(1.-smoothstep(.0015+w*.25,.0055+w,min(m.x,m.y)),.13,far), grano=step(.80,h2(floor(q*260.)))*(1.-smoothstep(.0012,.005,w));
        vec3 durazno=mix(mix(vec3(.60,.365,.200),vec3(.66,.425,.255),v),vec3(.50,.235,.115),step(.91,v2)*(1.-far)+.05*far), rojizo=mix(vec3(.245,.120,.080),vec3(.30,.185,.130),v); rojizo=mix(rojizo,vec3(.215,.185,.155),step(.80,v2)*(1.-far)+.15*far);
        vec3 k=tabla?rojizo:durazno; k*=mix(.88+.22*v,1.,far)*(.86+.24*n2(q*.55))*(.93+.13*n2(q*7.)); k*=1.-.38*grano; k*=1.-.62*junta; diffuseColor.rgb=k; }`)
  }
}

/** Andenes y empedrado nuevos, alineados con el parque. */
function paving(mat: THREE.MeshStandardMaterial) {
  const street = mat.name.includes('Anden')
  const slabs = /loseta roja/.test(mat.name) ? 'vec2(.2,.1)' : /losetas/.test(mat.name) ? 'vec2(.6,.4)' : street ? 'vec2(1.5,1.2)' : 'vec2(.3,.24)'
  mat.customProgramCacheKey = () => 'piso' + slabs + mat.name.includes('Anden plaza')
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>${mat.name.includes('Anden plaza') ? `
      { vec4 slab=vec4(0.);${SLABS('1.')} }` : `
      vec2 q=mat2(.9455,.3256,-.3256,.9455)*vec2(vW.x,-vW.z), sz=${slabs}, c=q/sz; c.x+=.5*mod(floor(c.y),2.);
      vec2 e=min(fract(c),1.-fract(c))*sz; float far=clamp(fwidth(c.y)*1.6,0.,1.);
      float joint=mix(1.-smoothstep(.004,.016,min(e.x,e.y)),.06,far);
      diffuseColor.rgb*=mix(.84+.26*h2(floor(c)),.97,far)*(.88+.2*n2(q*.3))*(.94+.1*n2(q*9.)); diffuseColor.rgb*=1.-.5*joint;${street ? `
      float losa=h2(floor(c)+3.), cerca=1.-far; diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.27,.262,.245)*(.8+.4*n2(q*1.7)),step(.80,losa)*.55);
      float mugre=smoothstep(.55,.82,n2(q*.9+7.)*.6+n2(q*5.)*.4); diffuseColor.rgb*=1.-.26*mugre; diffuseColor.rgb*=.93+.14*n2(q*38.)*cerca;
      float raja=(1.-smoothstep(.0015,.009+fwidth(q.x),abs(n2(q*1.3+40.)-.5)))*step(.62,h2(floor(c)+9.)); diffuseColor.rgb*=1.-.45*raja*cerca;
      diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.62,.72,.50),smoothstep(.60,.85,n2(q*2.3+17.))*joint*.9*cerca);` : ''}`}`)
  }
}

/** Altura 0..1 del relieve de la baldosa de los círculos: roseta, aros, hojas en voluta y una palmeta en cada esquina. */
const MEDALLION = `
      float cinta_(float d,float a){return 1.-smoothstep(a*.45,a,abs(d));}
      float medallon(vec2 q){
        float r=length(q), a=atan(q.y,q.x), h=0.;
        h=max(h,cinta_(abs(fract(a*14./6.2831853)-.5)-.30,.16)*step(.10,r)*step(r,.30));
        h=max(h,1.-smoothstep(.07,.10,r));
        h=max(h,max(cinta_(r-.33,.022),max(cinta_(r-.50,.018),max(cinta_(r-.56,.016),max(cinta_(r-.84,.020),cinta_(r-.91,.022))))));
        float s1=a*10.; h=max(h,cinta_(r-.415-.045*sin(s1),.024)*step(.34,r)*step(r,.50));
        float s2=a*9.; h=max(h,cinta_(r-.70-.085*sin(s2),.030)*step(.57,r)*step(r,.84));
        h=max(h,cinta_(r-.70-.060*sin(s2*2.+1.6),.026)*step(.57,r)*step(r,.84)*.85);
        vec2 c=1.-abs(q); float rc=length(c), ac=atan(c.y,c.x);
        if(r>.93){ h=max(h,cinta_(rc-.16-.15*abs(sin(ac*2.)),.030)); h=max(h,cinta_(rc-.33-.07*sin(ac*8.),.026)); h=max(h,1.-smoothstep(.05,.075,rc)); h=max(h,cinta_(abs(c.x-c.y)-.05*sin(rc*16.),.022)*step(rc,.42)); }
        return h;
      }`
/**
 * Adoquín en abanico de los senderos del Parque Caldas: cada baldosa trae un cuarto de círculo y cuatro lo completan.
 * El color del vértice no es color: rojo y verde dicen el punto del paño, y el azul, cuántas baldosas tiene a lo largo y a lo ancho.
 */
function cobbles(mat: THREE.MeshStandardMaterial) {
  // Adoquín y ladrillo se recortan por la misma arista en el modelo.
  mat.roughness = .94
  mat.customProgramCacheKey = () => 'adoquin'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}${MEDALLION}`)
      .replace('#include <color_fragment>', `
      // Azul: 64·tipo + 8·(columnas-1) + filas-1. Tipo 0 abanico, 1 medallón en relieve, 2 ladrillo en sardinel.
      float cod=floor(vColor.b*255.+.5), tipo=floor(cod/64.), cd=mod(cod,64.); vec2 nt=vec2(floor(cd/8.)+1.,mod(cd,8.)+1.), t=vColor.rg*nt;
      float w=max(fwidth(t.x),fwidth(t.y)), far=smoothstep(.05,.22,w);
      if(tipo<.5){
      // Las cuatro baldosas comparten el centro (1,1) de cada paño de 2 × 2.
      vec2 q=abs(mod(t,2.)-1.);
      float r=length(q)*6., k=floor(r);
      // Dentro del círculo, hiladas curvas con las piedras trabadas; en las esquinas, cuadradas.
      float n=floor(k*1.45+1.), an=atan(q.y,max(q.x,1e-6))/1.5707963*n; vec2 c=vec2(fract(an),fract(r)), id=vec2(floor(an),k); vec2 e=min(c,1.-c)*vec2(1.5708*max(r,.5)/n,1.);
      if(r>=6.){ vec2 g=q*6.; id=floor(g)+31.; e=min(fract(g),1.-fract(g)); e.x=min(e.x,max(r-6.,0.)); }
      vec2 b=min(fract(t),1.-fract(t))*6.;
      float joint=1.-smoothstep(.05,.05+.09+w*5.,min(min(e.x,e.y),min(b.x,b.y))), v=h2(id+floor(t)*17.+floor(vW.xz*.6));
      vec3 stone=mix(vec3(.178,.174,.166),vec3(.196,.172,.150),.6*n2(vW.xz*.31+3.))*mix(.84+.32*v,1.,far)*(1.+.5*step(.955,h2(floor(vW.xz*190.)))*(1.-smoothstep(.002,.008,fwidth(vW.x))))*(.86+.28*n2(vW.xz*1.1))*(.9+.2*n2(vW.xz*38.));
      diffuseColor.rgb=mix(mix(stone,vec3(.060,.059,.056),joint*.62),vec3(.140,.138,.133)*(.88+.24*n2(vW.xz*1.1)),far);
      } else if(tipo<1.5){
      // Medallón fundido: la luz rasante sale de comparar el relieve en dos puntos vecinos.
      vec2 q=mod(t,2.)-1., b=min(fract(t),1.-fract(t)); float o=.016+w*.6;
      float luz=(medallon(q)-medallon(q+vec2(o,o*.55)))*1.15, hueco=1.-medallon(q);
      float corte=1.-smoothstep(.008,.026+w,min(b.x,b.y)), pinta=step(.94,h2(floor(vW.xz*210.)))*(1.-smoothstep(.002,.008,fwidth(vW.x)));
      vec3 base=vec3(.196,.158,.150)*(.86+.26*n2(vW.xz*1.3))*(.92+.16*n2(vW.xz*44.))*mix(.93+.14*h2(floor(t)+floor(vW.xz*.4)),1.,far);
      base*=mix(1.+clamp(luz*.55,-.38,.42)-.16*hueco*hueco,.90,far); base+=pinta*.20;
      diffuseColor.rgb=mix(base,vec3(.055,.053,.050),corte*.55*(1.-far*.7));
      } else {
      vec2 b=min(fract(t),1.-fract(t))*vec2(.072,.27); float junta=1.-smoothstep(.002,.007+w*.1,min(b.x,b.y));
      diffuseColor.rgb=vec3(.64,.40,.230)*mix(.84+.28*h2(floor(t)+floor(vColor.rg*9.)+floor(vW.xz*6.)),.97,far)*(.9+.16*n2(vW.xz*9.))*(1.-.60*junta*(1.-far*.6));
      }`)
  }
}

/** Losas grandes de concreto lavado, con la junta oscura. */
function bigSlabs(mat: THREE.MeshStandardMaterial) {
  mat.customProgramCacheKey = () => 'losas'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 q=mat2(.9455,.3256,-.3256,.9455)*vec2(vW.x,-vW.z)/1.45, e=min(fract(q),1.-fract(q))*1.45; float w=max(fwidth(vW.x),fwidth(vW.z)), far=smoothstep(.12,.7,w);
      float joint=mix(1.-smoothstep(.012+w*.4,.03+w*1.4,min(e.x,e.y)),.05,far);
      diffuseColor.rgb*=mix(.80+.34*h2(floor(q)),.97,far)*(.80+.32*n2(vW.xz*.7))*(.93+.13*n2(vW.xz*23.)*(1.-far))*(1.-.55*joint);`)
  }
}

/** Lajas irregulares de los senderos del Morro: piedra grande partida, con tierra y pasto en las juntas. */
function flagstones(mat: THREE.MeshStandardMaterial) {
  mat.roughness = .95
  mat.customProgramCacheKey = () => 'laja-monte'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 q=vW.xz/vec2(.66,.55)+(vec2(n2(vW.xz*2.1),n2(vW.xz*2.1+30.))-.5)*.34, ci=floor(q), id=ci, dl=vec2(0.); float w=max(fwidth(q.x),fwidth(q.y)), far=smoothstep(.25,.9,w), d1=9.;
      if(far<1.) for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 g=ci+vec2(i,j), o=g+.5+(vec2(h2(g),h2(g+37.))-.5)*.72-q; float d=dot(o,o); if(d<d1){d1=d;id=g;dl=o;} }
      float borde=9.; if(far<1.) for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 g=ci+vec2(i,j), o=g+.5+(vec2(h2(g),h2(g+37.))-.5)*.72-q, e=o-dl; if(dot(e,e)>1e-4) borde=min(borde,dot(.5*(o+dl),normalize(e))); }
      float junta=1.-smoothstep(.03+.05*n2(vW.xz*3.3),.085+.07*n2(vW.xz*3.3)+w*.6,borde), tono=h2(id+3.);
      vec3 piedra=mix(vec3(.90,.92,.97),vec3(1.18,1.06,.88),step(.55,h2(id+21.)))*(.74+.5*tono)*(.84+.30*n2(vW.xz*9.))*(.92+.16*n2(vW.xz*41.))*(1.-.18*(1.-smoothstep(.08,.16,borde)));
      vec3 tierra=mix(vec3(.34,.245,.17),vec3(.27,.38,.13),smoothstep(.52,.74,n2(vW.xz*1.6)))*(.7+.5*n2(vW.xz*19.));
      diffuseColor.rgb*=mix(mix(piedra,tierra,junta),vec3(.88,.84,.76),far);`)
  }
}

/** Muro de piedra partida: bloques irregulares con la junta hundida. */
function rubble(mat: THREE.MeshStandardMaterial) {
  mat.customProgramCacheKey = () => 'piedra-partida'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec3 nw=normalize(cross(dFdx(vW),dFdy(vW))); vec2 q=(abs(nw.y)>.6?vW.xz:vec2(abs(nw.x)>abs(nw.z)?vW.z:vW.x,vW.y))/vec2(.34,.25), ci=floor(q), id=ci; float w=max(fwidth(q.x),fwidth(q.y)), far=smoothstep(.25,.9,w), d1=9., d2=9.;
      if(far<1.) for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 g=ci+vec2(i,j), o=g+.5+(vec2(h2(g),h2(g+37.))-.5)*.75-q; float d=length(o); if(d<d1){d2=d1;d1=d;id=g;} else d2=min(d2,d); }
      float joint=1.-smoothstep(.02,.10+w*.6,(d2-d1)*.5);
      diffuseColor.rgb*=mix(mix(vec3(.62+.85*h2(id+3.)),vec3(1.35,1.3,1.2),joint*.6),vec3(1.05),far)*(.78+.36*n2(vW.xz*.8+vW.y));`)
  }
}

/** Empedrado de piedra redonda de río, cada una de su tamaño y tono, asentada en argamasa oscura. */
function riverStones(mat: THREE.MeshStandardMaterial) {
  const menudo = mat.name.includes('Guijarro')
  mat.customProgramCacheKey = () => 'empedrado' + menudo
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec3 nc=abs(normalize(cross(dFdx(vW),dFdy(vW)))); vec2 q=(nc.y>.55?vW.xz:vec2(nc.x>nc.z?vW.z:vW.x,vW.y))/${menudo ? 'vec2(.062,.05)' : 'vec2(.21,.17)'}, ci=floor(q), id=ci; float w=max(fwidth(q.x),fwidth(q.y)), far=smoothstep(.25,.9,w), d1=9., d2=9.;
      if(far<1.) for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 g=ci+vec2(i,j), o=g+.5+(vec2(h2(g),h2(g+37.))-.5)*.62-q; float d=length(o); if(d<d1){d2=d1;d1=d;id=g;} else d2=min(d2,d); }
      float v=h2(id+5.), edge=(d2-d1)*.5, joint=1.-smoothstep(.03,.12+w*.6,edge), dome=.80+.34*smoothstep(.04,.38,edge), dirt=.80+.36*n2(vW.xz*.45);
      vec3 stone=mix(vec3(.86,.84,.80),vec3(1.12,1.0,.82),step(.72,h2(id+11.)))*(.62+.72*v)*dome;
      diffuseColor.rgb*=mix(mix(stone,vec3(.36,.33,.29),joint),vec3(.78,.75,.70),far)*dirt;`)
  }
}

/** Piedra de río de los Quingos. El empedrado de la huella se proyecta
 * desde arriba. Los frentes de cada grada y los muros tienen su propio
 * plano de proyección para que la piedra no se estire en vertical. */
function hillStone(mat: THREE.MeshStandardMaterial) {
  const cobble = mat.name.includes('Canto rodado')
  const wall = mat.name.includes('Muro piedra') || cobble
  mat.roughness = .94
  mat.customProgramCacheKey = () => 'quingos-' + (cobble ? 'canto' : wall ? 'muro' : 'paso')
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec3 slope=abs(normalize(cross(dFdx(vW),dFdy(vW))));
      vec2 plane=slope.y>.58 ? vW.xz : vec2(slope.x>slope.z?vW.z:vW.x,vW.y);
      vec2 grid=plane/${cobble ? 'vec2(.128,.098)' : wall ? 'vec2(.268,.211)' : 'vec2(.174,.143)'};
      float spread=max(fwidth(grid.x),fwidth(grid.y));
      float far=smoothstep(.21,.87,spread);
      float grain=(1.-smoothstep(.054,.29,spread))*(n2(plane*38.)-.5);
      float patina=n2(plane*1.77+.30*n2(plane*3.51));
      vec2 xy=grid+.20*vec2(n2(grid*1.35),n2(grid*1.24+52.1))+.11*grain;
      vec2 at=floor(xy), id=at, norm=vec2(0.);
      float d1=9.,d2=9.;
      if(far<1.) for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
        vec2 cell=at+vec2(i,j), offset=cell+.5+(vec2(h2(cell),h2(cell+37.))-.5)*.86-xy;
        float d=length(offset);
        if(d<d1){d2=d1;d1=d;id=cell;norm=offset;}
        else d2=min(d2,d);
      }
      float radius=min((d2-d1)*.5,.6-.82*d1);
      float joint=1.-smoothstep(.007,.065+spread*.51,radius);
      float roundness=smoothstep(.012,.235,radius);
      float tone=h2(id+8.);
      float highlight=(.56+roundness*.43-.37*norm.y+.20*norm.x);
      vec3 rock=mix(vec3(.66,.69,.67),vec3(1.18,1.08,.93),tone);
      rock*=highlight*(.56+.88*h2(id+17.));
      vec3 fill=${cobble ? 'vec3(.92,.86,.76)' : wall ? 'vec3(.24,.229,.21)' : 'vec3(.53,.50,.46)'};
      vec3 rough=mix(mix(rock,fill,joint),vec3(.699,.67,.636),far);
      float moss=smoothstep(.63,.94,patina+.19*grain+.092*joint);
      vec3 wet=mix(vec3(1.),vec3(.54,.742,.268),moss*${cobble ? '.12' : wall ? '.45' : '.46'});
      diffuseColor.rgb*=wet*rough*(.73+.4*patina+.44*grain+.15*n2(plane*6.3));`)
  }
}

/** Mármol gris claro del pórtico del banco: placas pulidas con la veta cruzada. */
function marble(mat: THREE.MeshStandardMaterial) {
  mat.roughness = .32
  mat.customProgramCacheKey = () => 'marmol'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 p=mat2(.9455,.3256,-.3256,.9455)*vec2(vW.x,-vW.z), sz=vec2(1.2,.6), c=p/sz; c.x+=.5*mod(floor(c.y),2.); vec2 id=floor(c), e=min(fract(c),1.-fract(c))*sz;
      float w=max(fwidth(p.x),fwidth(p.y)), far=smoothstep(.05,.5,w), k=h2(id+4.); vec2 v=p*vec2(1.3+k,4.2)+k*19.;
      float veta=abs(n2(v+1.7*n2(v*1.9))-.5)*2., hilo=(1.-smoothstep(.0,.16,veta))*(1.-far);
      diffuseColor.rgb*=(.80+.20*k)*(.90+.16*n2(p*2.3))*(1.-.30*hilo)*(1.-.35*(1.-smoothstep(.002+w*.3,.006+w,min(e.x,e.y)))*(1.-far));`)
  }
}

/** Recebo en los accesos sin pavimento. El grano fino se filtra al alejarse. */
function gravel(mat: THREE.MeshStandardMaterial) {
  mat.roughness = .99
  mat.customProgramCacheKey = () => 'recebo'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 p=vW.xz;
      float pixel=max(fwidth(p.x),fwidth(p.y));
      float terrain=n2(p*1.05+.66*n2(p*1.81));
      float pebble=(n2(p*19.)-.5)*(1.-smoothstep(.02,.106,pixel));
      float chip=(h2(floor(p*63.))-.5)*(1.-smoothstep(.007,.02,pixel));
      vec3 mud=mix(vec3(.46,.434,.407),vec3(1.,.97,.94),smoothstep(.01,.7,terrain));
      diffuseColor.rgb*=mud*(.928+.22*(n2(p*5.)-.5)+.55*pebble+.35*chip);`)
  }
}

/** Hojas de los árboles del parque: dejan pasar algo de sol, así la sombra no queda negra. */
function leaves(mat: THREE.MeshStandardMaterial) {
  mat.customProgramCacheKey = () => 'hojas'
  mat.onBeforeCompile = (s) => { 
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      // Troncos y ramas comparten malla con las hojas: la corteza se reconoce por ser más roja que verde.
      float corteza=smoothstep(1.02,1.12,diffuseColor.r/max(diffuseColor.g,.001)), cerca=1.-smoothstep(.02,.16,length(fwidth(vW)));
      // La tierra pisada al pie es casi horizontal y no lleva vetas de corteza
      float tierra=corteza*smoothstep(.72,.86,abs(normalize(cross(dFdx(vW),dFdy(vW))).y)); corteza-=tierra; diffuseColor.rgb*=mix(1.,.72+.56*n2(vW.xz*6.),tierra*cerca);
      diffuseColor.rgb*=mix(1.,.80+.40*n2(vec2(vW.x+vW.y*.7,vW.z-vW.y*.9)*5.),cerca*(1.-corteza));
      if(corteza>0.){ float gira=n2(vec2(vW.y*.9,vW.x+vW.z))*.5, veta=n2(vec2((vW.x-vW.z)*17.+gira*6.,vW.y*2.3))*.6+n2(vec2((vW.x+vW.z)*31.,vW.y*5.1))*.4, liquen=smoothstep(.56,.80,n2(vec2((vW.x+vW.z)*7.3,vW.y*5.1))*.62+n2(vec2((vW.x-vW.z)*19.,vW.y*15.))*.38);
        vec3 palo=diffuseColor.rgb*mix(1.,.42+1.15*veta,cerca); palo=mix(palo,vec3(.23,.24,.19),liquen*.32*cerca); diffuseColor.rgb=mix(diffuseColor.rgb,palo,corteza); }`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=diffuseColor.rgb*mix(vec3(.40,.40,.30),vec3(.22),corteza);') }
}

/** Mismo color y coordenadas en el parque y en el talud que llega al sendero. */
const GRASS = `
      vec3 grassAt(vec3 color) {
        float w=max(fwidth(vW.x),fwidth(vW.z));
        float fine=mix(n2(vW.xz*17.)*.6+n2(vW.xz*41.)*.4,.5,clamp(w*9.,0.,1.));
        // Parque Caldas: césped oliva y ralo, con tierra al pie de los árboles; las franjas sembradas son de tierra negra (7016, 7098, 7152, 7169).
        vec2 pp=mat2(.9455,.3256,-.3256,.9455)*vec2(vW.x,-vW.z)-vec2(43.35,62.3), pc=abs(pp);
        float lado=max(pc.x,pc.y), parque=1.-smoothstep(37.4,38.4,lado), franja=parque*smoothstep(34.5,34.9,lado)*(pp.y<-34.4||pp.x>34.4?1.:.35);
        vec3 blades=color*(.62+.55*n2(vW.xz*.55))*(.6+.85*fine);
        blades=mix(blades,dot(blades,vec3(.35,.55,.1))*vec3(1.02,1.12,.50),.55*parque); blades*=mix(vec3(.84,.90,1.04),vec3(1.),parque);
        float pelado=n2(vW.xz*.9+9.)*.65+n2(vW.xz*.33+3.)*.35;
        return mix(blades,vec3(.115,.082,.052)*(.7+.6*fine),max(smoothstep(mix(.62,.50,parque),mix(.86,.72,parque),pelado)*.75,franja*.8));
      }`

/** Prado de las jardineras. */
function lawn(mat: THREE.MeshStandardMaterial) {
  mat.customProgramCacheKey = () => 'prado'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}${GRASS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      diffuseColor.rgb=grassAt(diffuseColor.rgb);`)
  }
}

/** Colores continuos de la pista, las losas y el césped a ambos lados del sendero. */
function sportsSurface(mat: THREE.MeshStandardMaterial) {
  mat.roughness = .91
  mat.customProgramCacheKey = () => 'parque-deportivo'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}${GRASS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 p=mat2(.94551858,.32556815,-.32556815,.94551858)*vec2(vW.x,-vW.z);
      float fw=max(fwidth(p.x),fwidth(p.y));
      vec3 tone=diffuseColor.rgb;
      float small=mix(n2(p*25.)*.62+n2(p*43.)*.38,.5,smoothstep(.007,.114,fw));
      float cloud=n2(p*.33)*.55+n2(p*.105)*.45;
      if(tone.g>tone.r*1.33 && tone.b<.068) {
        diffuseColor.rgb=grassAt(vec3(.075,.15,.035));
      } else if(tone.g>tone.r*1.33 && tone.b<.107) {
        float trim=.035*sin(dot(p,vec2(-.4458,.8951))*1.6);
        vec3 turf=tone*(.49+.51*cloud+.54*small+trim);
        diffuseColor.rgb=mix(turf,vec3(.155,.107,.063),.05*smoothstep(.60,.88,n2(p*.83)));
      } else if(tone.r>tone.g*3.) {
        vec2 delta=p-vec2(826.91,-251.28);
        float u=dot(delta,vec2(.95891,-.28370)),v=dot(delta,vec2(.28370,.95891));
        float lane=length(vec2(max(abs(u)-28.94,0.),v));
        float wear=1.-smoothstep(.3,2.3,abs(lane-16.9));
        diffuseColor.rgb=tone*(.78+.21*cloud+.18*small+.065*wear);
      } else {
        vec2 q=mat2(.95891,.28370,-.28370,.95891)*(p-vec2(826.91,-251.28));
        vec2 cell=vec2(2.49,2.71);
        vec2 grid=abs(fract(q/cell+.5)-.5)*cell;
        float cut=(1.-smoothstep(.006,.015+.84*fw,min(grid.x,grid.y)))*(1.-smoothstep(.047,.25,fw));
        float delta=h2(floor(q/cell))-.5;
        diffuseColor.rgb=tone*(.69+.29*cloud+.13*small+.078*n2(p*3.7)+.069*delta-.22*cut);
      }`)
  }
}

/** Río Molino. La pendiente del cauce está en la malla, el brillo depende de la mirada. */
function river(mat: THREE.MeshStandardMaterial) {
  mat.roughness = .41
  mat.customProgramCacheKey = () => 'molino'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 channel=mat2(.9455,.3256,-.3256,.9455)*vec2(vW.x,-vW.z);
      float fw=max(fwidth(channel.x),fwidth(channel.y));
      float bed=n2(channel*vec2(.45,.95));
      vec2 warp=channel+vec2(.35,.09)*bed;
      float wave=(n2(warp*vec2(1.25,6.0))-.5)*(1.-smoothstep(.048,.38,fw));
      float swell=(n2(warp*vec2(4.,22.))-.5)*(1.-smoothstep(.016,.1,fw));
      vec3 look=normalize(cameraPosition-vW);
      float glint=pow(clamp(1.-abs(look.y)+.75*wave+.52*swell,0.,1.),4.);
      vec3 stream=mix(vec3(.049,.083,.059),vec3(.102,.133,.087),bed);
      diffuseColor.rgb=mix(stream,vec3(.27,.38,.42),.44*glint)*(.96+.25*wave+.28*swell);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance+=glint*vec3(.033,.042,.062);`)
  }
}

/** Pintura de tráfico. Atenuar el grano y los pequeños desconchones al alejarse. */
function roadPaint(mat: THREE.MeshStandardMaterial) {
  mat.roughness = .86
  mat.polygonOffset = true
  mat.polygonOffsetFactor = -1
  mat.polygonOffsetUnits = -1
  mat.customProgramCacheKey = () => 'pintura-vial'
  mat.onBeforeCompile = (s) => {
    s.vertexShader = vertexWorld(s.vertexShader)
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 p=vW.xz;
      float fw=max(fwidth(p.x),fwidth(p.y));
      float wear=n2(p*2.1)*.5+n2(p*11.)*.33+n2(p*37.)*.17;
      float chips=smoothstep(.53,.69,wear)*(1.-smoothstep(.021,.19,fw));
      diffuseColor.rgb=mix(diffuseColor.rgb*(.84+.16*n2(p*1.3)),vec3(.196,.196,.188),chips*.82);`)
  }
}
