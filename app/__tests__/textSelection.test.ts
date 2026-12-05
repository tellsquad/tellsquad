import { endTextSelection, startTextSelection } from '../src/textSelection'

describe('text selection', () => {
  it('starts and ends, and ending twice is harmless', () => {
    startTextSelection({ text: 'hi', x: 0, y: 100, width: 300, bg: '#fff', border: null, color: '#000' })
    endTextSelection()
    endTextSelection()
  })
})
