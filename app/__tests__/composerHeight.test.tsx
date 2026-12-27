import React, { useState } from 'react'
import { Platform, StyleSheet } from 'react-native'
import { fireEvent, render, screen } from '@testing-library/react-native'
import {
  COMPOSER_MAX_HEIGHT,
  COMPOSER_MIN_HEIGHT,
  Composer,
  clampComposerHeight,
  syncWebTextareaHeight,
  type WebTextareaLike,
} from '../src/chatUi'
import { lightPalette } from '../src/theme'

let mockActiveTextarea: WebTextareaLike | null = null

jest.mock('react-native/Libraries/Components/TextInput/TextInput', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react')
  const MockTextInput = ReactActual.forwardRef((props: Record<string, unknown>, ref: React.ForwardedRef<unknown>) => {
    ReactActual.useImperativeHandle(ref, () => mockActiveTextarea ?? { focus: jest.fn(), blur: jest.fn() })
    return ReactActual.createElement('TextInput', props)
  })
  MockTextInput.displayName = 'TextInput'
  return { __esModule: true, default: MockTextInput }
})
jest.mock('@expo/vector-icons/Ionicons', () => 'Icon')
jest.mock('../src/config', () => ({ API_BASE_URL: 'https://example.test' }))
jest.mock('../src/auth', () => ({ useAuth: () => ({ mediaHeaders: () => ({}) }) }))

function Harness({ disabled = false, initial = '' }: { disabled?: boolean; initial?: string }) {
  const [text, setText] = useState(initial)
  return (
    <Composer
      value={text}
      onChange={setText}
      onSend={() => setText('')}
      onAttach={() => {}}
      placeholder="Message"
      disabled={disabled}
    />
  )
}

/**
 * Mimics Chromium's textarea scrollHeight:
 * - Never smaller than its current CSS box height until height is reset to 0px.
 * - When `getContentHeight` inspects `style.overflowY`, simulates classic Windows
 *   scrollbars narrowing available text width while `overflowY === 'auto'`.
 */
function makeMockTextarea(
  getContentHeight: (hasScrollbar: boolean) => number,
  initialWidth = 420,
): WebTextareaLike & { setWidth: (w: number) => void } {
  let width = initialWidth
  const style = { height: `${COMPOSER_MIN_HEIGHT}px`, overflowY: 'hidden' }
  return {
    style,
    scrollTop: 0,
    get clientWidth() {
      return width
    },
    get scrollHeight() {
      const cssH = parseInt(style.height, 10) || 0
      const boxContentH = Math.max(0, cssH - 2)
      return Math.max(boxContentH, getContentHeight(style.overflowY === 'auto'))
    },
    setWidth(w: number) {
      width = w
    },
  }
}

describe('clampComposerHeight', () => {
  it('holds single-line and small heights at COMPOSER_MIN_HEIGHT without scrolling', () => {
    expect(clampComposerHeight(20, 2)).toEqual({ height: COMPOSER_MIN_HEIGHT, scrollable: false })
    expect(clampComposerHeight(38, 2)).toEqual({ height: COMPOSER_MIN_HEIGHT, scrollable: false })
  })

  it('grows cleanly up to COMPOSER_MAX_HEIGHT for multi-line drafts', () => {
    expect(clampComposerHeight(58, 2)).toEqual({ height: 60, scrollable: false })
    expect(clampComposerHeight(118, 2)).toEqual({ height: COMPOSER_MAX_HEIGHT, scrollable: false })
  })

  it('caps at COMPOSER_MAX_HEIGHT and enables scrolling once content exceeds it', () => {
    expect(clampComposerHeight(119, 2)).toEqual({ height: COMPOSER_MAX_HEIGHT, scrollable: true })
    expect(clampComposerHeight(240, 2)).toEqual({ height: COMPOSER_MAX_HEIGHT, scrollable: true })
  })
})

describe('syncWebTextareaHeight', () => {
  it('grows for multi-line drafts, scrolls past 5 lines preserving scrollTop, and shrinks back after clearing', () => {
    let lines = 1
    const el = makeMockTextarea(() => 18 + lines * 20)

    expect(syncWebTextareaHeight(el)).toEqual({ height: 40, scrollable: false })
    expect(el.style).toEqual({ height: '40px', overflowY: 'hidden' })

    lines = 3
    expect(syncWebTextareaHeight(el)).toEqual({ height: 80, scrollable: false })
    expect(el.style).toEqual({ height: '80px', overflowY: 'hidden' })

    lines = 7
    el.scrollTop = 34
    expect(syncWebTextareaHeight(el)).toEqual({ height: 120, scrollable: true })
    expect(el.style).toEqual({ height: '120px', overflowY: 'auto' })
    expect(el.scrollTop).toBe(34)

    lines = 1
    expect(syncWebTextareaHeight(el)).toEqual({ height: 40, scrollable: false })
    expect(el.style).toEqual({ height: '40px', overflowY: 'hidden' })
  })

  it('clears overflowY before measuring so a classic scrollbar cannot trap a 5-line draft at 6 lines', () => {
    let mode: 'long' | 'borderline5' = 'long'
    // With a scrollbar present, the borderline 5-line draft wraps to 6 lines (138px); without it, 5 lines (118px).
    const el = makeMockTextarea((hasScrollbar) => {
      if (mode === 'long') return 158
      return hasScrollbar ? 138 : 118
    })

    expect(syncWebTextareaHeight(el)).toEqual({ height: 120, scrollable: true })
    expect(el.style?.overflowY).toBe('auto')

    mode = 'borderline5'
    expect(syncWebTextareaHeight(el)).toEqual({ height: 120, scrollable: false })
    expect(el.style).toEqual({ height: '120px', overflowY: 'hidden' })
  })

  it('ignores hidden unlaid-out textareas until they have layout', () => {
    const hidden = makeMockTextarea(() => 0, 0)
    hidden.style!.height = '0px'
    expect(syncWebTextareaHeight(hidden)).toBeNull()
  })
})

