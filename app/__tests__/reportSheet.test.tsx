import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { ReportSheet, reportSheetKey } from '../src/ModerationUi'
import { t } from '../src/i18n'
import { toast } from '../src/toast'

jest.mock('@expo/vector-icons/Ionicons', () => () => null)
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => () => null)
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
jest.mock('../src/toast', () => ({ toast: jest.fn() }))

beforeEach(() => jest.mocked(toast).mockClear())

describe('a report belongs to the sheet it was sent from', () => {
  it("an earlier report, answered late, neither closes nor thanks for the next person's sheet", async () => {
    let answerA: (v: 'reported') => void = () => undefined
    const sendA = jest.fn(() => new Promise<'reported'>((resolve) => { answerA = resolve }))
    const sendB = jest.fn(async () => 'reported' as const)
    const closeA = jest.fn()
    const closeB = jest.fn()
    const sheet = (who: 'alice' | 'bob') => (
      <ReportSheet
        key={reportSheetKey('example.com', 'me', who === 'alice' ? 'room-a' : 'room-b', who)}
        target={{ name: who, message: false }}
        reviewer="example.com"
        onSend={who === 'alice' ? sendA : sendB}
        onClose={who === 'alice' ? closeA : closeB}
      />
    )
    const { rerender } = await render(sheet('alice'))
    await fireEvent.press(screen.getByText(t('report.reasonSpam')))
    await act(async () => {
      fireEvent.press(screen.getByText(t('report.send')))
    })
    expect(sendA).toHaveBeenCalledTimes(1)
    // Alice's room went away; bob's sheet opens while her report is still on its way.
    await rerender(sheet('bob'))
    // A fresh sheet: nothing picked, and not stuck sending.
    expect(screen.getByText(t('report.send'))).toBeTruthy()
    await act(async () => {
      answerA('reported')
    })
    expect(closeA).not.toHaveBeenCalled()
    expect(closeB).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalled()
    expect(screen.getByText(t('report.titlePerson', { name: 'bob' }))).toBeTruthy()
    // Bob's own report goes and closes his sheet.
    await fireEvent.press(screen.getByText(t('report.reasonHarassment')))
    await act(async () => {
      fireEvent.press(screen.getByText(t('report.send')))
    })
    await waitFor(() => expect(closeB).toHaveBeenCalledTimes(1))
    expect(sendB).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledTimes(1)
  })

  it('the key differs by account and by target', () => {
    expect(reportSheetKey('a', 'u1', 'r', 'bob')).not.toBe(reportSheetKey('a', 'u2', 'r', 'bob'))
    expect(reportSheetKey('a', 'u1', 'r', 'bob', 1)).not.toBe(reportSheetKey('a', 'u1', 'r', 'bob', 2))
    expect(reportSheetKey('a', 'u1', 'r', 'bob')).toBe(reportSheetKey('a', 'u1', 'r', 'bob'))
  })
})
