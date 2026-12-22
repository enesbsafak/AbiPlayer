export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface SavedWindowState {
  x?: number
  y?: number
  width: number
  height: number
  isMaximized: boolean
}

export const DEFAULT_WINDOW_STATE: SavedWindowState = { width: 1280, height: 800, isMaximized: false }
const MIN_WIDTH = 900
const MIN_HEIGHT = 600
const MAX_DIMENSION = 100_000

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Validates window-state.json field by field; anything malformed falls back to the default. */
export function parseWindowState(raw: unknown): SavedWindowState {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_WINDOW_STATE }
  const data = raw as Record<string, unknown>

  const width = isFiniteNumber(data.width) && data.width > 0 && data.width < MAX_DIMENSION ? data.width : null
  const height = isFiniteNumber(data.height) && data.height > 0 && data.height < MAX_DIMENSION ? data.height : null
  const state: SavedWindowState = {
    width: Math.max(MIN_WIDTH, Math.round(width ?? DEFAULT_WINDOW_STATE.width)),
    height: Math.max(MIN_HEIGHT, Math.round(height ?? DEFAULT_WINDOW_STATE.height)),
    isMaximized: data.isMaximized === true
  }

  if (isFiniteNumber(data.x) && isFiniteNumber(data.y)) {
    state.x = Math.round(data.x)
    state.y = Math.round(data.y)
  }
  return state
}

/** True when at least the title bar area of the saved position lands on one of the work areas. */
export function isStateOnScreen(state: SavedWindowState, workAreas: Rect[]): boolean {
  if (state.x === undefined || state.y === undefined) return true
  const { x: left, y: top } = state
  return workAreas.some(
    ({ x, y, width, height }) =>
      left + state.width > x + 50 && left < x + width - 50 && top >= y - 10 && top < y + height - 50
  )
}