describe('Composer single-line pill geometry', () => {
  const origOS = Platform.OS
  afterEach(() => {
    Platform.OS = origOS
    mockActiveTextarea = null
  })

  it('pins textarea to 1 row on web with 40px single-line height and soft focus ring', async () => {
    Platform.OS = 'web'
    await render(<Harness />)
    const input = screen.getByLabelText('Message')
    expect(input.props.numberOfLines).toBe(1)

    const idleStyle = StyleSheet.flatten(input.props.style) as Record<string, unknown>
    expect(idleStyle.minHeight).toBe(COMPOSER_MIN_HEIGHT)
    expect(idleStyle.maxHeight).toBe(COMPOSER_MAX_HEIGHT)
    expect(idleStyle.height).toBe(COMPOSER_MIN_HEIGHT)
    expect(idleStyle.overflowY).toBe('hidden')
    expect(idleStyle.outlineStyle).toBe('none')
    expect(idleStyle.borderColor).toBe(lightPalette.border)
    expect(idleStyle.boxShadow).toBe('none')

    await fireEvent(input, 'focus')
    const focusedStyle = StyleSheet.flatten(screen.getByLabelText('Message').props.style) as Record<string, unknown>
    expect(focusedStyle.borderColor).toBe(lightPalette.primary)
    expect(focusedStyle.boxShadow).toContain('0 0 0 2px')

    await fireEvent(screen.getByLabelText('Message'), 'blur')
    const blurredStyle = StyleSheet.flatten(screen.getByLabelText('Message').props.style) as Record<string, unknown>
    expect(blurredStyle.borderColor).toBe(lightPalette.border)
    expect(blurredStyle.boxShadow).toBe('none')
  })

  it('auto-grows, scrolls past 5 lines, drops the scrollbar when shrinking, reflows on layout, and shrinks after send on web', async () => {
    Platform.OS = 'web'
    let contentHeight = 38
    let wrapWithScrollbar = false
    mockActiveTextarea = makeMockTextarea((hasScrollbar) => (wrapWithScrollbar && hasScrollbar ? 138 : contentHeight))

    await render(<Harness />)
    const input = screen.getByLabelText('Message')

    // Typing a 3-line draft grows the composer to 80px.
    contentHeight = 78
    await fireEvent.changeText(input, 'line 1\nline 2\nline 3')
    let current = StyleSheet.flatten(screen.getByLabelText('Message').props.style) as Record<string, unknown>
    expect(current.height).toBe(80)
    expect(current.overflowY).toBe('hidden')

    // Window resize narrows the field so the draft wraps to 7 lines -> caps at 120px with scroll.
    contentHeight = 158
    await fireEvent(screen.getByLabelText('Message'), 'layout', { nativeEvent: { layout: { width: 220, height: 80 } } })
    current = StyleSheet.flatten(screen.getByLabelText('Message').props.style) as Record<string, unknown>
    expect(current.height).toBe(COMPOSER_MAX_HEIGHT)
    expect(current.overflowY).toBe('auto')

    // Deleting back to a borderline 5-line draft drops the scrollbar instead of staying stuck at 6 lines.
    contentHeight = 118
    wrapWithScrollbar = true
    await fireEvent.changeText(screen.getByLabelText('Message'), 'five lines exact')
    current = StyleSheet.flatten(screen.getByLabelText('Message').props.style) as Record<string, unknown>
    expect(current.height).toBe(COMPOSER_MAX_HEIGHT)
    expect(current.overflowY).toBe('hidden')

    // Sending clears the draft and shrinks back to the 40px single-line pill.
    contentHeight = 38
    wrapWithScrollbar = false
    await fireEvent.press(screen.getByLabelText('Send'))
    current = StyleSheet.flatten(screen.getByLabelText('Message').props.style) as Record<string, unknown>
    expect(current.height).toBe(COMPOSER_MIN_HEIGHT)
    expect(current.overflowY).toBe('hidden')
  })

  it('does not show a focus ring when disabled on web', async () => {
    Platform.OS = 'web'
    await render(<Harness disabled />)
    await fireEvent(screen.getByLabelText('Message'), 'focus')
    const style = StyleSheet.flatten(screen.getByLabelText('Message').props.style) as Record<string, unknown>
    expect(style.borderColor).toBe(lightPalette.border)
    expect(style.boxShadow).toBe('none')
  })

  it('leaves numberOfLines unset on native platforms so native multiline still auto-grows', async () => {
    Platform.OS = 'ios'
    await render(<Harness />)
    const input = screen.getByLabelText('Message')
    expect(input.props.numberOfLines).toBeUndefined()
    const style = StyleSheet.flatten(input.props.style) as Record<string, unknown>
    expect(style.minHeight).toBe(COMPOSER_MIN_HEIGHT)
    expect(style.maxHeight).toBe(COMPOSER_MAX_HEIGHT)
    expect(style.height).toBeUndefined()
  })
})
