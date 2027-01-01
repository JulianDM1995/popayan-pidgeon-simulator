/* eslint-disable @next/next/no-img-element -- láminas ya en webp a su tamaño */
'use client'

import { useState, type CSSProperties, type ReactNode } from 'react'

import { LANDMARKS } from '@/game/landmarks'
import { canFill, installed } from './fullscreen'
import css from './game.module.css'
import { photo, Pigeon, TOTAL } from './parts'
import type { Album, Prefs } from './store'

export const TABS = ['Mapa', 'Álbum', 'Ajustes'] as const
const ROWS_OF_SETTINGS = ['Controles', 'Más opciones', 'Créditos'] as const
export type View = 'inicio' | (typeof TABS)[number] | (typeof ROWS_OF_SETTINGS)[number]
type Go = (v: View) => void

/** La barra de abajo: siempre la misma, en la portada, en la pausa y en cada pantalla. */
export function Bar({ view, go, play, label, busy }: { view: View; go: Go; play: () => void; label: string; busy: boolean }) {
  const tab = (ROWS_OF_SETTINGS as readonly string[]).includes(view) ? 'Ajustes' : view
  return (
    <nav className={css.bar} aria-label="Menú">
      <button className={css.go} onClick={play} disabled={busy}>{label}</button>
      <div className={css.tabs}>{TABS.map((v) => <button key={v} aria-current={v === tab ? 'page' : undefined} onClick={() => go(v)}>{v}</button>)}</div>
    </nav>
  )
}

const Chevron = ({ back }: { back?: boolean }) => <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={back ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} /></svg>

export function Sheet({ title, note, back, children }: { title: string; note?: string; back?: Go; children: ReactNode }) {
  return <main className={css.sheet}>{back && <button className={css.back} onClick={() => back('Ajustes')}><Chevron back />Ajustes</button>}<header><h1>{title}</h1>{note && <p>{note}</p>}</header>{children}</main>
}

export function AlbumView({ album, locate }: { album: Album; locate: (i: number) => void }) {
  return (
    <Sheet title="Álbum" note={`${album.sites.length} de ${TOTAL}`}>
      <ol className={css.album}>
        {LANDMARKS.map((l, i) => {
          const ok = album.sites.includes(l.name)
          return <li key={l.name}><button data-done={ok || undefined} onClick={() => locate(i)} aria-label={`${l.name}, ${ok ? 'bautizado' : 'sin bautizar'}. Ver en el mapa`}>{ok ? <img src={photo(i)} alt="" draggable={false} loading="lazy" /> : <i />}<span>{l.name}</span></button></li>
        })}
      </ol>
    </Sheet>
  )
}

const ACTIONS: Record<string, string> = { Esc: 'Pausar y seguir', Tab: 'Mapa', Q: 'Arrullar', W: 'Adelante', E: 'Posarse', R: 'A la cúpula', A: 'Izquierda', S: 'Atrás', D: 'Derecha', F: 'Popó', L: 'Sitios', C: 'Bajar', M: 'Sonido', Shift: 'Volar rápido', Espacio: 'Despegar y subir' }
/** Filas del teclado: desplazamiento, y cada tecla con su ancho en teclas normales. */
const ROWS: [number, [string, number][]][] = [
  [0, [['Esc', 1]]], [0, [['Tab', 1.33], ...[...'QWERTYUIOP'].map((k): [string, number] => [k, 1])]], [1.72, [...'ASDFGHJKL'].map((k): [string, number] => [k, 1])],
  [0, [['Shift', 2.18], ...[...'ZXCVBNM'].map((k): [string, number] => [k, 1])]], [3.41, [['Espacio', 5.46]]],
]
const PADS: [string, string][] = [['Palanca izquierda', 'Volar o caminar. Hasta el borde: rápido'], ['Arrastrar', 'Mirar y apuntar el vuelo'], ['Palanca derecha', 'Subir y bajar. Hacia arriba también despega'], ['Tocar un techo', 'La paloma va y se posa ahí'], ['Doble toque', 'Popó, para bautizar'], ['Minimapa', 'Abrir el mapa y pausar']]

