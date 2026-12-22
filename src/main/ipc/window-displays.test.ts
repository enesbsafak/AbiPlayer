import { describe, expect, it, vi } from 'vitest'
import { installDisplayMoves, placeAfterDrag, type DragStart } from './window-displays'
import type { Rect } from './window-state'

const big: Rect = { x: 0, y: 0, width: 2560, height: 1392 }
const small: Rect = { x: -1920, y: 195, width: 1920, height: 1032 }
const normal: Rect = { x: 300, y: 200, width: 1600, height: 1000 }

const start = (overrides: Partial<DragStart> = {}): DragStart => ({
  bounds: normal,
  normalBounds: normal,
  isMaximized: false,
  workArea: big,
  ...overrides
})
const maximized = start({ bounds: big, isMaximized: true })

function inside(rect: Rect, area: Rect): boolean {
  return rect.x >= area.x && rect.y >= area.y && rect.x + rect.width <= area.x + area.width && rect.y + rect.height <= area.y + area.height
}

describe('placeAfterDrag', () => {
  it('leaves a window moved within its display alone', () => {
    expect(placeAfterDrag(start(), { ...normal, x: 500 }, { x: 700, y: 210 }, big)).toBeNull()
  })

  it('resizes a window in proportion to the display it lands on, and back', () => {
    const there = placeAfterDrag(start(), { ...normal, x: -1700, y: 300 }, { x: -900, y: 320 }, small)!
    expect(there).toMatchObject({ maximize: false, bounds: { width: 1200, height: 741 } })
    expect(inside(there.bounds, small)).toBe(true)
    // Grabbed in the middle, still held in the middle.
    expect(there.bounds.x + there.bounds.width / 2).toBe(-900)

    const back = placeAfterDrag(
      start({ bounds: there.bounds, normalBounds: there.bounds, workArea: small }),
      { ...there.bounds, x: 200, y: 100 },
      { x: 800, y: 120 },
      big
    )!
    expect(back.bounds.width).toBe(1600)
    expect(Math.abs(back.bounds.height - 1000)).toBeLessThanOrEqual(1)
  })

  it('maximizes a maximized window on the display it lands on', () => {
    const placement = placeAfterDrag(maximized, { ...big, x: -1920, y: 195 }, { x: -600, y: 220 }, small)!
    expect(placement.maximize).toBe(true)
    expect(placement.bounds).toMatchObject({ width: 1200, height: 741 })
    expect(inside(placement.bounds, small)).toBe(true)
  })

  it('gives a maximized window dragged on its own display its normal size, but not for a shaky click', () => {
    const placement = placeAfterDrag(maximized, { ...big, x: 200, y: 300 }, { x: 1480, y: 320 }, big)!
    expect(placement).toEqual({ maximize: false, bounds: { x: 680, y: 300, width: 1600, height: 1000 } })
    expect(placeAfterDrag(maximized, { ...big, x: 5, y: 3 }, { x: 1000, y: 20 }, big)).toEqual({ maximize: true, bounds: normal })
  })

  it('never goes below the minimum size', () => {
    const tiny: Rect = { x: 0, y: 0, width: 900, height: 600 }
    const placement = placeAfterDrag(start({ bounds: tiny, normalBounds: tiny }), { ...tiny, x: -1500, y: 400 }, { x: -1000, y: 410 }, small)!
    expect(placement.bounds).toMatchObject({ width: 900, height: 600 })
  })
})

describe('installDisplayMoves', () => {
  function setup(platform: NodeJS.Platform = 'win32') {
    let enter: () => void = () => undefined
    let moved: () => void = () => undefined
    const state = { bounds: big, maximized: true }
    const window = {
      hookWindowMessage: vi.fn((_message: number, callback: () => void) => (enter = callback)),
      on: vi.fn((_event: string, callback: () => void) => (moved = callback)),
      getBounds: () => state.bounds,
      getNormalBounds: () => (state.maximized ? normal : state.bounds),
      setBounds: vi.fn(),
      isMaximized: () => state.maximized,
      isFullScreen: () => false,
      maximize: vi.fn()
    }
    const pointer = { x: 1480, y: 320 }
    const screen = {
      getCursorScreenPoint: () => pointer,
      getDisplayNearestPoint: () => ({ workArea: pointer.x < 0 ? small : big }),
      getDisplayMatching: () => ({ workArea: big })
    }
    const onRestored = vi.fn()
    installDisplayMoves(window as never, screen as never, onRestored, platform)
    const drag = (x: number, y: number) => {
      enter()
      state.bounds = { ...state.bounds, x, y }
      state.maximized = false
      moved()
    }
    return { window, pointer, onRestored, drag }
  }

  it('maximizes on the new display with the normal size set first', () => {
    const { window, pointer, onRestored, drag } = setup()
    pointer.x = -600
    drag(-1920, 195)
    expect(window.setBounds).toHaveBeenCalledWith(expect.objectContaining({ width: 1200, height: 741 }))
    expect(window.setBounds.mock.invocationCallOrder[0]!).toBeLessThan(window.maximize.mock.invocationCallOrder[0]!)
    expect(onRestored).not.toHaveBeenCalled()
  })

  it('reports a maximized window dragged back to its normal size', () => {
    const { window, onRestored, drag } = setup()
    drag(200, 300)
    expect(window.setBounds).toHaveBeenCalledWith(expect.objectContaining({ width: 1600, height: 1000 }))
    expect(window.maximize).not.toHaveBeenCalled()
    expect(onRestored).toHaveBeenCalledTimes(1)
  })

  it('stays out of the way on other platforms', () => {
    expect(setup('darwin').window.hookWindowMessage).not.toHaveBeenCalled()
  })
})
