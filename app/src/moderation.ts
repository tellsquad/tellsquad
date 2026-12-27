import type { MessageKey } from './locales/en'

/**
 * Blocking, reporting and the community rules, as the app shows them. The servers decide
 * everything (who may be blocked or reported, what is stored, who may send); the app only
 * offers the actions and hides what a server has said is gone.
 */

/** The community rules version this app asks people to accept. */
export const TERMS_VERSION = '2026-12-26'

export const REPORT_REASONS = ['spam', 'harassment', 'sexual', 'child_safety', 'violence', 'illegal', 'other'] as const
export type ReportReason = (typeof REPORT_REASONS)[number]

/** Same limit as both servers. */
export const REPORT_NOTE_MAX = 500

export const REASON_LABEL: Record<ReportReason, MessageKey> = {
  spam: 'report.reasonSpam',
  harassment: 'report.reasonHarassment',
  sexual: 'report.reasonSexual',
  child_safety: 'report.reasonChildSafety',
  violence: 'report.reasonViolence',
  illegal: 'report.reasonIllegal',
  other: 'report.reasonOther',
}

/** Reasons where someone almost always wants no further contact: "Also block" starts ticked. */
export function alsoBlockByDefault(reason: ReportReason | null): boolean {
  return reason === 'harassment' || reason === 'sexual' || reason === 'child_safety'
}

/** A note as the servers take it: trimmed, at most REPORT_NOTE_MAX characters; empty means none. */
export function reportNote(raw: string): string | undefined {
  const note = raw.trim().slice(0, REPORT_NOTE_MAX)
  return note || undefined
}

/** The host part of a server origin, as shown to people ("chat.example.org"). */
export function hostOf(origin: string): string {
  return origin.replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '')
}

/**
 * Who reads a report. Only the official servers name the Tellsquad team; anyone else's
 * server is run by someone else, and the line says so.
 */
export function reviewerLine(official: boolean, origin: string): { key: MessageKey; vars?: { host: string } } {
  return official ? { key: 'report.reviewOfficial' } : { key: 'report.reviewHost', vars: { host: hostOf(origin) } }
}

/** The pages the community rules link to on the Launch server this app was built for. */
export function launchTermsLinks(official: boolean, base: string): { terms: string; privacy: string } {
  return official
    ? { terms: 'https://tellsquad.com/terms', privacy: 'https://tellsquad.com/privacy' }
    : { terms: `${base}/terms`, privacy: `${base}/privacy` }
}

/**
 * Only http(s) links from a server's info are shown; anything else (a missing value, a
 * javascript: or app link) is left out rather than opened.
 */
export function safeLink(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= 500 && /^https?:\/\/[^\s]+$/i.test(value) ? value : undefined
}

/** A rules version as both servers take it: a date. Nothing else is ever stored or trusted. */
export function isRulesVersion(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
}

/**
 * What the server said about this account's rules: the version it accepted (null when none, or
 * when the answer is not a date), or that the server has no rules at all (an older server whose
 * route is missing). The second is never an acceptance: it is not stored, and asked again later.
 */
export type TermsState = { accepted: string | null } | { noRules: true }

/** Reads a server's answer: only a date counts as an accepted version. */
export function termsState(version: unknown): TermsState {
  return { accepted: isRulesVersion(version) ? version : null }
}

/**
 * A 404 that is the route itself missing (a server from before blocking and reporting), as
 * opposed to the route answering that a person or message was not found.
 */
export function isMissingRoute(status: number, code: string): boolean {
  return status === 404 && code !== 'not_found'
}

/**
 * A line written by another person (not a bot, not me) that has a server id and a stored author,
 * so it can be reported. Only `authorUserId` counts: an older server without it offers nothing.
 */
export function reportableLine(m: { speakerKind: 'user' | 'bot'; authorUserId?: string | null; id: string }, mine: boolean): boolean {
  return !mine && m.speakerKind === 'user' && !!m.authorUserId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(m.id)
}

/** Request body for POST /api/mobile/reports. */
export function launchReportBody(
  target: { groupId: string; messageId: string } | { userId: string },
  choice: { reason: ReportReason; note?: string; alsoBlock: boolean },
): Record<string, unknown> {
  return {
    ...('messageId' in target ? { groupId: target.groupId, messageId: target.messageId } : { userId: target.userId }),
    reason: choice.reason,
    ...(choice.note ? { note: choice.note } : {}),
    ...(choice.alsoBlock ? { alsoBlock: true } : {}),
  }
}

/** Request body for a Tellsquad server's `report` action. */
export function cloudReportBody(
  target: { room: string; person?: string; seq?: number },
  choice: { reason: ReportReason; note?: string; alsoBlock: boolean },
): Record<string, string | number | boolean> {
  return {
    room: target.room,
    ...(typeof target.seq === 'number' ? { seq: target.seq } : {}),
    ...(target.person ? { person: target.person } : {}),
    reason: choice.reason,
    ...(choice.note ? { note: choice.note } : {}),
    ...(choice.alsoBlock ? { block: true } : {}),
  }
}

/**
 * How a report that also asked for a block ended: 'blocked' only when the server says the block
 * was made; 'notBlocked' when it says it was not (the report still counts). Anything else is
 * not proof of a block, so nothing is marked blocked.
 */
export function reportOutcome(alsoBlock: boolean, answer: { blocked?: unknown } | null | undefined): 'reported' | 'blocked' | 'notBlocked' {
  if (!alsoBlock) return 'reported'
  if (answer?.blocked === true) return 'blocked'
  return answer?.blocked === false ? 'notBlocked' : 'reported'
}
