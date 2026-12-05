import type { ChatMessage } from './types'
import { t } from './i18n'
import type { MessageKey } from './locales/en'

/** The step a reply is on right now, for the chat header; null when none is running. */
export function currentStep(messages: ChatMessage[]): string | null {
  const live = [...messages].reverse().find((m) => m.role === 'assistant' && (m.status === 'pending' || m.status === 'streaming'))
  const running = live?.steps?.filter((s) => !s.done)
  return running?.length ? stepWords(running[running.length - 1].label) : null
}

// Tool names as Hermes and OpenClaw report them, in words a person reads.
const TOOL_WORDS: Record<string, MessageKey> = {
  web_fetch: 'steps.readPage',
  web_search: 'steps.searchWeb',
  web_extract: 'steps.readPage',
  exec: 'steps.runCommand',
  bash: 'steps.runCommand',
  shell: 'steps.runCommand',
  terminal: 'steps.runCommand',
  process: 'steps.checkJob',
  read: 'steps.readFile',
  read_file: 'steps.readFile',
  write: 'steps.writeFile',
  write_file: 'steps.writeFile',
  edit: 'steps.editFile',
  patch: 'steps.editFile',
  apply_patch: 'steps.editFile',
  search_files: 'steps.searchFiles',
  browser: 'steps.browser',
  image: 'steps.lookImage',
  vision_analyze: 'steps.lookImage',
  image_generate: 'steps.makeImage',
  image_gen: 'steps.makeImage',
  tts: 'steps.makeAudio',
  text_to_speech: 'steps.makeAudio',
  memory: 'steps.memory',
  memory_search: 'steps.memory',
  session_search: 'steps.searchChats',
  sessions_send: 'steps.messageSession',
  message: 'steps.sendMessage',
  send_message: 'steps.sendMessage',
  cron: 'steps.scheduleJob',
  todo: 'steps.todo',
  skill_view: 'steps.readSkill',
  skills_list: 'steps.listSkills',
  delegate_task: 'steps.delegate',
  clarify: 'steps.think',
}

/**
 * A tool step in plain words: "🔍 web_search: pizza" reads "Searching the web: pizza",
 * "exec" reads "Running a command". Anything that is not a bare tool name is left as written.
 */
export function stepWords(label: string): string {
  const bare = label.replace(/^[^\p{L}\p{N}]+/u, '').trim()
  const m = /^([a-z][a-z0-9_.-]*)(?::\s*([\s\S]*))?$/.exec(bare)
  if (!m) return label
  const tool = m[1]
  const detail = m[2]?.trim()
  const knownKey = TOOL_WORDS[tool] ?? (tool.startsWith('browser_') ? 'steps.browser' : tool.startsWith('memory') ? 'steps.memory' : null)
  const known = knownKey ? t(knownKey) : null
  const words = known ?? (tool.includes('_') ? sentence(tool.replace(/[_.-]+/g, ' ')) : sentence(tool))
  return detail ? `${words}: ${detail}` : words
}

function sentence(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}
