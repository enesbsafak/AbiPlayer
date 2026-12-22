import type { BrowserWindow, Screen } from 'electron'
import type { WindowStateInfo } from '../../shared/ipc/contract'
import { isStateOnScreen, type Rect, type SavedWindowState } from './window-state'

/*
 * Where the window is and what it goes back to.
 *
 * The window is transparent on Windows, and for such a window Electron
 * imitates maximizing: it only sets the bounds to the work area. Measured on
 * Electron 45, that loses most of what one expects of a maximized window:
 *
 * - After fullscreen or minimizing, `getNormalBounds()` is the maximized size,
 *   so "restore" does nothing and that size is saved for the next start.
 * - `isFullScreen()` is always false.
 * - Dragged to another display it keeps the size of the old one, and is no
 *   longer maximized, without any event.
 * - It has no sizing frame, so Windows does not snap it to screen edges, and
 *   nothing refits it when a display goes away or changes.
 *
 * So main keeps the normal bounds and the state itself. On other platforms
 * the window is a native one and Electron's own answers are used.
 */

/** Sent when the user starts moving or sizing a window. */
export const WM_ENTERSIZEMOVE = 0x0231

const MIN_WIDTH = 900
const MIN_HEIGHT = 600
/** Moved less than this, the title bar was clicked with a shaky hand, not dragged. */
const DRAG_THRESHOLD = 24
/** One change of the displays arrives as several events, and Windows moves windows meanwhile. */
const DISPLAY_SETTLE_MS = 500

interface Point {
  x: number
  y: number
}

interface DisplayArea {
  bounds: Rect
  workArea: Rect
}

/** What the window covers instead of having its normal bounds. */
export type WindowFill = 'none' | 'maximized' | 'left' | 'right'

/** The window as it was when the drag began. */
export interface DragStart {
  bounds: Rect
  normal: Rect
  fill: WindowFill
  workArea: Rect
}

