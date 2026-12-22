import type { BrowserWindow, Screen } from 'electron'
import type { Rect } from './window-state'

/*
 * Moving the window by its title bar. The window is transparent on Windows,
 * and for such a window Electron imitates maximizing: it only sets the bounds
 * to the work area. Dragged away, it kept that size (2560 px wide on a 1920 px
 * monitor), no longer counted as maximized and had lost its normal size, with
 * no event for any of it. Windows itself does not resize a window between
 * monitors of the same scale factor either. So main settles both on the drop.
 */

/** Sent when the user starts (and ends) moving or sizing a window. */
export const WM_ENTERSIZEMOVE = 0x0231

const MIN_WIDTH = 900
const MIN_HEIGHT = 600
/** A maximized window moved less than this was clicked with a shaky hand, not dragged. */
const DRAG_THRESHOLD = 24

interface Point {
  x: number
  y: number
}

/** The window as it was when the drag began. */
export interface DragStart {
  bounds: Rect
  /** The size it goes back to when it is not maximized. */
  normalBounds: Rect
  isMaximized: boolean
  workArea: Rect
}

export interface DropPlacement {
  bounds: Rect
  maximize: boolean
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

/**
 * Where the window belongs after a drag, or null when it stays as dropped.
 * `workArea` is that of the display the pointer let go on.
 *
 * - Another display: a normal window is resized in proportion to it, a
 *   maximized one is maximized there.
 * - The same display: a maximized window dragged away gets its normal size
 *   back, under the pointer, like any other window.
 */
export function placeAfterDrag(start: DragStart, dropped: Rect, pointer: Point, workArea: Rect): DropPlacement | null {
  const changedDisplay = !sameRect(start.workArea, workArea)
  if (!changedDisplay && !start.isMaximized) return null

  const { width, height } = scaleSize(start.normalBounds, start.workArea, workArea)
  const moved = Math.max(Math.abs(dropped.x - start.bounds.x), Math.abs(dropped.y - start.bounds.y))
  if (start.isMaximized && !changedDisplay && moved < DRAG_THRESHOLD) {
    return { bounds: start.normalBounds, maximize: true }
  }
  if (start.isMaximized && changedDisplay) {
    // Centred: only where a later "restore" puts it.
    const x = Math.round(workArea.x + (workArea.width - width) / 2)
    const y = Math.round(workArea.y + (workArea.height - height) / 2)
    return { bounds: { x, y, width, height }, maximize: true }
  }

  // The title bar stays under the pointer, at the same share of its width.
  const grabbed = clamp((pointer.x - dropped.x) / dropped.width, 0, 1)
  const x = Math.round(clamp(pointer.x - grabbed * width, workArea.x, workArea.x + workArea.width - width))
  const y = Math.round(clamp(dropped.y, workArea.y, workArea.y + workArea.height - height))
  return { bounds: { x, y, width, height }, maximize: false }
}

type DraggableWindow = Pick<
  BrowserWindow,
  'hookWindowMessage' | 'on' | 'getBounds' | 'getNormalBounds' | 'setBounds' | 'isMaximized' | 'maximize' | 'isFullScreen'
>

/** `onRestored`: a maximized window was dragged back to its normal size (Electron sends no event for it). */
export function installDisplayMoves(
  window: DraggableWindow,
  screen: Pick<Screen, 'getCursorScreenPoint' | 'getDisplayNearestPoint' | 'getDisplayMatching'>,
  onRestored: () => void,
  platform: NodeJS.Platform = process.platform
): void {
  if (platform !== 'win32') return
  let start: DragStart | null = null

  window.hookWindowMessage(WM_ENTERSIZEMOVE, () => {
    const bounds = window.getBounds()
    start = window.isFullScreen()
      ? null
      : {
          bounds,
          normalBounds: window.getNormalBounds(),
          isMaximized: window.isMaximized(),
          workArea: screen.getDisplayMatching(bounds).workArea
        }
  })

  // On Windows `moved` comes once, when the user lets go; not for `setBounds`.
  window.on('moved', () => {
    const from = start
    start = null
    if (!from) return
    const pointer = screen.getCursorScreenPoint()
    const placement = placeAfterDrag(from, window.getBounds(), pointer, screen.getDisplayNearestPoint(pointer).workArea)
    if (!placement) return
    window.setBounds(placement.bounds)
    if (placement.maximize) window.maximize()
    else if (from.isMaximized) onRestored()
  })
}