export function ControlsView({ touch, go }: { touch: boolean; go: Go }) {
  const list = touch ? PADS : Object.entries(ACTIONS)
  return (
    <Sheet title="Controles" back={go}>
      {!touch && (
        <div className={css.board}>
          <div>{ROWS.map(([shift, keys], i) => <div key={i} style={{ marginLeft: `calc(var(--k) * ${shift})` }}>{keys.map(([k, w]) => <span key={k} className={ACTIONS[k] ? css.on : undefined} style={{ width: `calc(var(--k) * ${w})` }}><b>{k}</b>{ACTIONS[k]}</span>)}</div>)}</div>
          <section><svg viewBox="0 0 104 150" aria-hidden><rect x="3" y="3" width="98" height="144" rx="49" fill="#fff" stroke="currentColor" strokeWidth="6" /><path d="M52 30v24" stroke="currentColor" strokeWidth="8" strokeLinecap="round" /></svg><h2>Ratón</h2><p>Mira y apunta el vuelo. Con un clic se posa donde está el círculo.</p></section>
        </div>
      )}
      <dl className={touch ? css.list : `${css.list} ${css.narrow}`}>{list.map(([k, t]) => <div key={k}><dt>{k}</dt><dd>{t}</dd></div>)}</dl>
    </Sheet>
  )
}

function Choice<T extends string>({ title, options, value, set, help, disabled }: { title: string; options: [T, string][]; value: T; set: (v: T) => void; help?: ReactNode; disabled?: boolean }) {
  return <fieldset className={css.choice} disabled={disabled}><legend>{title}</legend><div>{options.map(([v, t]) => <button key={v} aria-pressed={v === value} onClick={() => set(v)}>{t}</button>)}</div>{help && <p role="status">{help}</p>}</fieldset>
}
const Slider = ({ title, value, set }: { title: string; value: number; set: (v: number) => void }) => <label className={css.slider}><span>{title}</span><input type="range" min={0} max={100} value={value} style={{ '--v': `${value}%` } as CSSProperties} onChange={(e) => set(Number(e.target.value))} /></label>
const Switch = ({ title, on, set, help }: { title: string; on: boolean; set: (v: boolean) => void; help?: string }) => <button role="switch" aria-checked={on} className={css.switch} onClick={() => set(!on)}><span>{title}{help && <small>{help}</small>}</span><i /></button>

export function SettingsView({ prefs, set, go }: { prefs: Prefs; set: (p: Partial<Prefs>) => void; go: Go }) {
  return (
    <Sheet title="Ajustes">
      <div className={css.settings}>
        <Slider title="Volumen" value={prefs.volume} set={(volume) => set({ volume })} />
        <Slider title="Música" value={prefs.music} set={(music) => set({ music })} />
        <Slider title="Sensibilidad" value={prefs.sens} set={(sens) => set({ sens })} />
        <div>
          {canFill() ? <Switch title="Pantalla completa" on={prefs.fill} set={(fill) => set({ fill })} />
            : !installed() && <p className={css.tip}><b>Pantalla completa</b>En iPhone: toca Compartir, luego «Agregar a inicio», y abre el juego desde ese ícono.</p>}
          <Switch title="Atardecer" on={prefs.dusk} set={(dusk) => set({ dusk })} help="Vuela con el sol bajo y las sombras largas. Le exige más al teléfono." />
          <Switch title="Ayudas de vuelo" on={!prefs.learned} set={(on) => set({ learned: !on })} help="Los avisos que enseñan qué tecla usar." />
          <Switch title="Velocidad y altura" on={prefs.meters} set={(meters) => set({ meters })} />
          <Switch title="Dejar mi rastro" on={prefs.share} set={(share) => set({ share })} help="Tu ruta se suma a los vuelos de todos, sin tu nombre ni nada que diga quién eres." />
        </div>
        <ul>{ROWS_OF_SETTINGS.map((v) => <li key={v}><button onClick={() => go(v)}>{v}<Chevron /></button></li>)}</ul>
      </div>
      <Pigeon pose="lado" className={css.birdSettings} />
    </Sheet>
  )
}

