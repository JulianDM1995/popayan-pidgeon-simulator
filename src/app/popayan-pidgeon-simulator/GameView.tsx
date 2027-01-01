'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { CONDOR } from '@/game/config'
import { Game, type Hud, type Mount } from '@/game/game'
import { LANDMARKS, type Labels, type NavDest } from '@/game/landmarks'
import { track } from '@/components/track'
import { fill } from './fullscreen'
import { Flight, type Fresh } from './Flight'
import css from './game.module.css'
import { MapView, type Here, type MapSelection } from './MapView'
import { AlbumView, Bar, ControlsView, CreditsView, MoreView, SettingsView, type View } from './Menu'
import { Pigeon, Title } from './parts'
import { loadAlbum, loadPins, loadPrefs, saveAlbum, savePins, savePrefs, type Prefs } from './store'

const NEXT: Record<Labels, Labels> = { nombres: 'puntos', puntos: 'nada', nada: 'nombres' }

export default function GameView() {
  const canvas = useRef<HTMLCanvasElement>(null), game = useRef<Game | null>(null)
  const [load, setLoad] = useState({ f: 0, m: 'Trayendo Popayán…' }), [ready, setReady] = useState(false), [error, setError] = useState('')
  const [playing, setPlaying] = useState(false), [started, setStarted] = useState(false), [view, setView] = useState<View>('inicio'), [hud, setHud] = useState<Hud | null>(null)
  const [condorLink] = useState(() => CONDOR && new URLSearchParams(window.location.search).get('vuelo') === 'condor')
  const [prefs, setPrefs] = useState(loadPrefs), [album, setAlbum] = useState(loadAlbum), [pins, setPins] = useState(loadPins), [muted, setMuted] = useState(false)
  const [step, setStep] = useState(0), [fresh, setFresh] = useState<Fresh | null>(null), [here, setHere] = useState<Here>({ x: 0, z: 0, yaw: 0 })
  const [dest, setDest] = useState<NavDest>(null), [selected, setSelected] = useState<MapSelection>(null), [change, setChange] = useState({ busy: '', error: '' })
  const [almost, setAlmost] = useState<{ id: number; name: string; meters: number } | null>(null)
  const [toppled, setToppled] = useState(false)
  const altUnlock = useRef(false), pausedAt = useRef(0)
  const [touch] = useState(() => window.matchMedia('(pointer: coarse)').matches), first = useRef({ prefs, album, pins })
  const set = useCallback((p: Partial<Prefs>) => setPrefs((v) => ({ ...v, ...p })), [])
  const locate = useCallback(() => { const b = game.current?.bird; if (b) setHere({ x: b.pos.x, z: b.pos.z, yaw: b.yaw }) }, [])

  useEffect(() => {
    let g: Game
    try { g = new Game(canvas.current!, setHud, touch) } catch { queueMicrotask(() => setError('Este navegador no pudo abrir los gráficos 3D (WebGL).')); return }
    game.current = g
    const { prefs: p, album: a, pins: pn } = first.current
    g.poop.count = a.poops; a.sites.forEach((n) => g.poop.places.add(n))
    g.customPins = pn
    g.onSplat = (s, n) => {
      setAlmost((a) => (s.almost ? { id: (a?.id ?? 0) + 1, ...s.almost } : null))
      if (!s.fresh || !s.place) return
      const i = LANDMARKS.findIndex((l) => l.name === s.place)
      track('bautizar', { sitio: s.place, van: n })
      setFresh((f) => ({ id: (f?.id ?? 0) + 1, i, n }))
      setDest((d) => (d?.kind === 'site' && d.index === i ? null : d))
    }
    g.onTopple = () => {
      track('tumbar estatua')
      setToppled(true)
    }
    g.onArrive = () => setDest(null)
    g.lessons.onStep = (n) => { if (n > 1) track('tutorial', { paso: n }); setStep(n); if (!n) set({ learned: true }) }
    if (process.env.NODE_ENV !== 'production') (window as unknown as { game: Game }).game = g
    let on = true
    const t0 = performance.now()
    g.load(p.improved ? 'mejorado' : 'escaneo', (f, m) => on && setLoad({ f, m }), condorLink).then(() => { if (on) { setReady(true); locate(); track('mapa cargado', { segundos: Math.round((performance.now() - t0) / 1000) }) } }).catch((e) => { if (on) { track('mapa no cargó', { motivo: String(e?.message ?? e?.type ?? e).slice(0, 120), segundos: Math.round((performance.now() - t0) / 1000) }); setError('No se pudo cargar el mapa. Revisa la conexión y vuelve a intentarlo.') } })
    return () => { on = false; g.dispose(); game.current = null }
  }, [touch, set, locate, condorLink])

  // El motor lleva la cuenta; el álbum la copia y la guarda.
  const poops = hud?.poops ?? 0, freshId = fresh?.id ?? 0
  useEffect(() => {
    const p = game.current?.poop; if (!p || (!poops && !freshId)) return
    const a = { sites: LANDMARKS.map((l) => l.name).filter((n) => p.places.has(n)), poops: p.count }
    saveAlbum(a); queueMicrotask(() => setAlbum(a))
  }, [poops, freshId])
  useEffect(() => {
    savePrefs(prefs); const g = game.current; if (!g) return
    g.trail.on = prefs.share; if (!prefs.share) g.trail.forget()
    g.light = prefs.dusk ? 'tarde' : 'dia'
    g.labels = prefs.labels; g.sound.setVolume(prefs.volume / 100); g.sound.setMusic(prefs.music / 100); g.input.invert = prefs.invert; g.input.gain = 4 ** (prefs.sens / 50 - 1)
    g.redrawMinimap()
  }, [prefs])
  useEffect(() => {
    savePins(pins); const g = game.current; if (!g) return
    g.customPins = pins
    g.redrawMinimap()
  }, [pins])
  useEffect(() => {
    const g = game.current; if (!g) return
    g.dest = dest; g.redrawMinimap()
  }, [dest])
  const covered = !playing
  const menu = ready && !playing && !started && view === 'inicio'
  useEffect(() => { const g = game.current; if (g) { g.covered = covered; g.menu = menu } }, [covered, menu])
  // El navegador solo deja sonar después de un toque: con el primero, la portada ya tiene música.
  useEffect(() => {
    if (!menu) return
    const wake = () => game.current?.sound.start()
    window.addEventListener('click', wake, { once: true }); window.addEventListener('keydown', wake, { once: true })
    return () => { window.removeEventListener('click', wake); window.removeEventListener('keydown', wake) }
  }, [menu])

  const pause = useCallback(() => {
    if (!game.current?.playing) return
    altUnlock.current = false; pausedAt.current = performance.now()
    game.current.pause(); setPlaying(false); setFresh(null); setAlmost(null); setToppled(false); locate(); setSelected(null); setView('Mapa')
    if (document.pointerLockElement) document.exitPointerLock()
  }, [locate])
  // Sin captura del ratón el juego sigue sirviendo: se mira arrastrando.
  const capture = useCallback(() => { if (!touch && !game.current?.pigeon.wide && !document.pointerLockElement) try { void Promise.resolve(canvas.current?.requestPointerLock()).catch(() => {}) } catch { /* sin captura */ } }, [touch])
  const play = useCallback(() => {
    const g = game.current; if (!g) return
    altUnlock.current = false
    g.play(); setPlaying(true); setView('inicio')
    if (condorLink && !started) g.startCondorFlight(view === 'inicio')
    capture()
    if (prefs.fill) void fill(true)
    if (!started) track('volar', { equipo: touch ? 'celular' : 'computador' })
    if (!g.pigeon.wide && !prefs.learned && !g.lessons.step) g.lessons.go(1)
    setStarted(true)
  }, [capture, started, prefs.learned, prefs.fill, touch, condorLink, view])
  const addPin = useCallback((x: number, z: number) => {
    const id = `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
    setPins((v) => [...v, { id, name: `Pin ${v.length + 1}`, x, z }]); setSelected({ kind: 'pin', id })
  }, [])
  const renamePin = useCallback((id: string, name: string) => setPins((v) => v.map((p) => (p.id === id ? { ...p, name } : p))), [])
  const removePin = useCallback((id: string) => {
    setPins((v) => v.filter((p) => p.id !== id)); setSelected(null)
    setDest((d) => (d?.kind === 'pin' && d.id === id ? null : d))
  }, [])

  const fastTravel = useCallback((target: Exclude<MapSelection, null>) => {
    const g = game.current, to = target.kind === 'site' ? LANDMARKS[target.index] : pins.find((p) => p.id === target.id); if (!g || !to) return
    if (target.kind === 'site') track('viajar', { sitio: to.name })
    setDest(target.kind === 'site' && album.sites.includes(to.name) ? null : target)
    g.teleportTo(to.x, to.z)
    locate(); play()
  }, [album.sites, pins, locate, play])
  const mute = useCallback(() => setMuted((m) => !m), [])
  useEffect(() => { game.current?.sound.setMuted(muted) }, [muted])
  const skip = useCallback(() => { const l = game.current?.lessons; if (!l?.step) return; track('saltar tutorial', { paso: l.step }); l.go(0) }, [])
  const improve = (on: boolean) => {
    const g = game.current; if (!g) return
    set({ improved: on }); setChange({ busy: 'Cambiando el mapa…', error: '' })
    g.setVersion(on ? 'mejorado' : 'escaneo', (f) => setChange({ busy: `Cambiando el mapa… ${Math.round(f * 100)} %`, error: '' })).then(() => { setChange({ busy: '', error: '' }); locate() })
      .catch(() => { set({ improved: !on }); setChange({ busy: '', error: 'No se pudo cargar esa versión del mapa. Revisa la conexión e inténtalo de nuevo.' }) })
  }
  const empty = () => { const p = game.current?.poop; if (!p) return; p.forget(); const a = { sites: [], poops: 0 }; setAlbum(a); saveAlbum(a) }
  const mount = useCallback<Mount>((what, el) => game.current?.mount(what, el), [])
  const adjust = (p: Partial<Prefs>) => { set(p); if (p.volume !== undefined || p.music) setMuted(false); if (p.learned) skip(); if (p.fill !== undefined) void fill(p.fill) }

  useEffect(() => {
    const lock = () => {
      if (!document.pointerLockElement && !touch && !altUnlock.current && !game.current?.pigeon.wide) pause()
    }
    const keyDown = (e: KeyboardEvent) => {
      if (e.key === 'Alt' && playing && !touch) {
        altUnlock.current = true
        if (document.pointerLockElement) document.exitPointerLock()
        return
      }
      // Al volver con Esc el navegador no deja atrapar el ratón: se atrapa con la primera tecla de vuelo.
      if (playing && !touch && !altUnlock.current && !document.pointerLockElement && /^(Key[WASDC]|Space|Shift|Arrow)/.test(e.code)) capture()
      if (e.repeat || e.metaKey || e.ctrlKey) return
      // Mientras se le pone nombre a un pin, las letras son letras.
      if (e.target instanceof HTMLInputElement && e.target.type === 'text' && e.code !== 'Escape') return
      if (e.code === 'KeyM') mute()
      if (e.code === 'Escape') {
        // La misma tecla pausa y sigue. Algunos navegadores avisan dos veces del mismo Esc: ese eco no cuenta.
        if (playing) pause()
        else if (!started) setView('inicio')
        else if (ready && !change.busy && performance.now() - pausedAt.current > 350) play()
        return
      }
      if (e.code === 'Enter' && ready && !playing && !change.busy && (view === 'inicio' || view === 'Mapa') && document.activeElement === document.body) { e.preventDefault(); play(); return }
      if (e.code === 'KeyR' && ready && started && !playing && !change.busy) { play(); game.current?.input.press('KeyR'); return }
      if (e.code === 'Tab' && !e.shiftKey && started && !playing && view === 'Mapa' && document.activeElement === document.body) { e.preventDefault(); play(); return }
      if (!playing) return
      if (e.code === 'KeyL') setPrefs((p) => ({ ...p, labels: NEXT[p.labels] }))
      if (e.code === 'Enter') { e.preventDefault(); skip() }
      if (e.code === 'Tab') { e.preventDefault(); pause() }
    }
    const keyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt' && altUnlock.current) {
        altUnlock.current = false
        if (playing && !touch) capture()
      }
    }
    const hide = () => { game.current?.sound.setAwake(!document.hidden); if (document.hidden) pause() }
    document.addEventListener('pointerlockchange', lock)
    document.addEventListener('keydown', keyDown)
    document.addEventListener('keyup', keyUp)
    document.addEventListener('visibilitychange', hide)
    return () => {
      document.removeEventListener('pointerlockchange', lock)
      document.removeEventListener('keydown', keyDown)
      document.removeEventListener('keyup', keyUp)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [pause, play, mute, skip, capture, touch, playing, ready, started, view, change.busy])

  const pct = Math.round(load.f * 100)
  return (
    <div className={css.stage} lang="es">
      <canvas ref={canvas} className={css.canvas} aria-label="Popayán en 3D" onClick={() => { if (playing) { altUnlock.current = false; capture() } }} />
      {playing && <i className={css.enter} aria-hidden />}
      {playing && hud && (
        <Flight
          game={game}
          mount={mount}
          hud={hud}
          meters={prefs.meters}
          touch={touch}
          step={step}
          fresh={fresh}
          almost={almost}
          toppled={toppled}
          pause={pause}
          skip={skip}
        />
      )}
      {!playing && (error || !ready ? (
        <main className={css.cover}>
          <Title condor={condorLink} />
          {error ? <><Pigeon pose="atras" className={css.birdError} /><div className={css.failed} role="alert"><button className={css.go} onClick={() => location.reload()}>Reintentar</button><p>{error}</p></div></>
            : <div className={css.loading} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={load.m}><p>{load.m}<span>{pct} %</span></p><p style={{ clipPath: `inset(0 ${100 - load.f * 100}% 0 0)` }} aria-hidden>{load.m}<span>{pct} %</span></p></div>}
        </main>
      ) : (
        <>
          {view === 'inicio' && <main className={`${css.cover} ${css.live}`}><Title condor={condorLink} /></main>}
          {view === 'Mapa' && (
            <MapView
              title={started ? 'Pausa' : 'Mapa'} here={here} done={album.sites} dest={dest} setDest={setDest} selected={selected} select={setSelected}
              fastTravel={fastTravel} pins={pins} addPin={addPin} renamePin={renamePin} removePin={removePin}
            />
          )}
          {view === 'Álbum' && <AlbumView album={album} locate={(index) => { setSelected({ kind: 'site', index }); setView('Mapa') }} />}
          {view === 'Ajustes' && <SettingsView prefs={prefs} set={adjust} go={setView} />}
          {view === 'Controles' && <ControlsView touch={touch} go={setView} />}
          {view === 'Más opciones' && <MoreView prefs={prefs} set={set} improve={improve} change={change} touch={touch} sites={album.sites.length} empty={empty} go={setView} />}
          {view === 'Créditos' && <CreditsView go={setView} />}
          <Bar view={view} go={(v) => { setSelected(null); setView(v === view && !started ? 'inicio' : v) }} play={play} label={started ? 'Seguir' : 'Volar'} busy={!!change.busy} />
        </>
      ))}
    </div>
  )
}
