const topics = {
  basket: /\b(grocery|groceries|shopping|supermarket)\b|买菜|购物|超市/i,
  briefcase: /\b(work|office|business|team)\b|工作|办公|团队/i,
  bell: /\b(reminders?|alerts?|alarms?)\b|提醒|闹钟/i,
  medical: /\b(medical|health|clinic)\b|医疗|健康|看病/i,
  leaf: /\b(life|garden|plants?)\b|生活|园艺|植物/i,
  book: /\b(books?|study|reading|school)\b|学习|读书|阅读/i,
  home: /\b(home|family|baby)\b|家庭|家人|宝宝/i,
  chat: null,
}

export type GroupTopic = keyof typeof topics
export const groupTopics = Object.keys(topics) as GroupTopic[]

export function isGroupTopic(value: unknown): value is GroupTopic {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(topics, value)
}

export function groupTopic(name: string, saved?: unknown): GroupTopic {
  return isGroupTopic(saved) ? saved : groupTopics.find((key) => topics[key]?.test(name)) ?? 'chat'
}
