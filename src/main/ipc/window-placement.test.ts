// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WM_ENTERSIZEMOVE, WindowPlacement, halfOf, placeAfterDrag, placementOf, type DragStart } from './window-placement'
import type { Rect } from './window-state'

const big = { bounds: { x: 0, y: 0, width: 2560, height: 1440 }, workArea: { x: 0, y: 0, width: 2560, height: 1392 } }
const small = { bounds: { x: -1920, y: 195, width: 1920, height: 1080 }, workArea: { x: -1920, y: 195, width: 1920, height: 1032 } }
const normal: Rect = { x: 300, y: 200, width: 1600, height: 1000 }

const start = (overrides: Partial<DragStart> = {}): DragStart => ({ bounds: normal, normal, fill: 'none', workArea: big.workArea, ...overrides })
const maximized = start({ bounds: big.workArea, fill: 'maximized' })

function inside(rect: Rect, area: Rect): boolean {
  return rect.x >= area.x && rect.y >= area.y && rect.x + rect.width <= area.x + area.width && rect.y + rect.height <= area.y + area.height
}

describe('placeAfterDrag', () => {
  it('leaves a window moved within its display alone', () => {
    expect(placeAfterDrag(start(), { ...normal, x: 500 }, { x: 700, y: 210 }, big)).toBeNull()
  })

  it('resizes a window in proportion to the display it lands on, and back', () => {
    const there = placeAfterDrag(start(), { ...normal, x: -1700, y: 300 }, { x: -900, y: 320 }, small)!
    expect(there).toMatchObject({ fill: 'none', normal: { width: 1200, height: 741 } })
    expect(inside(there.normal, small.workArea)).toBe(true)
    // Grabbed in the middle, still held in the middle.
    expect(there.normal.x + there.normal.width / 2).toBe(-900)

    const from = start({ bounds: there.normal, normal: there.normal, workArea: small.workArea })
    const back = placeAfterDrag(from, { ...there.normal, x: 200, y: 100 }, { x: 800, y: 120 }, big)!
    expect(back.normal.width).toBe(1600)
    expect(Math.abs(back.normal.height - 1000)).toBeLessThanOrEqual(1)
  })

  it('maximizes a maximized window on the display it lands on', () => {
    const placement = placeAfterDrag(maximized, { ...big.workArea, x: -1920, y: 195 }, { x: -600, y: 220 }, small)!
    expect(placement).toMatchObject({ fill: 'maximized', normal: { width: 1200, height: 741 } })
    expect(inside(placement.normal, small.workArea)).toBe(true)
  })

  it('gives a maximized window dragged on its own display its normal size, but not for a shaky click', () => {
    expect(placeAfterDrag(maximized, { ...big.workArea, x: 200, y: 300 }, { x: 1480, y: 320 }, big)).toEqual({
      fill: 'none',
      normal: { x: 680, y: 300, width: 1600, height: 1000 }
    })
    expect(placeAfterDrag(maximized, { ...big.workArea, x: 5, y: 3 }, { x: 1000, y: 20 }, big)).toEqual({ fill: 'maximized', normal })
  })

  it('snaps at the top and at the sides, keeping the normal bounds', () => {
    expect(placeAfterDrag(start(), { ...normal, y: -10 }, { x: 900, y: 0 }, big)).toEqual({ fill: 'maximized', normal })
    expect(placeAfterDrag(start(), { ...normal, x: -800 }, { x: 0, y: 400 }, big)).toEqual({ fill: 'left', normal })
    expect(placeAfterDrag(start(), { ...normal, x: 1700 }, { x: 2559, y: 400 }, big)).toEqual({ fill: 'right', normal })
    expect(halfOf(big.workArea, 'right')).toEqual({ x: 1280, y: 0, width: 1280, height: 1392 })
    // Half of a small display is less than the window may be.
    expect(halfOf({ x: 0, y: 0, width: 1366, height: 728 }, 'right')).toEqual({ x: 466, y: 0, width: 900, height: 728 })
  })
})

class FakeWindow {
  bounds: Rect = { ...normal }
  fullScreen = false
  minimized = false
  enter: () => void = () => undefined
  private listeners = new Map<string, () => void>()

  hookWindowMessage = vi.fn((message: number, callback: () => void) => {
    if (message === WM_ENTERSIZEMOVE) this.enter = callback
  })
  on = (event: string, listener: () => void) => void this.listeners.set(event, listener)
  emit = (event: string) => this.listeners.get(event)?.()
  getBounds = () => this.bounds
  // What Electron answers for a transparent window after fullscreen or minimizing.
  getNormalBounds = () => this.bounds
  isFullScreen = () => false
  isMinimized = () => this.minimized
  isDestroyed = () => false
  isMaximized = () => false
  setBounds = vi.fn((bounds: Rect) => void (this.bounds = { ...bounds }))
  maximize = vi.fn(() => {
    this.bounds = this.bounds.x < 0 ? small.workArea : big.workArea
    this.emit('maximize')
  })
  unmaximize = vi.fn(() => this.emit('unmaximize'))
}

