import * as THREE from 'three'
import { plaza } from './config'
import { Film, type Look } from './film'

export type Light = 'dia' | 'tarde'
type Stage = { renderer: THREE.WebGLRenderer; scene: THREE.Scene; sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight; sky: THREE.Object3D; pigeon: THREE.Object3D }

/** Poniente, un poco al norte: se pone detrás del Parque Caldas, a la izquierda de donde arranca la paloma. */
export const WEST = new THREE.Vector3(...plaza(-0.9, 0.42, 0.3)).normalize()
const HAZE = 0xae948c, LOOK: Look = { bloom: 0.5, beams: 0.55, vignette: 0.34, lens: 0, grain: 0.012, cool: [0.95, 0.97, 1.06], warm: [1.08, 1, 0.88] }
/** Media anchura de la sombra de toda la zona. */
const SIDE = 165, REACH = 300
const _r = new THREE.Vector3(), _u = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0)

/**
 * Con el sol bajo las sombras miden decenas de metros y el mapa de cerca no alcanza. Una segunda luz, sin color,
 * guarda la sombra de toda la zona y solo se recalcula cada tanto. Cerca de la paloma manda el mapa fino.
 * La bruma además se dora hacia el sol. Con una sola luz (el día) estos dos pedazos no cambian nada.
 */
THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin.replace(/directionalLight = directionalLights\[ i \];[\s\S]*?(?=\}\s+#pragma unroll_loop_end\s+#endif\s+#if \( NUM_RECT_AREA_LIGHTS)/, (body) => `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2
	#if UNROLLED_LOOP_INDEX == 0
	getDirectionalLightInfo( directionalLights[ 0 ], directLight );
	if ( receiveShadow ) {
		float closeBy = getShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowIntensity, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] );
		float farOff = getShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowIntensity, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, vDirectionalShadowCoord[ 1 ] );
		vec2 rim = abs( vDirectionalShadowCoord[ 0 ].xy - .5 );
		directLight.color *= mix( closeBy, min( closeBy, farOff ), smoothstep( .41, .485, max( rim.x, rim.y ) ) );
	}
	RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	#endif
#else
	${body}
#endif
	`)
THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
	vec3 airColor = fogColor;
	#if ( defined( STANDARD ) || defined( LAMBERT ) ) && defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2
	airColor += vec3( .62, .24, .03 ) * pow( max( dot( - normalize( vViewPosition ), directionalLights[ 0 ].direction ), 0. ), 7. ) * directionalLightShadows[ 1 ].shadowIntensity;
	#endif
	${THREE.ShaderChunk.fog_fragment.replace('#ifdef USE_FOG', '').replace(/#endif\s*$/, '').replace('fogColor,', 'airColor,')}
#endif`

/** El atardecer mientras se vuela. */
export class Dusk {
  on = false
  readonly sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
  readonly film: Film; private wide = new THREE.DirectionalLight(0x000000, 1); private t = 0
  private move: number; private cast = new THREE.Vector3(Infinity, 0, 0); private blind = new THREE.PerspectiveCamera(1, 1, 0.01, 0.02); private dot = new THREE.WebGLRenderTarget(1, 1)
  private day: { fog: THREE.Scene['fog']; sun: THREE.Color; power: number; hemi: number; up: THREE.Color; down: THREE.Color } | null = null

