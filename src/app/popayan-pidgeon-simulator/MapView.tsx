/* eslint-disable @next/next/no-img-element -- láminas ya en webp a su tamaño */
'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'

import { LANDMARKS, type NavDest } from '@/game/landmarks'
import { drawStreetMap } from '@/game/streetMap'
import css from './game.module.css'
import { photo, Splat, TOTAL } from './parts'
import { MAX_PINS, type UserPin } from './store'

export type Here = { x: number; z: number; yaw: number }
export type MapSelection = { kind: 'site'; index: number } | { kind: 'pin'; id: string } | null
type Target = Exclude<MapSelection, null>
type Cam = { cx: number; cz: number; scale: number }

/** Los nombres largos, como les dice todo el mundo. */
const SHORT: Record<string, string> = { 'Teatro Guillermo Valencia': 'Teatro Valencia', 'Gobernación del Cauca': 'Gobernación', 'Museo Guillermo Valencia': 'Museo Valencia', 'Panteón de los Próceres': 'Panteón' }
const same = (a: MapSelection, b: MapSelection) => !!a && !!b && (a.kind === 'site' ? b.kind === 'site' && a.index === b.index : b.kind === 'pin' && a.id === b.id)
const zoomed = (s: number) => Math.max(0.3, Math.min(5, s))
const narrow = (w: number) => w < 640
/** Los vuelos de todos solo se ofrecen con `?vuelos` en la dirección. */
const showsFlights = () => new URLSearchParams(window.location.search).has('vuelos')

const Pin = () => <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden fill="currentColor"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z" /></svg>

