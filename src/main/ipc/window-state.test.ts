// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_WINDOW_STATE,
  isStateOnScreen,
  parseWindowState,
  type Rect
} from './window-state'

describe('parseWindowState', () => {
  it('falls back to defaults for malformed data', () => {
    expect(parseWindowState(null)).toEqual(DEFAULT_WINDOW_STATE)
    expect(parseWindowState({ width: 'wide', height: -5, isMaximized: 'yes' })).toEqual(DEFAULT_WINDOW_STATE)
  })

  it('keeps valid values and enforces the minimum size', () => {
    expect(parseWindowState({ x: 10.4, y: 20, width: 500, height: 2000, isMaximized: true })).toEqual({
      x: 10,
      y: 20,
      width: 900,
      height: 2000,
      isMaximized: true
    })
  })
})

describe('isStateOnScreen', () => {
  const workAreas: Rect[] = [{ x: 0, y: 0, width: 1920, height: 1040 }]

  it('accepts a position on a display and rejects one on a disconnected monitor', () => {
    expect(isStateOnScreen({ x: 100, y: 100, width: 1280, height: 800, isMaximized: false }, workAreas)).toBe(true)
    expect(isStateOnScreen({ x: 2500, y: 100, width: 1280, height: 800, isMaximized: false }, workAreas)).toBe(false)
    expect(isStateOnScreen({ width: 1280, height: 800, isMaximized: false }, workAreas)).toBe(true)
  })
})