describe('WindowPlacement', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  function setup(options: { keepOnScreen?: boolean; initiallyMaximized?: boolean } = {}) {
    const window = new FakeWindow()
    const pointer = { x: 0, y: 0 }
    const displays = { all: [big, small] }
    const screenListeners = new Map<string, () => void>()
    const nearest = (x: number) => displays.all.find((display) => (x < 0) === display.bounds.x < 0) ?? displays.all[0]!
    const screen = {
      getCursorScreenPoint: () => pointer,
      getDisplayNearestPoint: () => nearest(pointer.x),
      getDisplayMatching: (rect: Rect) => nearest(rect.x),
      getAllDisplays: () => displays.all,
      on: (event: string, listener: () => void) => screenListeners.set(event, listener),
      off: vi.fn()
    }
    const onChanged = vi.fn()
    const placement = new WindowPlacement(window as never, { screen: screen as never, onChanged, platform: 'win32', ...options })
    const drag = (to: { x: number; y: number }, at: { x: number; y: number }) => {
      window.enter()
      window.bounds = { ...window.bounds, ...to }
      Object.assign(pointer, at)
      window.emit('moved')
    }
    const displaysChanged = () => {
      screenListeners.get('display-metrics-changed')?.()
      vi.advanceTimersByTime(1000)
    }
    return { window, placement, displays, drag, displaysChanged, screenListeners, onChanged }
  }

  it('restores the normal size after fullscreen and after minimizing', () => {
    const { window, placement } = setup()
    placement.toggleMaximize()
    window.bounds = big.bounds
    window.emit('enter-full-screen')
    expect(placement.info()).toEqual({ isMaximized: true, isFullScreen: true })
    expect(placement.capture()).toEqual({ ...normal, isMaximized: true })
    window.bounds = big.workArea
    window.emit('leave-full-screen')
    window.emit('restore')
    expect(placement.info()).toEqual({ isMaximized: true, isFullScreen: false })

    placement.toggleMaximize()
    expect(window.bounds).toEqual(normal)
    expect(placement.capture()).toEqual({ ...normal, isMaximized: false })
  })

  it('does not save the fullscreen or minimized bounds, and leaves full screen alone', () => {
    const { window, placement } = setup()
    window.emit('enter-full-screen')
    window.bounds = big.bounds
    placement.toggleMaximize()
    expect(window.maximize).not.toHaveBeenCalled()
    expect(placement.capture()).toEqual({ ...normal, isMaximized: false })
    window.emit('leave-full-screen')
    window.minimized = true
    window.bounds = { x: -32000, y: -32000, width: 160, height: 28 }
    expect(placement.capture()).toEqual({ ...normal, isMaximized: false })
  })

  it('remembers a saved maximized state before the window is shown', () => {
    expect(setup({ initiallyMaximized: true }).placement.capture()).toEqual({ ...normal, isMaximized: true })
  })

  it('snaps to a half, and gives the normal size back when dragged away', () => {
    const { window, drag, placement } = setup()
    drag({ x: -100, y: 300 }, { x: 0, y: 310 })
    expect(window.bounds).toEqual({ x: 0, y: 0, width: 1280, height: 1392 })
    expect(placement.capture()).toEqual({ ...normal, isMaximized: false })
    drag({ x: 400, y: 300 }, { x: 1040, y: 310 })
    expect(window.bounds).toMatchObject({ width: 1600, height: 1000, y: 300 })
  })

  it('maximizes on the other display and restores there', () => {
    const { window, drag, placement } = setup()
    placement.toggleMaximize()
    drag({ x: -1920, y: 195 }, { x: -900, y: 215 })
    expect(window.bounds).toEqual(small.workArea)
    expect(placement.isMaximized).toBe(true)
    placement.toggleMaximize()
    expect(window.bounds).toMatchObject({ width: 1200, height: 741 })
  })

  it('takes a window resized by its edge as a normal one', () => {
    const { window, placement } = setup()
    placement.toggleMaximize()
    window.enter()
    window.bounds = { x: 0, y: 0, width: 2000, height: 1392 }
    window.emit('resized')
    expect(placement.capture()).toEqual({ x: 0, y: 0, width: 2000, height: 1392, isMaximized: false })
  })

  it('follows a display that changes or goes away', () => {
    const { window, placement, displays, displaysChanged } = setup()
    placement.toggleMaximize()
    const lower = { bounds: { ...big.bounds, height: 1080, width: 1920 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } }
    displays.all = [lower]
    window.maximize.mockImplementation(() => void (window.bounds = lower.workArea))
    displaysChanged()
    expect(window.bounds).toEqual(lower.workArea)

    placement.toggleMaximize()
    window.setBounds({ x: -1800, y: 300, width: 2300, height: 1300 })
    displaysChanged()
    expect(inside(window.bounds, lower.workArea)).toBe(true)
  })

  it('leaves a normal window that still fits where it is', () => {
    const { window, displaysChanged } = setup()
    window.bounds = { ...normal, x: 1500 }
    displaysChanged()
    expect(window.setBounds).not.toHaveBeenCalled()
  })

  it('never brings the off-screen test window onto a display', () => {
    const { window, placement, screenListeners } = setup({ keepOnScreen: false })
    const off = { x: -32000, y: -32000, width: 1280, height: 800 }
    window.bounds = off
    window.maximize.mockImplementation(() => window.emit('maximize'))
    placement.toggleMaximize()
    placement.toggleMaximize()
    window.emit('restore')
    expect(window.bounds).toEqual(off)
    expect(screenListeners.size).toBe(0)
  })

  it('is found by its window', () => {
    const { window, placement } = setup()
    expect(placementOf(window)).toBe(placement)
    expect(placementOf({})).toBeNull()
  })
})
