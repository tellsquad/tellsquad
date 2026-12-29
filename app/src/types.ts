// Response shapes of the /api/mobile/* routes. Mirrors the route handlers
// on the server (bots.ts, chat.ts, groups.ts, alerts.ts, manage.ts); keep in
// step when those change.

export type BotType = 'hermes' | 'openclaw' | 'coding_workspace' | 'inbox_bot'
export type SourceType = 'instance' | 'inbox_bot' | 'coding_workspace'
export type PushRule = 'always' | 'urgent_only' | 'never'

export interface InboxBot {
  logo?: string
  /** Automatic icon: an id, null = draw a letter, absent = this app's own icon (servers from 2026-12-09). */
  icon?: string | null
  key: string
  type: BotType
  name: string
  avatarLetter: string
  color: string
  status: string | null
  chattable: boolean
  sourceType: SourceType
  sourceId: string
  subBot: string | null
  pushRule: PushRule
  mutedUntil: string | null
  /** `mine` is missing from servers before 2026-11-06. */
  lastMessage: { text: string; at: string; mine?: boolean } | null
  /** A reply is being written right now (servers from 2026-11-07). */
  replying?: boolean
  unread: number
  webUrl?: string
  keyPrefix?: string
  webhookUrl?: string | null
  /** An external bot that replies in its chat (Grok Bot), so it can join groups. */
  answersInChat?: boolean
}

export interface ChatMessage {
  codingAttachmentPath?: string
  id: string
  role: 'user' | 'assistant'
  content: string
  status: 'pending' | 'streaming' | 'complete' | 'error'
  attachmentUrl: string | null
  attachmentName: string | null
  createdAt: string
  /** A bot's reply: when it finished, shown under it (createdAt is its start). Servers before 2026-11-17 omit it. */
  completedAt?: string | null
  /** A reply still being written: the tool steps the bot has reported so far, oldest first. */
  steps?: { label: string; done: boolean }[]
  /** An external bot's alert shown in its chat: its urgency and buttons. */
  alert?: { priority: 'urgent' | 'normal' | 'low'; title?: string | null; actions: { id: string; label: string }[]; actionTaken: string | null }
}

export interface ChatTranscript {
  messages: ChatMessage[]
  busy: boolean
  /** The bot's own state (running, sleeping, stopped…); null when it has none. Older servers omit it. */
  botStatus?: string | null
  /** Slash commands this bot takes, for the menu shown while typing "/". Older servers omit it. */
  commands?: ChatCommand[]
  /** A webhook bot's published command menu (PUT /api/v1/commands): the "/" list and button only,
   * never the Stop handling `commands` brings. Older servers omit it. */
  commandMenu?: ChatCommand[]
  /** The session on screen (Hermes and OpenClaw bots). Older servers omit it. */
  session?: { id: string; title: string; current: boolean }
}

/** One conversation with one of the person's own bots (GET /api/mobile/sessions). */
export interface SessionItem {
  logo?: string
  /** Automatic icon: an id, null = draw a letter, absent = this app's own icon (servers from 2026-12-09). */
  icon?: string | null
  key: string
  id: string
  botName: string
  avatarLetter: string
  color: string
  framework: 'hermes' | 'openclaw'
  title: string
  /** The person named it; otherwise the title is its first question. */
  named: boolean
  messageCount: number
  startedAt: string
  lastAt: string
  /** New messages to this bot go here. */
  current: boolean
  /** Answering right now (each session runs on its own). Older servers omit it. */
  running?: boolean
}

/** A file in a chat with one of the person's own bots (Files page), newest first from the server. */
export interface ChatFile {
  id: string
  key: string
  sessionId: string
  /** null: that session is no longer listed (deleted, or very old). */
  sessionTitle: string | null
  sessionCurrent: boolean
  botName: string
  avatarLetter: string
  color: string
  framework: 'hermes' | 'openclaw'
  name: string
  /** bot: the MEDIA value; upload: the attachment URL. */
  value: string
  source: 'bot' | 'upload'
  messageId: string
  at: string
}

export interface ChatCommand {
  name: string
  /** What follows the name, e.g. "<id>"; "<...>" is required, "[...]" optional. */
  args?: string
  description: string
  /** A heading the menu groups this command under. */
  group?: string
}

export interface SendChatResult {
  replayed?: true
  userMessageId: string
  replyMessageId: string | null
}

export interface GroupMember {
  logo?: string
  /** Automatic icon: an id, null = draw a letter, absent = this app's own icon (servers from 2026-12-09). */
  icon?: string | null
  id: string
  name: string
  avatarLetter: string
  color: string
  role: 'front_door' | 'peer'
  /** What the user said this bot does in the group; null when unset. Older servers omit it. */
  job?: string | null
  status: string
  key: string
}

