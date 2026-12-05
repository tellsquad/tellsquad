import { replyBody } from './reply'

export type FollowUps = Record<string, { marked?: true; dismissedAt?: string }>
export type Reason = 'follow.marked' | 'follow.review' | 'follow.reply' | 'follow.yours' | 'follow.customer' | 'follow.yourReview'
type Last = { text: string; at: string; mine?: boolean } | null

// Only suggest explicit requests. An operator can flag any conversation, in any language.
export function followUpReason(state: FollowUps, id: string, last: Last): Reason | null {
  if (state[id]?.marked) return 'follow.marked'
  if (!last || last.mine || state[id]?.dismissedAt === last.at) return null
  const text = replyBody(last.text).trim().toLowerCase()
  if (!text || /\b(no|not|none|zero|kein\w*|nicht|pas|aucun\w*|sin|sem|não|не|нет)\b|无需|不用|不需要|لا يحتاج/u.test(text)) return null
  // Ownership is shown only when the sender explicitly names who should answer.
  if (/waiting (?:on|for) (?:the |a )?customer(?:['’]s)? (?:to (?:reply|respond)|reply|response)|attend la réponse du client|esperando la respuesta del cliente|aguardando (a )?resposta do cliente|wartet auf kundenantwort|ждём ответа клиента|等待客户回复|بانتظار رد العميل/u.test(text)) return 'follow.customer'
  if (/\b(please (?:reply|respond)|(?:waiting for|awaiting|needs?) your (?:reply|response)|bitte antworte|veuillez répondre|por favor responde|responda por favor)\b|нужен ваш ответ|请回复|需要你回复|يرجى الرد/u.test(text)) return 'follow.yours'
  if (/\b(please review|awaiting your review|bitte prüfe|veuillez vérifier|por favor revisa|revise por favor)\b|прошу вас проверить|请你审核|يرجى منك المراجعة/u.test(text)) return 'follow.yourReview'
  if (/\b(ready for review|review requested|please review|awaiting (your )?review|zur prüfung bereit|bitte prüfen|pour relecture|à relire|para (su )?revisión|para revisão)\b|на проверку|请审核|待审核|يرجى المراجعة/u.test(text)) return 'follow.review'
  if (/\b(waiting for (your |a )?reply|awaiting (your |a )?(reply|response)|please (reply|respond)|wartet auf (eine |deine )?antwort|attend (une |votre )?réponse|espera (tu |una )?respuesta|aguarda (sua )?resposta)\b|ждёт ответа|ожидает ответа|等待回复|请回复|بانتظار الرد/u.test(text)) return 'follow.reply'
  return null
}