  constructor(private s: Stage, touch: boolean) {
    this.move = touch ? 75 : 32
    this.film = new Film(s.renderer, touch, LOOK)
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(2600, 48, 28), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, blending: THREE.NoBlending, uniforms: { t: { value: 0 }, sun: { value: WEST } }, vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: SUNSET }))
    this.sky.renderOrder = -1; this.sky.frustumCulled = false
    const { shadow } = this.wide, c = shadow.camera; this.wide.castShadow = true; shadow.autoUpdate = false; shadow.mapSize.setScalar(touch ? 2048 : 4096); shadow.bias = -0.0004; shadow.normalBias = 0.22
    c.left = c.bottom = -SIDE; c.right = c.top = SIDE; c.near = 1; c.far = 640
    this.blind.rotation.x = Math.PI / 2
  }

  set(on: boolean) {
    if (on === this.on) return
    this.on = on; const { scene, sun, hemi, sky } = this.s
    if (on) {
      this.day = { fog: scene.fog, sun: sun.color.clone(), power: sun.intensity, hemi: hemi.intensity, up: hemi.color.clone(), down: hemi.groundColor.clone() }
      scene.fog = new THREE.FogExp2(HAZE, 0.0019); sun.color.set(0xffa25c); sun.intensity = 4.9; hemi.intensity = 1.25; hemi.color.set(0xb3b4d2); hemi.groundColor.set(0x8a7161)
      // Aunque se entre por la portada, el mapa tiene que existir desde el primer cuadro: sin él WebGL descarta las piezas.
      this.wide.shadow.needsUpdate = true; this.cast.set(Infinity, 0, 0); scene.add(this.wide, this.wide.target, this.sky)
    } else if (this.day) {
      const v = this.day; scene.fog = v.fog; sun.color.copy(v.sun); sun.intensity = v.power; hemi.intensity = v.hemi; hemi.color.copy(v.up); hemi.groundColor.copy(v.down)
      scene.remove(this.wide, this.wide.target, this.sky); this.wide.shadow.map?.dispose(); this.wide.shadow.map = null; this.film.free()
    }
    sky.visible = !on
  }

  /** En la portada manda su propia luz. */
  rest() { if (this.on) { this.wide.shadow.intensity = 0; this.sky.visible = false } }

  private shade(at: THREE.Vector3) {
    const { renderer, scene, sun, pigeon } = this.s, { wide, blind } = this, { shadow } = wide
    if (shadow.map && this.cast.distanceToSquared(at) < this.move ** 2) return
    this.cast.copy(at)
    // El centro cae siempre sobre la misma cuadrícula del mapa: así el borde de las sombras no salta al recalcular.
    const s = (SIDE * 2) / shadow.mapSize.x; _r.crossVectors(UP, WEST).normalize(); _u.crossVectors(WEST, _r)
    wide.target.position.copy(at).addScaledVector(_r, Math.round(at.dot(_r) / s) * s - at.dot(_r)).addScaledVector(_u, Math.round(at.dot(_u) / s) * s - at.dot(_u))
    wide.position.copy(wide.target.position).addScaledVector(WEST, REACH); shadow.needsUpdate = true
    // Se calcula aparte, sin la paloma, que se mueve: un punto mirando a la nada.
    const was = pigeon.visible; pigeon.visible = false; sun.shadow.autoUpdate = !sun.shadow.map; blind.position.copy(at)
    renderer.setRenderTarget(this.dot); renderer.render(scene, blind); renderer.setRenderTarget(null)
    sun.shadow.autoUpdate = true; pigeon.visible = was
  }

  render(dt: number, at: THREE.Vector3, cam: THREE.PerspectiveCamera) {
    this.t += dt
    this.wide.shadow.intensity = 1; this.sky.visible = true; this.sky.position.copy(cam.position); this.sky.material.uniforms.t.value = this.t
    this.shade(at)
    this.film.fit(); this.film.render(this.s.scene, cam, WEST, this.t)
  }

  dispose() { this.set(false); this.film.dispose(); this.dot.dispose(); this.sky.geometry.dispose(); this.sky.material.dispose(); this.wide.dispose() }
}

/** Cielo del ocaso. Alfa en cero, como el de la portada: así se sabe qué es cielo a la hora de sacar los rayos. */
const SUNSET = `varying vec3 d;uniform float t;uniform vec3 sun;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*n(p);p=p*2.03+7.1;a*=.5;}return s;}
void main(){vec3 v=normalize(d);float y=max(v.y,0.),s=max(dot(v,sun),0.),w=pow(.5+.5*dot(normalize(v.xz+1e-5),normalize(sun.xz)),2.);
vec3 low=mix(vec3(.46,.30,.31),vec3(1.02,.46,.16),w),mid=mix(vec3(.25,.24,.36),vec3(.66,.37,.30),w),top=vec3(.060,.095,.235);
vec3 c=mix(low,mid,smoothstep(0.,.22,y));c=mix(c,top,smoothstep(.10,.75,y));c+=vec3(1.,.45,.16)*pow(s,6.)*.35*(1.-y);
float az=atan(v.z,v.x);for(int i=0;i<3;i++){float q=float(i);vec2 u=vec2(cos(az),sin(az))*(2.2+q*1.3)+q*9.;float r=(.115-q*.036)*(.35+fbm(u)*1.25)*(.75+.25*sin(az*2.+q));vec3 m=mix(vec3(.30,.24,.33),vec3(.17,.15,.23),q*.5)+vec3(.62,.27,.09)*pow(s,6.)*.42;c=mix(c,m,smoothstep(.0025,-.0005,v.y-r)*.92);}
if(v.y>.04){vec2 p=v.xz/(v.y+.14)*vec2(1.0,1.35)+t*.006;float k=smoothstep(.44,.80,fbm(p)),l=smoothstep(.35,.95,fbm(p+sun.xz*.16));vec3 e=mix(mix(vec3(.60,.36,.42),vec3(1.05,.46,.24),w),vec3(.17,.14,.25),l)+vec3(1.2,.5,.16)*pow(s,3.)*.7;c=mix(c,e,k*.82*smoothstep(.04,.26,v.y));}
c=mix(c,vec3(.424,.296,.262)+vec3(.62,.24,.03)*pow(s,7.),exp(-y*19.)*.9);
c+=vec3(1.,.66,.34)*(pow(s,1400.)*14.+pow(s,60.)*.6);
gl_FragColor=vec4(c,0.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`