export interface GroupListItem {
  logo?: string
  /** Automatic icon: an id, null = draw a letter, absent = this app's own icon (servers from 2026-12-09). */
  icon?: string | null
  topicIcon?: string | null
  readAt?: string | null
  id: string
  name: string
  members: GroupMember[]
  frontDoor: string | null
  /** "Keep working until done" (servers from 2026-11-20; unset = on). */
  autoContinue?: boolean
  /** answered: a bot's finished reply (servers from 2026-11-08). */
  lastMessage: { text: string; speaker: string; at: string; answered?: boolean } | null
  running: boolean
  /** Who is answering while running (servers from 2026-11-07). */
  speaking?: string | null
  /** 'member' when someone else owns the group and invited me (servers from 2026-11-18). */
  role?: 'owner' | 'member'
  /** People in the group, the owner included (servers from 2026-11-18). */
  people?: number
}

/** A person in a group: its owner or someone the owner invited. */
/** A reminder or to-do every person in a group ticks; done when nobody is left to. */
/** One conversation of a group: "New chat" starts one, Continue goes back to one. */
export interface GroupConversation {
  id: string
  current: boolean
  count: number
  from: string | null
  to: string | null
  preview: string | null
}

export interface GroupCheck {
  id: string
  code: string
  kind: 'reminder' | 'todo'
  text: string
  /** The chat line it shows under. */
  messageId: string | null
  by: string
  createdAt: string
  done: boolean
  doneAt: string | null
  people: { userId: string; name: string; me: boolean; acked: boolean }[]
  /** Whether I ticked it. */
  mine: boolean
  canRemove: boolean
  /** Whether I may change its text; missing on older servers (then no edit button). */
  canEdit?: boolean
  /** A task: the one person who does it (servers from 2026-11-19). */
  assignee?: { userId: string; name: string; me: boolean } | null
  /** When a task is due by. */
  dueAt?: string | null
  /** Whether I am one who ticks it; missing on older servers (then everyone does). */
  canTick?: boolean
  /** Files on a to-do, oldest first; missing on older servers. */
  files?: TodoFile[]
}

/** A file on a group to-do. `url` is a signed link, good for a day; null when it cannot be opened. */
export interface TodoFile {
  id: string
  name: string
  size: number
  url: string | null
}

export interface GroupPerson {
  userId: string
  name: string
  role: 'owner' | 'member'
  me: boolean
  /** Whether replies in this group are pushed to this person (their own switch). */
  notify?: boolean
}

/** What an invite link opens, shown before joining. */
export interface InvitePreview {
  groupId: string
  groupName: string
  ownerName: string
  bots: string[]
  people: number
}

export interface GroupMessage {
  id: string
  speakerKind: 'user' | 'bot'
  speakerMemberId: string | null
  speakerName: string
  /** Who wrote a user line; null on bot lines (servers from 2026-11-18). */
  senderUserId?: string | null
  /**
   * The writer as the server stored it, never a guess: null on bot lines and on lines with no
   * stored sender (servers from 2026-12-26). The only id used to report or block a line's writer.
   */
  authorUserId?: string | null
  /** True on my own lines (servers from 2026-11-18); see isMine in chatGroups.ts. */
  mine?: boolean
  content: string
  status: string
  turnId: string | null
  hop: number
  attachmentUrl: string | null
  attachmentName: string | null
  createdAt: string
}

export interface GroupTranscript {
  conversationId?: string | null
  group: {
    logo?: string
    /** Automatic icon: an id, null = draw a letter, absent = this app's own icon (servers from 2026-12-09). */
    icon?: string | null
    topicIcon?: string | null
    id: string
    name: string
    members: GroupMember[]
    frontDoor: string | null
    role?: 'owner' | 'member'
    people?: GroupPerson[]
    /** 'direct': a friends' one-to-one chat, no bots (servers from 2026-11-21). */
    kind?: 'group' | 'direct'
    /** The other person in a direct chat; `canWrite` false once you are no longer friends. */
    friend?: PersonCard & { canWrite: boolean; nickname?: string | null }
  }
  messages: GroupMessage[]
  /** Reminders to confirm and to-dos (servers from 2026-11-19). */
  checks?: GroupCheck[]
  /** The conversation before this one, to continue it (servers from 2026-11-19). */
  previous?: GroupConversation | null
  cursor: string | null
  /** `startedAt`: servers from 2026-11-07. */
  /** `steps`: what the bot being asked is doing; servers from 2026-11-08. */
  turn: { id: string; running: boolean; speaking: string | null; startedAt?: string; steps?: { label: string; done: boolean }[] } | null
  /** How the last finished turn ended: who a bot asked but could not reach (answered twice already). */
  /** `timedOut`: the 2-hour limit ended the hand-offs (servers from 2026-11-21). */
  lastTurn: { turnId: string; truncated: boolean; timedOut?: boolean; droppedHandoffs: string[] } | null
}

