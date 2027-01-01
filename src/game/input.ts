/** Teclado, ratón, mando y táctil, reducidos a una sola intención por cuadro. */
export type Intent = { x: number; y: number; up: number; fast: boolean; flap?: boolean; glide?: boolean; perch: boolean; coo: boolean; poop: boolean; reset: boolean; lookX: number; lookY: number }

const PREVENT = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'])

/** Dos toques en menos de esto, y casi en el mismo sitio, son uno doble. */
const DOUBLE = { ms: 320, px: 70 }

export class Input {
  private keys = new Set<string>()
  private pressed = new Set<string>()
  // Teclas de pantalla independientes del teclado físico. Un clic corto también mueve el ave.
  private pointers = new Map<number, string>()
  private taps = new Map<string, number>()
  private look = { x: 0, y: 0 }
  private off = new AbortController()
  private padPrev: boolean[] = []
  /** Lo escriben los controles táctiles de la interfaz. */
  touch = { x: 0, y: 0, up: 0, fast: false }
  /** Un toque corto en la pantalla, sin arrastrar: ahí se quiere posar. */
  tap: { x: number; y: number } | null = null
  /** El primer toque espera por si viene otro: solo es posarse, doble es popó. */
  private first: { x: number; y: number; at: number } | null = null
  private second = false
  enabled = false
  /** Ajustes de quien juega: cuánto gira la mirada y si va invertida arriba y abajo. */
  gain = 1; invert = false

  constructor(private el: HTMLElement, private sens: { mouse: number; touch: number }) {
    const o = { signal: this.off.signal }
    window.addEventListener('keydown', (e) => {
      if (!this.enabled || e.metaKey) return
      if (PREVENT.has(e.code)) e.preventDefault()
      if (!e.repeat) this.pressed.add(e.code)
      this.keys.add(e.code)
    }, o)
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), o)
    window.addEventListener('blur', () => this.clear(), o)
    let drag = -1, px = 0, py = 0, still = true, at = 0, sx = 0, sy = 0
    el.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return
      // Con el ratón atrapado, el clic fija la mira.
      if (document.pointerLockElement === el) { if (e.button === 0) this.pressed.add('KeyE'); return }
      const f = this.first; this.second = !!f && e.timeStamp - f.at < DOUBLE.ms && Math.hypot(e.clientX - f.x, e.clientY - f.y) < DOUBLE.px
      drag = e.pointerId; px = e.clientX; py = e.clientY; still = true; at = e.timeStamp; sx = px; sy = py
      try { el.setPointerCapture(e.pointerId) } catch { /* el puntero ya se soltó */ }
    }, o)
    window.addEventListener('pointermove', (e) => {
      if (!this.enabled) return
      if (document.pointerLockElement === el) {
        // Algunos navegadores sueltan un salto enorme al capturar el ratón.
        if (Math.abs(e.movementX) < 400 && Math.abs(e.movementY) < 400) { this.look.x += e.movementX * this.sens.mouse; this.look.y += e.movementY * this.sens.mouse }
      } else if (e.pointerId === drag) {
        if (Math.hypot(e.clientX - sx, e.clientY - sy) > 10) still = false
        const s = e.pointerType === 'touch' ? this.sens.touch : this.sens.mouse * 2
        this.look.x += (e.clientX - px) * s; this.look.y += (e.clientY - py) * s; px = e.clientX; py = e.clientY
      }
    }, o)
    const end = (e: PointerEvent) => {
      if (e.pointerId !== drag) return
      drag = -1
      if (this.enabled && e.type === 'pointerup' && still && e.timeStamp - at < 350) { if (e.pointerType === 'mouse') this.pressed.add('KeyE'); else if (this.second) { this.first = null; this.pressed.add('KeyF') } else { if (this.first) this.tap = { x: this.first.x, y: this.first.y }; this.first = { x: e.clientX, y: e.clientY, at: e.timeStamp } } }
      this.second = false
    }
    window.addEventListener('pointerup', end, o); window.addEventListener('pointercancel', end, o)
  }

  setTouch(t: Partial<Input['touch']>) { Object.assign(this.touch, t) }
  press(code: string) { this.pressed.add(code) }
  hold(pointer: number, code: string) {
    if (!this.enabled) return
    this.pointers.set(pointer, code)
    this.taps.set(code, 0.18)
  }
  release(pointer: number) { this.pointers.delete(pointer) }
  clear() { this.pointers.clear(); this.taps.clear(); this.keys.clear(); this.pressed.clear(); this.tap = this.first = null; this.second = false; this.look.x = this.look.y = 0; this.touch = { x: 0, y: 0, up: 0, fast: false } }

  read(dt: number): Intent {
    if (this.first && !this.second && performance.now() - this.first.at >= DOUBLE.ms) { this.tap = { x: this.first.x, y: this.first.y }; this.first = null }
    const k = (...c: string[]) => c.some((x) => this.keys.has(x) || this.pressed.has(x) || this.taps.has(x)) // un toque más corto que un cuadro también cuenta
    for (const [code, time] of this.taps) {
      if (time <= 0) this.taps.delete(code)
      else this.taps.set(code, time - dt)
    }
    for (const code of this.pointers.values()) this.taps.set(code, Math.max(0, this.taps.get(code) ?? 0))
    const pad = typeof navigator.getGamepads === 'function' && this.enabled ? navigator.getGamepads().find((g) => g?.connected && g.mapping === 'standard') : null
    const b = pad?.buttons.map((q) => q.pressed) ?? []
    for (const [n, code] of [[2, 'KeyE'], [3, 'KeyQ'], [5, 'KeyF'], [8, 'KeyR']] as const) if (b[n] && !this.padPrev[n]) this.pressed.add(code)
    this.padPrev = b
    const p = (c: string) => this.pressed.has(c)
    let x = +k('KeyD', 'ArrowRight') - +k('KeyA', 'ArrowLeft') + this.touch.x
    let y = +k('KeyW', 'ArrowUp') - +k('KeyS', 'ArrowDown') + this.touch.y
    // Control no baja: junto con la W de avanzar, el navegador cierra la pestaña.
    let up = +k('Space') - +k('KeyC') + this.touch.up
    let fast = k('ShiftLeft', 'ShiftRight', 'Sprint') || this.touch.fast
    if (k('Sprint')) y = 1
    const perch = p('KeyE'), coo = p('KeyQ'), poop = p('KeyF'), reset = p('KeyR')
    if (pad) {
      const dz = (v: number) => (Math.abs(v) < 0.14 ? 0 : v)
      x += dz(pad.axes[0]); y -= dz(pad.axes[1])
      this.look.x += dz(pad.axes[2]) * 2.6 * dt; this.look.y += dz(pad.axes[3]) * 2 * dt
      up += +b[0] - +b[1]; fast ||= b[7]
    }
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l }
    const flap = k('KeyB') || !!b[4], glide = k('KeyG') || !!b[6]
    const out = { x, y, flap, glide, up: Math.max(-1, Math.min(1, up)), fast, perch, coo, poop, reset, lookX: this.look.x * this.gain, lookY: this.look.y * this.gain * (this.invert ? -1 : 1) }
    this.look.x = this.look.y = 0
    return out
  }
  /** Los toques esperan aquí hasta que un paso de física los use: ninguno se pierde entre cuadros. */
  consume() { this.pressed.clear() }
  dispose() { this.off.abort() }
}
