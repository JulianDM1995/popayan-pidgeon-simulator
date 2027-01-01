import { LANDMARKS, type Labels } from '@/game/landmarks'

/** Lo que recuerda este navegador. Si no deja guardar, vale solo por esta visita. */
export type Prefs = { meters: boolean; labels: Labels; improved: boolean; volume: number; music: number; sens: number; invert: boolean; learned: boolean; fill: boolean; share: boolean }
export type Album = { sites: string[]; poops: number }
export type UserPin = { id: string; name: string; x: number; z: number }
/** Cuántos pines propios se guardan. */
export const MAX_PINS = 40

const read = (k: string): unknown => { try { return JSON.parse(localStorage.getItem(`popayan:${k}`) ?? 'null') } catch { return null } }
const old = (k: string) => { try { return localStorage.getItem(`popayan:${k}`) === 'no' } catch { return false } }
const write = (k: string, v: unknown) => { try { localStorage.setItem(`popayan:${k}`, JSON.stringify(v)) } catch { /* sin guardar */ } }
const oneOf = <T extends string>(v: unknown, all: readonly T[], or: T) => (all.includes(v as T) ? (v as T) : or)
const pct = (v: unknown, or: number) => (typeof v === 'number' && v >= 0 && v <= 100 ? v : or)

export function loadPrefs(): Prefs {
  const p = (read('ajustes') ?? {}) as Partial<Prefs>
  return {
    meters: p.meters === true,
    // «sitios» y «mejoras» son las casillas de la primera versión.
    labels: oneOf(p.labels, ['nombres', 'puntos', 'nada'] as const, old('sitios') ? 'nada' : 'nombres'),
    improved: typeof p.improved === 'boolean' ? p.improved : !old('mejoras'),
    volume: pct(p.volume, 80), music: pct(p.music, 50), sens: pct(p.sens, 50), invert: p.invert === true, learned: p.learned === true, fill: p.fill !== false, share: p.share !== false,
  }
}
export const savePrefs = (p: Prefs) => write('ajustes', p)

export function loadAlbum(): Album {
  const a = (read('album') ?? {}) as Partial<Album>
  return { sites: LANDMARKS.map((l) => l.name).filter((n) => Array.isArray(a.sites) && a.sites.includes(n)), poops: typeof a.poops === 'number' && a.poops > 0 ? Math.floor(a.poops) : 0 }
}
export const saveAlbum = (a: Album) => write('album', a)

export function loadPins(): UserPin[] {
  const p = (read('pines') ?? {}) as { custom?: unknown }
  return (Array.isArray(p.custom) ? p.custom : [])
    .filter((c): c is UserPin => !!c && typeof c.id === 'string' && typeof c.name === 'string' && typeof c.x === 'number' && typeof c.z === 'number')
    .slice(0, MAX_PINS)
    .map((c) => ({ id: c.id, name: c.name.slice(0, 36) || 'Pin', x: Math.round(c.x * 10) / 10, z: Math.round(c.z * 10) / 10 }))
}
/** El primer «Pin N» que nadie esté usando. */
export function nextPinName(pins: UserPin[]) {
  let n = 1; while (pins.some((p) => p.name === `Pin ${n}`)) n++
  return `Pin ${n}`
}
export const savePins = (custom: UserPin[]) => write('pines', { custom })
