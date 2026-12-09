import { botRole } from '../src/botRole'

it.each([
  ['Release watch GitHub', 'source'],
  ['花店 Visitors', 'visitors'],
  ['Shop Visitors', 'visitors'],
  ['Drop-in desk', 'dropIn'],
  ['Design mockups', 'mockups'],
  ['Sales Daily Report', 'reports'],
  ['calendar_connector', 'connector'],
  ['客服助手', 'support'],
  ['买菜', 'basket'],
  ['提醒', 'reminder'],
  ['contest', 'robot'],
  ['Bot 4821', 'robot'],
])('assigns %s the %s icon', (name, role) => {
  expect(botRole(name).role).toBe(role)
})

it('recognizes coding workspaces with custom names on both clients', () => {
  expect(botRole('Desk', 'coding-workspace')).toEqual(botRole('Desk', 'coding_workspace'))
  expect(botRole('Desk', 'coding_workspace').role).toBe('coding')
})