export interface Placement {
  /** The normal bounds; the window takes them when `fill` is `none`. */
  normal: Rect
  fill: WindowFill
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

/** `size` takes the same share of `to` as it had of `from`, and always fits in it. */
function scaleSize(size: Rect, from: Rect, to: Rect): { width: number; height: number } {
  return {
    width: Math.round(Math.min(to.width, Math.max(MIN_WIDTH, (size.width * to.width) / from.width))),
    height: Math.round(Math.min(to.height, Math.max(MIN_HEIGHT, (size.height * to.height) / from.height)))
  }
}

/** `rect` moved, and shrunk if it must be, to lie inside `area`. */
export function fitInto(rect: Rect, area: Rect): Rect {
  const width = Math.min(rect.width, area.width)
  const height = Math.min(rect.height, area.height)
  return {
    x: clamp(rect.x, area.x, area.x + area.width - width),
    y: clamp(rect.y, area.y, area.y + area.height - height),
    width,
    height
  }
}

/** The half of the work area a window snapped to its left or right edge covers. */
export function halfOf(area: Rect, side: 'left' | 'right'): Rect {
  const width = Math.min(area.width, Math.max(MIN_WIDTH, Math.floor(area.width / 2)))
  return { x: side === 'left' ? area.x : area.x + area.width - width, y: area.y, width, height: area.height }
}

/** The screen edge the pointer was let go on, as Windows' own snapping reads it. */
function snapAt(pointer: Point, bounds: Rect): WindowFill {
  if (pointer.y <= bounds.y + 1) return 'maximized'
  if (pointer.x <= bounds.x + 1) return 'left'
  if (pointer.x >= bounds.x + bounds.width - 2) return 'right'
  return 'none'
}

/**
 * Where the window belongs after a drag, or null when it stays as dropped.
 * `display` is the one the pointer let go on.
 *
 * - On a screen edge it snaps: the top maximizes, a side takes that half.
 * - On another display a normal window is resized in proportion to it, a
 *   maximized one is maximized there.
 * - On its own display a maximized or snapped window dragged away gets its
 *   normal size back, under the pointer.
 */
export function placeAfterDrag(start: DragStart, dropped: Rect, pointer: Point, display: DisplayArea): Placement | null {
  const { workArea } = display
  const changedDisplay = !sameRect(start.workArea, workArea)
  const moved = Math.max(Math.abs(dropped.x - start.bounds.x), Math.abs(dropped.y - start.bounds.y))
  if (!changedDisplay && moved < DRAG_THRESHOLD) {
    return start.fill === 'none' ? null : { normal: start.normal, fill: start.fill }
  }

  const { width, height } = scaleSize(start.normal, start.workArea, workArea)
  const snapped = snapAt(pointer, display.bounds)
  const fill = snapped === 'none' && changedDisplay && start.fill === 'maximized' ? 'maximized' : snapped
  if (fill !== 'none') {
    if (!changedDisplay) return { normal: start.normal, fill }
    // Centred: only where a later "restore" puts it.
    const x = Math.round(workArea.x + (workArea.width - width) / 2)
    const y = Math.round(workArea.y + (workArea.height - height) / 2)
    return { normal: { x, y, width, height }, fill }
  }
  if (!changedDisplay && start.fill === 'none') return null

  // The title bar stays under the pointer, at the same share of its width.
  const grabbed = clamp((pointer.x - dropped.x) / dropped.width, 0, 1)
  const x = Math.round(pointer.x - grabbed * width)
  return { normal: fitInto({ x, y: dropped.y, width, height }, workArea), fill: 'none' }
}

type PlacedWindow = Pick<
  BrowserWindow,
  | 'hookWindowMessage'
  | 'on'
  | 'getBounds'
  | 'getNormalBounds'
  | 'setBounds'
  | 'isMaximized'
  | 'maximize'
  | 'unmaximize'
  | 'isFullScreen'
  | 'isMinimized'
  | 'isDestroyed'
>
type Displays = Pick<Screen, 'getCursorScreenPoint' | 'getDisplayNearestPoint' | 'getDisplayMatching' | 'getAllDisplays' | 'on' | 'off'>

export interface WindowPlacementOptions {
  screen: Displays
  /** Maximized or fullscreen changed. */
  onChanged: () => void
  /** The saved state is maximized: remembered until the window is first shown and maximized. */
  initiallyMaximized?: boolean
  /** Bring the window back onto a display when it is off every one. Off in the off-screen test mode. */
  keepOnScreen?: boolean
  platform?: NodeJS.Platform
}

const placements = new WeakMap<object, WindowPlacement>()

export function placementOf(window: object): WindowPlacement | null {
  return placements.get(window) ?? null
}

export class WindowPlacement {
  private normal: Rect
  private fill: WindowFill
  private fullScreen = false
  private drag: DragStart | null = null
  private readonly imitated: boolean
  private readonly screen: Displays
  private readonly keepOnScreen: boolean
  private readonly onChanged: () => void

  constructor(private readonly window: PlacedWindow, options: WindowPlacementOptions) {
    this.screen = options.screen
    this.onChanged = options.onChanged
    this.keepOnScreen = options.keepOnScreen ?? true
    this.imitated = (options.platform ?? process.platform) === 'win32'
    this.normal = window.getBounds()
    this.fill = options.initiallyMaximized || window.isMaximized() ? 'maximized' : 'none'
    placements.set(window, this)

    window.on('maximize', () => {
      if (this.isCovered()) return
      this.fill = 'maximized'
      this.onChanged()
    })
    window.on('unmaximize', () => {
      if (this.isCovered()) return
      this.applyNormal()
    })
    window.on('enter-full-screen', () => {
      this.fullScreen = true
      this.onChanged()
    })
    window.on('leave-full-screen', () => {
      this.fullScreen = false
      this.refit()
      this.onChanged()
    })
    if (this.imitated) this.followUser()
  }

  get isMaximized(): boolean {
    return this.fill === 'maximized'
  }

  get isFullScreen(): boolean {
    return this.fullScreen || this.window.isFullScreen()
  }

  info(): WindowStateInfo {
    return { isMaximized: this.isMaximized, isFullScreen: this.isFullScreen }
  }

  /** What the window should come back as at the next start. */
  capture(): SavedWindowState {
    this.settle()
    const { x, y, width, height } = this.imitated ? this.normal : this.window.getNormalBounds()
    return { x, y, width, height, isMaximized: this.isMaximized }
  }

