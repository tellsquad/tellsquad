// Shared by the dashboard and Tellsquad. Resolve locally so new and renamed bots
// have an icon immediately, including while a device is offline.
const roles = {
  robot: ['robot-outline', '#7146a0', '#eee6f9'],
  support: ['headset', '#94465a', '#f8e4e8'],
  connector: ['power-plug-outline', '#396587', '#dfecf7'],
  marketing: ['bullhorn-outline', '#86552b', '#f5e7d8'],
  testing: ['flask-outline', '#4c578c', '#e7eafa'],
  life: ['leaf', '#266f6b', '#dbf1ee'],
  reading: ['book-open-variant', '#704a89', '#efe5f5'],
  coding: ['code-tags', '#49579a', '#e7ebfa'],
  source: ['source-branch', '#354153', '#e6ebf1'],
  visitors: ['account-group-outline', '#266f6b', '#dbf1ee'],
  dropIn: ['login', '#317854', '#e1f1df'],
  mockups: ['layers-outline', '#704a89', '#efe5f5'],
  reports: ['chart-bar', '#39569e', '#e4ebfa'],
  basket: ['basket-outline', '#317854', '#e1f1df'],
  reminder: ['bell-outline', '#6d4d98', '#ede4f8'],
} as const

export type BotRole = keyof typeof roles

const matches: [BotRole, RegExp][] = [
  ['source', /\bgithub\b|代码仓库/],
  ['reports', /\breports?\b|日报|周报|报告/],
  ['visitors', /\bvisitors?\b|访客|訪客/],
  ['dropIn', /\bdrop\s*in\b|接待/],
  ['mockups', /\bmockups?\b|原型/],
  ['support', /\b(support|helpdesk|help desk)\b|客服/],
  ['connector', /\b(connectors?|integrations?)\b|连接器|連接器/],
  ['marketing', /\bmarketing\b|营销|行銷/],
  ['testing', /\b(tests?|testing|qa)\b|测试|測試/],
  ['life', /\blife\b|生活/],
  ['reading', /\b(readia|reading|books?)\b|阅读|閱讀/],
  ['coding', /\b(coding|coder|code)\b|编程|程式/],
  ['basket', /\b(grocery|groceries|shopping)\b|买菜|買菜/],
  ['reminder', /\breminders?\b|提醒/],
]

export function botRole(name: string, framework?: string) {
  const normalized = name.normalize('NFKC').toLowerCase().replace(/[-_]+/g, ' ')
  const role: BotRole = framework === 'coding_workspace' || framework === 'coding-workspace'
    ? 'coding'
    : matches.find(([, pattern]) => pattern.test(normalized))?.[0] ?? 'robot'
  const [glyph, color, background] = roles[role]
  return { role, glyph, color, background }
}
