import { answerDialog, defaultButton, dismissButton, hideToast, noticeState, resetNotices, showDialog, showToast, subscribeNotices, toastMs } from '../src/noticeStore'

describe('notices', () => {
  beforeEach(() => resetNotices())

  it('shows a brief line, and a newer one takes its place', () => {
    const seen: (string | null)[] = []
    const off = subscribeNotices(() => seen.push(noticeState().toast?.message ?? null))
    showToast('Copied')
    const first = noticeState().toast!
    showToast('  Could not send: no connection ')
    // The first one's timer running out later must not take the newer line down.
    hideToast(first.id)
    expect(noticeState().toast?.message).toBe('Could not send: no connection')
    hideToast(noticeState().toast!.id)
    expect(noticeState().toast).toBeNull()
    showToast('   ')
    expect(noticeState().toast).toBeNull()
    off()
    expect(seen).toEqual(['Copied', 'Could not send: no connection', null])
  })

  it('keeps a sentence up longer than a word, within limits', () => {
    expect(toastMs('Copied')).toBe(2000)
    expect(toastMs('Could not send the message: the bot is turned off')).toBeGreaterThan(3000)
    expect(toastMs('x'.repeat(900))).toBe(6000)
  })

  it('asks one dialog at a time, in order, and runs the chosen button once', () => {
    const picked: string[] = []
    showDialog('Delete this file?', 'a.pdf is removed.', [
      { text: 'Cancel', style: 'cancel', onPress: () => picked.push('cancel') },
      { text: 'Delete', style: 'destructive', onPress: () => picked.push('delete') },
    ])
    showDialog('Could not save')
    const first = noticeState().dialog!
    expect(first.title).toBe('Delete this file?')
    // Escape or a tap outside is Cancel; Enter never deletes.
    expect(dismissButton(first)?.text).toBe('Cancel')
    expect(defaultButton(first)).toBeNull()
    answerDialog(first.id, first.buttons[1])
    answerDialog(first.id, first.buttons[1])
    expect(picked).toEqual(['delete'])
    // The one that waited shows next: a plain notice has a single button that both keys press.
    const second = noticeState().dialog!
    expect(second.title).toBe('Could not save')
    expect(second.buttons).toHaveLength(1)
    expect(dismissButton(second)).toBe(second.buttons[0])
    expect(defaultButton(second)).toBe(second.buttons[0])
    answerDialog(second.id, dismissButton(second))
    expect(noticeState().dialog).toBeNull()
  })

  it('leaves a question with no way to say no on screen until it is answered', () => {
    showDialog('Pick one', undefined, [{ text: 'Open' }, { text: 'Save' }])
    const d = noticeState().dialog!
    expect(dismissButton(d)).toBeNull()
    expect(defaultButton(d)).toBeNull()
    showDialog('Send to Ana?', undefined, [{ text: 'Cancel', style: 'cancel' }, { text: 'Send' }])
    answerDialog(d.id, d.buttons[0])
    expect(defaultButton(noticeState().dialog!)?.text).toBe('Send')
  })
})

describe('a question ends with its screen', () => {
  it('answers cancel for dialogs of the screen left behind, and keeps one the new screen asked', () => {
    const { cancelDialogs, setNoticeRoute } = jest.requireActual('../src/noticeStore') as typeof import('../src/noticeStore')
    resetNotices()
    const ran: string[] = []
    setNoticeRoute('/send-to')
    showDialog('Send to Ana?', undefined, [{ text: 'Cancel', style: 'cancel', onPress: () => ran.push('cancel') }, { text: 'Send', onPress: () => ran.push('send') }])
    showDialog('Pick one', undefined, [{ text: 'Open', onPress: () => ran.push('open') }, { text: 'Save', onPress: () => ran.push('save') }])
    // Back: the next screen draws, and asks something of its own as it opens.
    setNoticeRoute('/')
    showDialog('Update ready', undefined, [{ text: 'Later', style: 'cancel', onPress: () => ran.push('later') }])
    cancelDialogs()
    expect(noticeState().dialog?.title).toBe('Update ready')
    expect(ran).toEqual(['cancel'])
    setNoticeRoute('')
  })
})
