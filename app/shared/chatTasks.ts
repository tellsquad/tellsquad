export const repeats = ['daily', 'weekdays', 'monday', 'once'] as const
export type TaskConfig = {
  title: string
  prompt: string
  time: string
  tz: string
  repeat: typeof repeats[number]
  date: string | null
}
export type TaskRun = {
  at: string
  state: 'running' | 'complete' | 'failed' | 'missed'
  result?: string
}
export type Task = TaskConfig & {
  id: string
  revision: number
  status: 'active' | 'paused' | 'done'
  nextAt: string | null
  runs: TaskRun[]
  session: string
}
export type TaskAction =
  | { action: 'create'; requestId: string; config: TaskConfig; session?: string }
  | { action: 'edit'; id: string; revision: number; config: TaskConfig }
  | { action: 'resume' | 'pause' | 'delete'; id: string; revision: number }
export type TaskList = { tasks: Task[] }
export function taskDraft(tz: string, task?: Task): TaskConfig {
  if (!task) return { title: '', prompt: '', time: '09:00', tz, repeat: 'daily', date: null }
  const { title, prompt, time, repeat, date } = task
  return { title, prompt, time, tz: task.tz, repeat, date }
}
export function validFields(c: TaskConfig): boolean {
  if (!c.title.trim() || c.title.length > 80 || !c.prompt.trim() || c.prompt.length > 2000 ||
    c.prompt.trimStart().startsWith('/') || !c.tz || c.tz.length > 80 ||
    !repeats.includes(c.repeat) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(c.time)) return false
  if (c.repeat !== 'once') return c.date === null
  if (!c.date || !/^20\d\d-\d\d-\d\d$/.test(c.date)) return false
  const day = new Date(c.date + 'T00:00:00Z')
  return Number.isFinite(day.valueOf()) && day.toISOString().startsWith(c.date)
}

type State = {
  tasks: Task[]
  screen: 'closed' | 'list' | 'edit' | 'history'
  selected?: Task
  draft: TaskConfig
  saving: boolean
  loaded: boolean
  error?: 'invalid' | 'conflict' | 'limit' | 'error'
}

// Each mounted conversation has its own store. A late refresh cannot overwrite
// a newer mutation, or show data from a previously selected bot.
export class TaskManager {
  private listeners = new Set<() => void>()
  private sequence = 0
  private requestId = ''
  private state: State
  constructor(private request: (action?: TaskAction) => Promise<TaskList>, private tz: string, private session?: string) {
    this.state = { tasks: [], screen: 'closed', draft: taskDraft(tz), saving: false, loaded: false }
  }
  snapshot = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private set(change: Partial<State>) {
    this.state = { ...this.state, ...change }
    this.listeners.forEach(f => f())
  }
  async refresh(action?: TaskAction) {
    if (this.state.saving) return
    const ticket = ++this.sequence
    if (action) this.set({ saving: true, error: undefined })
    try {
      const { tasks } = await this.request(action)
      if (!Array.isArray(tasks)) throw new Error("Invalid tasks")
      if (ticket !== this.sequence) return
      this.set({ tasks, loaded: true, saving: false, error: undefined,
        ...(action ? { screen: this.state.screen === 'closed' || action.action === 'create' ? 'closed' : 'list', selected: undefined } : {}) })
    } catch (err) {
      if (ticket !== this.sequence) return
      const code = (err as {code?: string})?.code
      const error = code === 'invalid' || code === 'conflict' || code === 'limit' ? code : 'error'
      this.set({ saving: false, error, loaded: true,
        ...(action && this.state.screen === 'closed' ? { screen: 'list' } : {}) })
    }
  }
  close = () => { if (!this.state.saving) this.set({ screen: 'closed', error: undefined }) }
  list = () => {
    if (this.state.saving) return
    this.set({ screen: 'list', loaded: false, error: undefined, selected: undefined })
    void this.refresh()
  }
  edit(selected?: Task) {
    if (!selected && !this.state.saving) this.requestId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
    if (!this.state.saving) this.set({ screen: 'edit', selected, draft: taskDraft(this.tz, selected), error: undefined })
  }
  history(selected: Task) {
    if (this.state.saving) return
    this.set({ screen: 'history', selected, error: undefined })
    void this.refresh()
  }
  update(change: Partial<TaskConfig>) {
    if (!this.state.saving) this.set({ draft: { ...this.state.draft, ...change }, error: undefined })
  }
  save = () => {
    const { draft: config, selected } = this.state
    if (!validFields(config)) return this.set({ error: 'invalid' })
    void this.refresh(selected ? { action: 'edit', id: selected.id, revision: selected.revision, config }
      : { action: 'create', requestId: this.requestId, config, session: this.session })
  }
  change(action: 'resume' | 'pause' | 'delete', task: Task) {
    void this.refresh({ action, id: task.id, revision: task.revision })
  }
}