  /** The title bar's maximize button and its double click. Full screen is left alone. */
  toggleMaximize(): void {
    if (this.isFullScreen) return
    if (this.fill !== 'maximized') {
      this.settle()
      this.window.maximize()
      return
    }
    this.window.unmaximize()
    // No event comes when Electron does not think the window is maximized.
    if (this.isMaximized) this.applyNormal()
  }

  /** Called ahead of fullscreen: the bounds are still the normal ones. */
  settle(): void {
    if (this.fill === 'none' && !this.isCovered()) this.normal = this.window.getBounds()
  }

  private isCovered(): boolean {
    return this.isFullScreen || this.window.isMinimized()
  }

  private applyNormal(): void {
    this.fill = 'none'
    if (this.imitated) {
      if (this.keepOnScreen) this.normal = this.reachable(this.normal)
      this.window.setBounds(this.normal)
    }
    this.onChanged()
  }

  /** Unchanged unless its title bar is off every display or it is larger than the one it is on. */
  private reachable(rect: Rect): Rect {
    const workAreas = this.screen.getAllDisplays().map((display) => display.workArea)
    const area = this.screen.getDisplayMatching(rect).workArea
    const fits = rect.width <= area.width && rect.height <= area.height
    return fits && isStateOnScreen({ ...rect, isMaximized: false }, workAreas) ? rect : fitInto(rect, area)
  }

  private cover(area: Rect): void {
    if (this.fill === 'none') return
    const target = this.fill === 'maximized' ? area : halfOf(area, this.fill)
    if (sameRect(this.window.getBounds(), target)) return
    if (this.fill === 'maximized') this.window.maximize()
    else this.window.setBounds(target)
  }

  /** A maximized or snapped window covers its display again, whatever happened to either. */
  private refit(): void {
    if (!this.imitated || !this.keepOnScreen || this.isCovered() || this.window.isDestroyed()) return
    this.cover(this.screen.getDisplayMatching(this.window.getBounds()).workArea)
  }

  private onDisplaysChanged(): void {
    if (this.window.isDestroyed() || this.isCovered()) return
    if (this.fill !== 'none') {
      this.refit()
      return
    }
    const bounds = this.window.getBounds()
    this.normal = this.reachable(bounds)
    if (!sameRect(bounds, this.normal)) this.window.setBounds(this.normal)
  }

  private followUser(): void {
    const { window, screen } = this
    window.hookWindowMessage(WM_ENTERSIZEMOVE, () => {
      this.settle()
      const bounds = window.getBounds()
      this.drag = this.isFullScreen
        ? null
        : { bounds, normal: this.normal, fill: this.fill, workArea: screen.getDisplayMatching(bounds).workArea }
    })
    // On Windows both come once, when the user lets go; not for `setBounds`.
    window.on('moved', () => this.onDropped())
    window.on('resized', () => {
      this.drag = null
      if (this.isCovered()) return
      const wasFilled = this.fill !== 'none'
      this.fill = 'none'
      this.normal = window.getBounds()
      if (wasFilled) this.onChanged()
    })
    window.on('restore', () => this.refit())

    if (!this.keepOnScreen) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const changed = (): void => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => this.onDisplaysChanged(), DISPLAY_SETTLE_MS)
    }
    screen.on('display-added', changed)
    screen.on('display-removed', changed)
    screen.on('display-metrics-changed', changed)
    window.on('closed', () => {
      if (timer) clearTimeout(timer)
      screen.off('display-added', changed)
      screen.off('display-removed', changed)
      screen.off('display-metrics-changed', changed)
    })
  }

  private onDropped(): void {
    const start = this.drag
    this.drag = null
    if (!start) return
    const pointer = this.screen.getCursorScreenPoint()
    const display = this.screen.getDisplayNearestPoint(pointer)
    const placement = placeAfterDrag(start, this.window.getBounds(), pointer, display)
    if (!placement) {
      this.settle()
      return
    }
    this.normal = placement.normal
    this.fill = placement.fill
    // Also ahead of maximizing: it puts the window on the right display.
    this.window.setBounds(placement.normal)
    this.cover(display.workArea)
    this.onChanged()
  }
}