/** La pausa es el mapa: la paloma, los sitios con su nombre y el rumbo trazado. */
export function MapView({ title, here, done, dest, setDest, selected, select, fastTravel, pins, addPin, renamePin, removePin }: {
  title: string; here: Here; done: string[]; dest: NavDest; setDest: (d: NavDest) => void; selected: MapSelection; select: (s: MapSelection) => void
  fastTravel: (t: Target) => void; pins: UserPin[]; addPin: (x: number, z: number) => void; renamePin: (id: string, name: string) => void; removePin: (id: string) => void
}) {
  const area = useRef<HTMLElement>(null), canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 }), [cam, setCam] = useState<Cam | null>(null)
  const [flights] = useState(showsFlights)
  const [draft, setDraft] = useState<{ x: number; z: number } | null>(null)
  const [others, setOthers] = useState<{ on: boolean; km: number; paths: Path2D[] } | null>(null), [failed, setFailed] = useState(false)
  const fingers = useRef(new Map<number, { x: number; y: number }>()), pinch = useRef<{ d: number; scale: number } | null>(null)
  const drag = useRef<{ sx: number; sy: number; cx: number; cz: number; moved: boolean } | null>(null)
  const at = useCallback((t: MapSelection) => (t?.kind === 'site' ? LANDMARKS[t.index] : t ? pins.find((p) => p.id === t.id) : undefined), [pins])
  const start = useRef({ here, focus: at(selected), goal: at(dest) })

  useEffect(() => {
    const el = area.current!
    const o = new ResizeObserver(([e]) => {
      const { width: w, height: h } = e.contentRect; setSize({ w, h })
      // Se abre donde está la paloma, con el destino a la vista; desde el álbum, en el sitio elegido.
      setCam((v) => {
        if (v || !w) return v
        const { here, focus, goal } = start.current, m = Math.min(w, h), scale = zoomed(m / (narrow(w) ? 420 : 560))
        if (focus) return { cx: focus.x, cz: focus.z + (narrow(w) ? h * 0.24 / scale : 0), scale }
        return { cx: here.x, cz: here.z, scale: goal ? zoomed(Math.min(scale, (m / 2 - 70) / Math.hypot(goal.x - here.x, goal.z - here.z))) : scale }
      })
    })
    o.observe(el)
    // React oye la rueda sin poder frenarla, y la página se agrandaría.
    const wheel = (e: globalThis.WheelEvent) => {
      e.preventDefault(); const r = el.getBoundingClientRect(), mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2
      setCam((v) => { if (!v) return v; const scale = zoomed(v.scale * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0014))), k = 1 / v.scale - 1 / scale; return { cx: v.cx + mx * k, cz: v.cz + my * k, scale } })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => { o.disconnect(); el.removeEventListener('wheel', wheel) }
  }, [])

  useEffect(() => {
    const c = canvas.current, g = c?.getContext('2d'); if (!c || !g || !cam || !size.w) return
    const dpr = Math.min(devicePixelRatio, 2); c.width = Math.round(size.w * dpr); c.height = Math.round(size.h * dpr)
    g.setTransform(dpr, 0, 0, dpr, (size.w / 2) * dpr, (size.h / 2) * dpr)
    drawStreetMap(g, { cx: cam.cx, cz: cam.cz, scale: cam.scale, angle: 0, w: size.w, h: size.h, labels: true })
    if (!others?.on) return
    // Cada capa es translúcida: por donde más han volado, más oscuro queda.
    g.save(); g.scale(cam.scale, cam.scale); g.translate(-cam.cx, -cam.cz)
    g.lineWidth = 2.2 / cam.scale; g.lineJoin = g.lineCap = 'round'; g.strokeStyle = 'rgb(196 30 84 / 0.5)'
    for (const p of others.paths) g.stroke(p)
    g.restore()
  }, [size, cam, others])

  const showOthers = async () => {
    if (others) { setOthers({ ...others, on: !others.on }); return }
    setFailed(false)
    try {
      const r = await fetch('/api/vuelos'); if (!r.ok) throw new Error(String(r.status))
      const { km, tramos } = (await r.json()) as { km: number; tramos: number[][] }
      const paths = Array.from({ length: Math.min(48, tramos.length) }, () => new Path2D())
      tramos.forEach((t, i) => { const p = paths[i % paths.length]; p.moveTo(t[0], t[1]); for (let k = 2; k < t.length; k += 2) p.lineTo(t[k], t[k + 1]) })
      setOthers({ on: true, km, paths })
    } catch { setFailed(true) }
  }

  const far = useCallback((p: { x: number; z: number }) => { const d = Math.hypot(p.x - here.x, p.z - here.z), q = d < 100 ? 5 : 10; return `${Math.round(d / q) * q} m` }, [here])
  const toScreen = useCallback((x: number, z: number) => ({ x: size.w / 2 + (x - (cam?.cx ?? 0)) * (cam?.scale ?? 1), y: size.h / 2 + (z - (cam?.cz ?? 0)) * (cam?.scale ?? 1) }), [size, cam])

  const marks = useMemo(() => {
    if (!cam || !size.w) return []
    const small = narrow(size.w), r = small ? 15 : 17
    const list = [
      ...LANDMARKS.map((l, index) => ({ key: `s${index}`, t: { kind: 'site', index } as Target, name: SHORT[l.name] ?? l.name, full: l.name, done: done.includes(l.name), ...toScreen(l.x, l.z), p: l as { x: number; z: number } })),
      ...pins.map((u) => ({ key: u.id, t: { kind: 'pin', id: u.id } as Target, name: u.name, full: u.name, done: false, ...toScreen(u.x, u.z), p: u as { x: number; z: number } })),
    ].map((m) => ({ ...m, goal: same(m.t, dest), chosen: same(m.t, selected), side: '' as '' | 'right' | 'left', label: '' }))
    // Los que se pisan se separan un poco.
    for (let n = 0; n < 20; n++) for (let i = 0; i < list.length; i++) for (let j = 0; j < i; j++) {
      const a = list[i], b = list[j], dx = a.x - b.x, dy = a.y - b.y, l = Math.hypot(dx, dy) || 1, push = (r * 2 + 2 - l) / 2; if (push <= 0) continue
      a.x += (dx / l) * push; a.y += (dy / l) * push; b.x -= (dx / l) * push; b.y -= (dy / l) * push
    }
    // Cada nombre va a la derecha, o a la izquierda si no cabe. Si tampoco, espera a que acerquen el mapa.
    const seen = list.filter((m) => m.x > -r && m.x < size.w + r && m.y > -r && m.y < size.h + r).sort((a, b) => +b.goal - +a.goal || +b.chosen - +a.chosen || +b.done - +a.done)
    const boxes = seen.map((m) => [m.x - r, m.y - r, m.x + r, m.y + r, m.key] as [number, number, number, number, string])
    boxes.push(small ? [0, 0, 190, 90, ''] : [0, 0, 480, 170, ''], small ? [size.w - 72, 0, size.w, 72, ''] : [size.w - 230, 0, size.w, 84, ''])
    const me = toScreen(here.x, here.z); boxes.push([me.x - 16, me.y - 20, me.x + 16, me.y + 20, ''])
    for (const m of seen) {
      m.label = m.goal ? `${m.name} · ${far(m.p)}` : m.name
      const w = m.label.length * (small ? 8.1 : 9.2) + 16
      for (const side of m.x > size.w - w - 40 ? (['left', 'right'] as const) : (['right', 'left'] as const)) {
        const x0 = side === 'right' ? m.x + r + 5 : m.x - r - 5 - w, b: [number, number, number, number, string] = [x0, m.y - 14, x0 + w, m.y + 14, m.key]
        if (x0 < 4 || x0 + w > size.w - 4 || boxes.some((o) => o[4] !== m.key && b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue
        m.side = side; boxes.push(b); break
      }
      // El destino siempre dice su nombre.
      if (m.goal && !m.side) { m.side = m.x > size.w / 2 ? 'left' : 'right'; const x0 = m.side === 'right' ? m.x + r + 5 : m.x - r - 5 - w; boxes.push([x0, m.y - 14, x0 + w, m.y + 14, m.key]) }
    }
    return seen
  }, [cam, size, done, pins, dest, selected, here, toScreen, far])

  const spread = () => { const [a, b] = [...fingers.current.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1 }
  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.target !== canvas.current || !cam) return
    e.currentTarget.setPointerCapture(e.pointerId); fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (fingers.current.size === 2) { pinch.current = { d: spread(), scale: cam.scale }; drag.current = null }
    else if (fingers.current.size === 1) drag.current = { sx: e.clientX, sy: e.clientY, cx: cam.cx, cz: cam.cz, moved: false }
  }
  const move = (e: PointerEvent<HTMLElement>) => {
    if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const p = pinch.current, d = drag.current
    if (p && fingers.current.size === 2) { const scale = zoomed((p.scale * spread()) / p.d); setCam((v) => v && { ...v, scale }); return }
    if (!d) return
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy; if (Math.hypot(dx, dy) > 5) d.moved = true
    if (d.moved) setCam((v) => v && { ...v, cx: Math.max(-680, Math.min(1260, d.cx - dx / v.scale)), cz: Math.max(-880, Math.min(720, d.cz - dy / v.scale)) })
  }
  const up = (e: PointerEvent<HTMLElement>) => {
    fingers.current.delete(e.pointerId); if (fingers.current.size < 2) pinch.current = null
    const d = drag.current; drag.current = null
    if (!d || d.moved || e.type === 'pointercancel' || !cam) return
    if (selected) { select(null); return }
    if (draft) { setDraft(null); return }
    const r = area.current!.getBoundingClientRect()
    setDraft({ x: cam.cx + (e.clientX - r.left - size.w / 2) / cam.scale, z: cam.cz + (e.clientY - r.top - size.h / 2) / cam.scale })
  }
  const choose = (t: Target, y: number) => {
    if (same(t, selected)) { select(null); return }
    setDraft(null); select(t)
    // En celular la tarjeta sale abajo: si taparía el sitio, el mapa se corre.
    if (narrow(size.w) && y > size.h - (t.kind === 'site' ? 370 : 230)) setCam((v) => v && { ...v, cz: v.cz + (y - Math.max(190, size.h * 0.26)) / v.scale })
  }

  const site = selected?.kind === 'site' ? LANDMARKS[selected.index] : null, pin = selected?.kind === 'pin' ? pins.find((p) => p.id === selected.id) : null, spot = site ?? pin
  const mark = marks.find((m) => m.chosen), high = site ? 288 : 176
  const card = mark && !narrow(size.w) ? { left: mark.x + 344 > size.w ? mark.x - 338 : mark.x + 28, top: Math.max(12, Math.min(size.h - high - 12, mark.y - 20)) } : undefined
  const me = toScreen(here.x, here.z), goal = at(dest), end = goal && (marks.find((m) => m.goal) ?? toScreen(goal.x, goal.z)), pt = draft && toScreen(draft.x, draft.z), full = pins.length >= MAX_PINS

  return (
    <main ref={area} className={css.city} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <canvas ref={canvas} aria-hidden />
      {cam && end && <svg className={css.route} aria-hidden width={size.w} height={size.h}><path d={`M${me.x} ${me.y}L${end.x} ${end.y}`} /><path d={`M${me.x} ${me.y}L${end.x} ${end.y}`} /></svg>}
      {marks.map((m) => (
        <button key={m.key} className={css.site} data-done={m.done || undefined} data-goal={m.goal || undefined} data-chosen={m.chosen || undefined} data-own={m.t.kind === 'pin' || undefined} style={{ left: m.x, top: m.y }} aria-pressed={m.chosen} aria-label={m.t.kind === 'pin' ? `Pin: ${m.full}` : `${m.full}, ${m.done ? 'bautizado' : 'sin bautizar'}`} onClick={() => choose(m.t, m.y)}>
          <i>{m.done ? <Splat /> : m.t.kind === 'pin' ? <Pin /> : null}</i>{m.side && <span data-side={m.side}>{m.label}</span>}
        </button>
      ))}
      {cam && <svg className={css.me} role="img" aria-label="Estás aquí" viewBox="0 0 24 24" style={{ left: me.x, top: me.y, transform: `translate(-50%, -50%) rotate(${180 - (here.yaw * 180) / Math.PI}deg)` }}><path d="M12 1.5L19.5 21 12 17 4.5 21z" /></svg>}
      <header><h1>{title}</h1><p><Splat />{done.length} de {TOTAL} sitios</p></header>
      {flights && <button className={css.others} aria-pressed={!!others?.on} aria-label="Vuelos de todos" onClick={showOthers}><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 17c4 0 4-9 9-9 4 0 4 5 9 4" /></svg><span>Vuelos de todos</span></button>}
      {(failed || others?.on) && <p className={css.flights} role="status">{failed ? 'No cargaron. Toca otra vez.' : others!.paths.length ? `${others!.km.toLocaleString('es-CO', { maximumFractionDigits: others!.km < 100 ? 1 : 0 })} km volados` : 'Todavía no hay vuelos'}</p>}
      {pt && !selected && <button className={css.draft} disabled={full} style={{ left: Math.max(84, Math.min(size.w - 84, pt.x)), top: Math.max(60, pt.y) }} onClick={() => { addPin(draft.x, draft.z); setDraft(null) }}><Pin />{full ? `Máximo ${MAX_PINS} pines` : 'Poner pin'}</button>}
      {spot && selected && (
        <section className={css.card} style={card}>
          {site && selected.kind === 'site' && <img src={photo(selected.index)} alt="" />}
          <div>
            <header>{site ? <h2>{site.name}</h2> : <input type="text" aria-label="Nombre del pin" value={pin!.name} maxLength={36} onChange={(e) => renamePin(pin!.id, e.target.value)} />}<span>A {far(spot)}</span></header>
            <p><button className={css.ir} onClick={() => fastTravel(selected)}>Ir</button><button onClick={() => setDest(same(selected, dest) ? null : selected)}>{same(selected, dest) ? 'Quitar rumbo' : 'Marcar rumbo'}</button></p>
            {pin && <button className={css.erase} onClick={() => removePin(pin.id)}>Borrar pin</button>}
          </div>
        </section>
      )}
    </main>
  )
}
