import { followUpReason } from '../src/followUp'

const last = { text: 'Two requests are waiting for a reply.', at: '2026-10-01' }
test('follow-ups persist through reading, clear for that request, and return on a new request', () => {
  const state = { bot: { dismissedAt: last.at } }
  expect(followUpReason({}, 'bot', last)).toBe('follow.reply')
  expect(followUpReason(state, 'bot', last)).toBeNull()
  expect(followUpReason(state, 'bot', { ...last, at: '2026-10-02' })).toBe('follow.reply')
  expect(followUpReason({ bot: { marked: true } }, 'bot', null)).toBe('follow.marked')
})
test('do not flag an outgoing request, negative, resolved quote or ordinary activity', () => {
  for (const text of ['Not ready for review.', 'No requests are waiting for a reply.', 'A visitor signed up.', '> Atlas: Ready for review\n\nApproved.']) {
    expect(followUpReason({}, 'b', { ...last, text })).toBeNull()
  }
  expect(followUpReason({}, 'b', { ...last, mine: true })).toBeNull()
  expect(followUpReason({}, 'b', { ...last, text: '设计稿待审核' })).toBe('follow.review')
})

test('names who owes the reply only when the message is explicit', () => {
  for (const [text, outcome] of [
    ['Please reply to this customer.', 'follow.yours'],
    ['Please review the revised navigation.', 'follow.yourReview'],
    ['The revised navigation is ready for review.', 'follow.review'],
    ['Waiting for the customer to reply.', 'follow.customer'],
    ['A request is waiting for a reply.', 'follow.reply'],
    ['We are not waiting for the customer to reply.', null],
  ]) expect(followUpReason({}, 'team', { ...last, text: text! })).toBe(outcome)
})