export function MoreView({ prefs, set, improve, change, touch, sites, empty, go }: { prefs: Prefs; set: (p: Partial<Prefs>) => void; improve: (on: boolean) => void; change: { busy: string; error: string }; touch: boolean; sites: number; empty: () => void; go: Go }) {
  const [sure, setSure] = useState(false)
  return (
    <Sheet title="Más opciones" back={go}>
      <div className={css.more}>
        <Choice title="Sitios de interés" value={prefs.labels} set={(labels) => set({ labels })} options={[['nombres', 'Con nombre'], ['puntos', 'Solo puntos'], ['nada', 'Ocultos']]} />
        <Choice title="Mapa de la ciudad" value={prefs.improved ? 'si' : 'no'} set={(v) => { if ((v === 'si') !== prefs.improved) improve(v === 'si') }} options={[['si', 'Mejorado'], ['no', 'Escaneo original']]} disabled={!!change.busy} help={change.busy || change.error || undefined} />
        <Choice title="Subir la mirada" value={prefs.invert ? 'abajo' : 'arriba'} set={(v) => set({ invert: v === 'abajo' })} options={touch ? [['arriba', 'Dedo arriba'], ['abajo', 'Dedo abajo']] : [['arriba', 'Ratón arriba'], ['abajo', 'Ratón abajo']]} />
        {sure ? <div className={css.sure}><p>{sites === 1 ? 'Se borran la foto que tienes' : `Se borran tus ${sites} fotos`} y la cuenta de popós.</p><button className={css.danger} onClick={() => { empty(); setSure(false) }}>Sí, vaciar</button><button onClick={() => setSure(false)}>Conservarlo</button></div>
          : <button className={css.danger} disabled={!sites} onClick={() => setSure(true)}>Vaciar el álbum</button>}
      </div>
    </Sheet>
  )
}

export function CreditsView({ go }: { go: Go }) {
  return (
    <Sheet title="Créditos" back={go}>
      <dl className={css.credits}>
        <dt>Colaboradores</dt><dd>Manuel Mosquera: fotos y videos de referencia del Parque Julio Arboleda.</dd>
        <dt>Música</dt><dd><a href="https://www.youtube.com/watch?v=X-Y-1arBs24">OneDotFive</a>, de Julián Medina.</dd>
        <dt>Mapa</dt><dd><a href="https://sketchfab.com/3d-models/popayan-sector-historico-eb89a230969646b1bce9f5fcbee93775">POPAYAN Sector Histórico</a>, de hernandoortega. <a href="https://creativecommons.org/licenses/by/4.0/deed.es">CC BY 4.0</a>, modificado.</dd>
        <dt>Plaza, iglesias y puente</dt><dd>Remodelados a partir de <a href="https://commons.wikimedia.org/wiki/Category:Popay%C3%A1n">fotos de Wikimedia Commons</a>, de Bernard Gagnon y otros autores. Varias licencias CC.</dd>
        <dt>Estatua de Belalcázar</dt><dd>Modelada a partir de fotos de <a href="https://commons.wikimedia.org/wiki/File:Monumento_a_Sebastian_de_Belalcazar_-_Morro_de_Tulc%C3%A1n_01.jpg">Sahaquiel9102</a> (<a href="https://creativecommons.org/licenses/by-sa/4.0/deed.es">CC BY-SA 4.0</a>) y Eljuli91 (<a href="https://creativecommons.org/licenses/by-sa/3.0/deed.es">CC BY-SA 3.0</a>). La original es de Victorio Macho.</dd>
        <dt>Parque Julio Arboleda</dt><dd>Modelado a partir de fotos de <a href="https://commons.wikimedia.org/wiki/File:Parque_Julio_Arboleda_Popay%C3%A1n.jpg">DavidSMSilva</a> y <a href="https://commons.wikimedia.org/wiki/File:Julio_Arboleda_02b.jpg">Julian David Muñoz Ortega</a> (<a href="https://creativecommons.org/licenses/by-sa/4.0/deed.es">CC BY-SA 4.0</a>), Aliman5040 (<a href="https://creativecommons.org/licenses/by-sa/3.0/deed.es">CC BY-SA 3.0</a>) y Mientras2014 (<a href="https://creativecommons.org/licenses/by/4.0/deed.es">CC BY 4.0</a>).</dd>
        <dt>Paloma</dt><dd><a href="https://sketchfab.com/3d-models/ddd5ef4a94eb4159937a9de25c45697c">Pigeon</a>, de kenchoo, basada en <a href="https://sketchfab.com/3d-models/640af0b61ea9454da08d4b75cb6bb6ae">Pigeon #1</a>, de nmcbc, y <a href="https://sketchfab.com/3d-models/f1397b88dc6744578767fa3253ac7bbc">Animated pigeon</a>, de xyina124. <a href="https://creativecommons.org/licenses/by/4.0/deed.es">CC BY 4.0</a>, modificadas.</dd>
        <dt>Vías y ubicación de los sitios</dt><dd>© colaboradores de <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> (ODbL 1.0). Trazado ajustado con recorridos locales.</dd>
      </dl>
    </Sheet>
  )
}