export interface AlertAction {
  id: string
  label: string
  reply?: string
}

export interface InboxAlert {
  id: string
  sourceType: SourceType
  sourceId: string
  key: string
  botName: string
  avatarLetter: string
  color: string
  title: string | null
  body: string
  priority: 'urgent' | 'normal' | 'low'
  actions: AlertAction[]
  actionTaken: string | null
  read: boolean
  muted: boolean
  createdAt: string
}

export type AlertFilter = 'all' | 'urgent' | 'unread' | 'muted'

export interface AlertList {
  alerts: InboxAlert[]
  counts: { unread: number; urgent: number; muted: number }
}

export interface BotList {
  bots: InboxBot[]
  /** Chats pinned to the top, in pin order. */
  pins?: string[]
}

export interface QuietSettings {
  quietStart: string | null
  quietEnd: string | null
  timezone: string | null
}

export interface Me {
  /** This account has the microphone in chats. */
  chatVoice?: boolean
  user: { id: string; email: string | null; name: string | null; image: string | null }
  sessionId: string
}

export interface CreatedInboxBot {
  bot: { id: string; key: string; name: string; color: string | null; webhookUrl: string | null; keyPrefix: string }
  apiKey: string
  webhookSecret: string
}

/** `data` of a push the server sends. */
export interface PushData {
  type?: string
  alertId?: string
  key?: string
  /** A 1:1 reply: the session it was written in. */
  session?: string
  groupId?: string
}

/** A photo or file the user picked to send to a bot. */
export interface PickedFile {
  /** Retained with a queued or failed send so a desktop restart can retry without its temporary blob URL. */
  codingUpload?: { key: string; requestId: string; path?: string; receipt?: string }
  uri: string
  name: string
  type: string
  size: number | null
}

/** A file bot: a named place to keep files, inside one of the user's own bots. */
export interface FileBot {
  id: string
  name: string
  /** Chat key of the bot that holds the files (`instance:<id>`). */
  hostKey: string
  hostName: string
  hostStatus: string
  fileCount: number
  /** Files and notes together. */
  itemCount: number
  totalBytes: number
  createdAt: string
  /** The newest item, for its row in Chats. */
  last: { kind: 'file' | 'note'; text: string; at: string } | null
}

/** One item in a Saved chat: a file, or a note (text, maybe a link). */
export interface FileBotFile {
  id: string
  kind: 'file' | 'note'
  /** A file's name; empty for a note. */
  name: string
  size: number
  note: string | null
  /** The chat it was saved from, when it came from one. */
  source: string | null
  /** Shown as a picture (decided by the server from the stored file, so a rename cannot change it). */
  picture?: boolean
  createdAt: string
}

/** Someone on Bot Inbox, as a friend or a request shows them. */
export interface PersonCard {
  userId: string
  name: string
  /** Their Bot Inbox ID, which friends add them by. */
  handle: string
}

export interface Friend extends PersonCard {
  nickname?: string | null
  /** Your direct chat with them. */
  groupId: string | null
  /** No longer friends: listed only so the read-only chat stays reachable from Chats. */
  former?: boolean
  lastMessage: { text: string; at: string; mine: boolean; attachmentName: string | null } | null
}

export interface FriendRequest extends PersonCard {
  id: string
  createdAt: string
}

export interface FriendsList {
  me: PersonCard & { link: string }
  friends: Friend[]
  incoming: FriendRequest[]
  outgoing: FriendRequest[]
}

export type FriendState = 'self' | 'friends' | 'sent' | 'incoming' | 'none'

/** Someone I blocked (GET /api/mobile/blocks). */
export interface BlockedPerson {
  userId: string
  name: string
  handle: string | null
  at: string
}

/** A mini-app in the list (GET /api/mobile/mini-apps): a small live app one of your bots built. */
export interface MiniAppSummary {
  id: string
  /** The bot that owns it: built it, keeps it up to date, and is asked to change it. */
  chatKey: string
  title: string
  icon: string
  state: 'building' | 'ready' | 'failed'
  /** The live line under its name. */
  statusText: string
  hidden: boolean
  sort: number
  /** A build or change the bot is still working on. */
  pending: { kind: 'build' | 'change'; note: string; since: string } | null
  /** Why the last build or change did not land (a short code), or null. */
  error: string | null
  /** What was asked for in the build or change under way (or the build that failed). */
  request?: string | null
  updatedAt: string
}

export interface MiniAppDetail extends MiniAppSummary {
  spec: import('../shared/miniApp').MiniAppSpec | null
  version: number
  canUndo: boolean
}
