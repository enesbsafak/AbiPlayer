// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { HTCAPTION, WM_NCLBUTTONDBLCLK, installCaptionDoubleClick, readHitTest } from './window'

function fakeWindow() {
  const hooks = new Map<number, (wParam: Buffer, lParam: Buffer) => void>()
  return {
    hooks,
    hookWindowMessage: vi.fn((message: number, callback: (wParam: Buffer, lParam: Buffer) => void) => {
      hooks.set(message, callback)
    })
  }
}

function wParam(value: number): Buffer {
  const buffer = Buffer.alloc(8)
  buffer.writeUInt32LE(value, 0)
  return buffer
}

describe('installCaptionDoubleClick (F1-39)', () => {
  it('toggles the window on a non-client double click on the caption (the drag region)', () => {
    const window = fakeWindow()
    const toggle = vi.fn()
    installCaptionDoubleClick(window, toggle, 'win32')
    const hook = window.hooks.get(WM_NCLBUTTONDBLCLK)
    expect(hook).toBeDefined()

    hook!(wParam(HTCAPTION), Buffer.alloc(8))
    expect(toggle).toHaveBeenCalledTimes(1)
    hook!(wParam(HTCAPTION), Buffer.alloc(8))
    expect(toggle).toHaveBeenCalledTimes(2)
  })

  it('ignores double clicks on other parts of the frame', () => {
    const window = fakeWindow()
    const toggle = vi.fn()
    installCaptionDoubleClick(window, toggle, 'win32')
    const HTCLIENT = 1
    const HTTOP = 12
    window.hooks.get(WM_NCLBUTTONDBLCLK)!(wParam(HTCLIENT), Buffer.alloc(8))
    window.hooks.get(WM_NCLBUTTONDBLCLK)!(wParam(HTTOP), Buffer.alloc(8))
    expect(toggle).not.toHaveBeenCalled()
  })

  it('hooks nothing outside Windows', () => {
    const window = fakeWindow()
    const toggle = vi.fn()
    installCaptionDoubleClick(window, toggle, 'darwin')
    expect(window.hookWindowMessage).not.toHaveBeenCalled()
  })

  it('reads the hit-test code from a pointer-sized WPARAM', () => {
    expect(readHitTest(wParam(2))).toBe(2)
    expect(readHitTest(Buffer.alloc(2))).toBeNull()
  })
})
