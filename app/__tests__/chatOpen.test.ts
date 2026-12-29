import { CHAT_OPEN_CHECK_MS, chatOpenPending, noteChatShown, noteCurrentPath, resetChatOpen, watchChatOpen } from '../src/chatOpen'

// The chat screen for `key` comes up: the path changes and the screen reports itself.
function arrive(key: string) {
  noteCurrentPath('/chat/' + key)
  noteChatShown(key)
}

beforeEach(() => {
  jest.useFakeTimers()
  resetChatOpen()
})
afterEach(() => {
  resetChatOpen()
  jest.useRealTimers()
})

describe('watchChatOpen', () => {
  it('does nothing once the screen has moved (the chat opened)', () => {
    noteCurrentPath('/')
    const retry = jest.fn()
    const giveUp = jest.fn()
    watchChatOpen('bot-1', retry, giveUp)
    arrive('bot-1')
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS * 3)
    expect(retry).not.toHaveBeenCalled()
    expect(giveUp).not.toHaveBeenCalled()
  })

  it('asks again once when the tap went nowhere, and stops when that lands', () => {
    noteCurrentPath('/')
    const retry = jest.fn(() => arrive('bot-1'))
    const giveUp = jest.fn()
    watchChatOpen('bot-1', retry, giveUp)
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS - 1)
    expect(retry).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1)
    expect(retry).toHaveBeenCalledTimes(1)
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS * 3)
    expect(retry).toHaveBeenCalledTimes(1)
    expect(giveUp).not.toHaveBeenCalled()
  })

  it('gives up after the retry also goes nowhere', () => {
    noteCurrentPath('/')
    const retry = jest.fn()
    const giveUp = jest.fn()
    watchChatOpen('bot-1', retry, giveUp)
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS * 2)
    expect(retry).toHaveBeenCalledTimes(1)
    expect(giveUp).toHaveBeenCalledTimes(1)
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS * 5)
    expect(retry).toHaveBeenCalledTimes(1)
    expect(giveUp).toHaveBeenCalledTimes(1)
  })

  it('does not drag the person back into a chat they opened and left inside the window', () => {
    noteCurrentPath('/')
    const retry = jest.fn()
    const giveUp = jest.fn()
    watchChatOpen('bot-1', retry, giveUp)
    arrive('bot-1')
    noteCurrentPath('/')
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS * 3)
    expect(retry).not.toHaveBeenCalled()
    expect(giveUp).not.toHaveBeenCalled()
  })

  it('the same path reported again is not a change of screen', () => {
    noteCurrentPath('/')
    const retry = jest.fn()
    watchChatOpen('bot-1', retry, jest.fn())
    noteCurrentPath('/')
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS)
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('a lost push followed by a switch to another tab gives the count back without asking again', () => {
    noteCurrentPath('/')
    const retry = jest.fn()
    const giveUp = jest.fn()
    watchChatOpen('bot-1', retry, giveUp)
    noteCurrentPath('/groups')
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS)
    expect(retry).not.toHaveBeenCalled()
    expect(giveUp).toHaveBeenCalledTimes(1)
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS * 3)
    expect(giveUp).toHaveBeenCalledTimes(1)
  })

  it('opening some other chat meanwhile does not count as the tapped one arriving', () => {
    noteCurrentPath('/')
    const retry = jest.fn()
    const giveUp = jest.fn()
    watchChatOpen('bot-1', retry, giveUp)
    arrive('bot-9')
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS)
    expect(retry).not.toHaveBeenCalled()
    expect(giveUp).toHaveBeenCalledTimes(1)
  })

  it('a tap after switching tab gives back an earlier tap that never arrived', () => {
    noteCurrentPath('/')
    const first = { retry: jest.fn(), giveUp: jest.fn() }
    watchChatOpen('bot-1', first.retry, first.giveUp)
    noteCurrentPath('/bots')
    watchChatOpen('bot-2', jest.fn(), jest.fn())
    expect(first.giveUp).toHaveBeenCalledTimes(1)
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS * 3)
    expect(first.retry).not.toHaveBeenCalled()
    expect(first.giveUp).toHaveBeenCalledTimes(1)
  })

  it('the tapped chat coming up on the same path (live chat over an earlier session) settles it', () => {
    noteCurrentPath('/chat/bot-1')
    const retry = jest.fn()
    const giveUp = jest.fn()
    watchChatOpen('bot-1', retry, giveUp)
    noteChatShown('bot-1')
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS * 3)
    expect(retry).not.toHaveBeenCalled()
    expect(giveUp).not.toHaveBeenCalled()
  })

  it('a second tap does not carry on for an earlier tap whose chat already came up', () => {
    noteCurrentPath('/chat/bot-1')
    const first = { retry: jest.fn(), giveUp: jest.fn() }
    const second = { retry: jest.fn(), giveUp: jest.fn() }
    watchChatOpen('bot-1', first.retry, first.giveUp)
    noteChatShown('bot-1')
    watchChatOpen('bot-1', second.retry, second.giveUp)
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS * 3)
    expect(first.giveUp).not.toHaveBeenCalled()
    expect(second.giveUp).toHaveBeenCalledTimes(1)
  })

  it('a newer tap replaces the one before it, and gives back the count of one that went nowhere', () => {
    noteCurrentPath('/')
    const first = { retry: jest.fn(), giveUp: jest.fn() }
    const second = { retry: jest.fn(), giveUp: jest.fn() }
    watchChatOpen('bot-1', first.retry, first.giveUp)
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS / 2)
    watchChatOpen('bot-2', second.retry, second.giveUp)
    expect(first.giveUp).toHaveBeenCalledTimes(1)
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS * 3)
    expect(first.retry).not.toHaveBeenCalled()
    expect(first.giveUp).toHaveBeenCalledTimes(1)
    expect(second.retry).toHaveBeenCalledTimes(1)
    expect(second.giveUp).toHaveBeenCalledTimes(1)
  })

  it('a newer tap after the screen moved leaves the earlier one settled', () => {
    noteCurrentPath('/')
    const first = { retry: jest.fn(), giveUp: jest.fn() }
    watchChatOpen('bot-1', first.retry, first.giveUp)
    arrive('bot-1')
    watchChatOpen('bot-2', jest.fn(), jest.fn())
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS * 3)
    expect(first.retry).not.toHaveBeenCalled()
    expect(first.giveUp).not.toHaveBeenCalled()
  })

  it('from a chat on screen (Mac split view) it never retries, but a tap that went nowhere gets its count back', () => {
    noteCurrentPath('/chat/bot-1')
    const retry = jest.fn()
    const giveUp = jest.fn()
    watchChatOpen('bot-1', retry, giveUp)
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS)
    expect(retry).not.toHaveBeenCalled()
    expect(giveUp).toHaveBeenCalledTimes(1)
  })

  it('from a chat on screen a second tap is never told to NAVIGATE', () => {
    noteCurrentPath('/chat/bot-1')
    watchChatOpen('bot-2', jest.fn(), jest.fn())
    expect(chatOpenPending('bot-2')).toBe(false)
  })

  it('from a chat on screen, switching to the tapped chat settles it', () => {
    noteCurrentPath('/chat/bot-1')
    const retry = jest.fn()
    const giveUp = jest.fn()
    watchChatOpen('bot-2', retry, giveUp)
    arrive('bot-2')
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS * 3)
    expect(retry).not.toHaveBeenCalled()
    expect(giveUp).not.toHaveBeenCalled()
  })

  it('a second tap on the same chat keeps the first tap\'s count until it settles', () => {
    noteCurrentPath('/')
    const first = { retry: jest.fn(), giveUp: jest.fn() }
    const second = { retry: jest.fn(), giveUp: jest.fn() }
    watchChatOpen('bot-1', first.retry, first.giveUp)
    expect(chatOpenPending('bot-1')).toBe(true)
    expect(chatOpenPending('bot-2')).toBe(false)
    watchChatOpen('bot-1', second.retry, second.giveUp)
    expect(first.giveUp).not.toHaveBeenCalled()
    // It lands: nothing is given back.
    arrive('bot-1')
    expect(chatOpenPending('bot-1')).toBe(false)
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS * 3)
    expect(first.giveUp).not.toHaveBeenCalled()
    expect(second.giveUp).not.toHaveBeenCalled()
  })

  it('a second tap on the same chat that also goes nowhere gives back both', () => {
    noteCurrentPath('/')
    const first = { retry: jest.fn(), giveUp: jest.fn() }
    const second = { retry: jest.fn(), giveUp: jest.fn() }
    watchChatOpen('bot-1', first.retry, first.giveUp)
    watchChatOpen('bot-1', second.retry, second.giveUp)
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS * 2)
    expect(first.retry).not.toHaveBeenCalled()
    expect(second.retry).toHaveBeenCalledTimes(1)
    expect(first.giveUp).toHaveBeenCalledTimes(1)
    expect(second.giveUp).toHaveBeenCalledTimes(1)
  })

  it('does not watch before the path is known', () => {
    const retry = jest.fn()
    const giveUp = jest.fn()
    watchChatOpen('bot-1', retry, giveUp)
    jest.advanceTimersByTime(CHAT_OPEN_CHECK_MS * 3)
    expect(retry).not.toHaveBeenCalled()
    expect(giveUp).not.toHaveBeenCalled()
  })
})
