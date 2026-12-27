import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { NoticeHost, ToastInModal } from '../src/NoticeHost'
import { Modal, View } from 'react-native'
import { resetNotices, showDialog, showToast } from '../src/noticeStore'

let mockPath = '/files/fb1'
jest.mock('expo-router', () => ({ usePathname: () => mockPath }))

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const host = () => (
  <SafeAreaProvider initialMetrics={metrics}>
    <NoticeHost />
  </SafeAreaProvider>
)

describe('NoticeHost', () => {
  beforeEach(() => {
    mockPath = '/files/fb1'
    resetNotices()
  })

  it('shows a dialog, runs the chosen button once, then shows the next one', async () => {
    const picked: string[] = []
    await render(host())
    await act(async () => {
      showDialog('Delete this file?', 'invoice.pdf is removed.', [
        { text: 'Cancel', style: 'cancel', onPress: () => picked.push('cancel') },
        { text: 'Delete', style: 'destructive', onPress: () => picked.push('delete') },
      ])
      showDialog('Could not save')
    })
    expect(screen.getByText('Delete this file?')).toBeTruthy()
    expect(screen.getByText('invoice.pdf is removed.')).toBeTruthy()
    // One at a time: the second waits.
    expect(screen.queryByText('Could not save')).toBeNull()
    await fireEvent.press(screen.getByText('Delete'))
    expect(picked).toEqual(['delete'])
    expect(screen.queryByText('Delete this file?')).toBeNull()
    expect(screen.getByText('Could not save')).toBeTruthy()
  })

  it('answers cancel for a question left behind when the screen changes', async () => {
    const picked: string[] = []
    const view = await render(host())
    await act(async () => showDialog('Send to Ana?', undefined, [{ text: 'Cancel', style: 'cancel', onPress: () => picked.push('cancel') }, { text: 'Send', onPress: () => picked.push('send') }]))
    expect(screen.getByText('Send to Ana?')).toBeTruthy()
    mockPath = '/'
    await view.rerender(host())
    expect(picked).toEqual(['cancel'])
    expect(screen.queryByText('Send to Ana?')).toBeNull()
  })

  it('shows a brief line as an announced alert, and takes it down after its time', async () => {
    jest.useFakeTimers()
    try {
      await render(host())
      await act(async () => showToast('Copied'))
      const line = screen.getByRole('alert')
      expect(line).toBeTruthy()
      expect(screen.getByText('Copied')).toBeTruthy()
      await act(async () => jest.advanceTimersByTime(2100))
      expect(screen.queryByText('Copied')).toBeNull()
    } finally {
      jest.useRealTimers()
    }
  })

  it('a toast said while a sheet with its own line is open shows in that sheet, once', async () => {
    const sheet = (open: boolean) => (
      <SafeAreaProvider initialMetrics={metrics}>
        <NoticeHost />
        {open ? (
          <Modal visible transparent>
            <View testID="sheet">
              <ToastInModal />
            </View>
          </Modal>
        ) : null}
      </SafeAreaProvider>
    )
    const { rerender } = await render(sheet(true))
    await act(async () => {
      showToast('Could not block bob')
    })
    expect(screen.getAllByText('Could not block bob')).toHaveLength(1)
    expect(screen.getByTestId('sheet')).toContainElement(screen.getByText('Could not block bob'))
    // The sheet closes: the line is drawn by the screen's own host again.
    await rerender(sheet(false))
    expect(screen.getAllByText('Could not block bob')).toHaveLength(1)
  })
})
