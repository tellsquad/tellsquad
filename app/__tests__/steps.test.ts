import { currentStep, stepWords } from '../src/steps'
import type { ChatMessage } from '../src/types'

const m = (over: Partial<ChatMessage>): ChatMessage => ({
  id: 'x', role: 'assistant', content: '', status: 'pending', attachmentUrl: null, attachmentName: null, createdAt: '2026-11-03T00:00:00Z', ...over,
})

describe('currentStep', () => {
  it('is the latest running step of the reply being written', () => {
    const steps = [{ label: 'exec', done: true }, { label: 'web_fetch', done: false }]
    expect(currentStep([m({ id: 'u', role: 'user', status: 'complete' }), m({ steps })])).toBe('Reading a web page')
  })

  it('is null when every step is done, or nothing is being written', () => {
    expect(currentStep([m({ steps: [{ label: 'a', done: true }] })])).toBeNull()
    expect(currentStep([m({ status: 'complete', steps: [{ label: 'a', done: false }] })])).toBeNull()
    expect(currentStep([])).toBeNull()
  })
})

describe('stepWords', () => {
  it('puts tool names in plain words', () => {
    expect(stepWords('exec')).toBe('Running a command')
    expect(stepWords('web_fetch')).toBe('Reading a web page')
    expect(stepWords('🔍 web_search: pizza near me')).toBe('Searching the web: pizza near me')
    expect(stepWords('browser_navigate: example.com')).toBe('Using the browser: example.com')
  })
  it('humanises unknown tools and leaves prose alone', () => {
    expect(stepWords('github_create_issue')).toBe('Github create issue')
    expect(stepWords('Thinking about the plan')).toBe('Thinking about the plan')
    expect(stepWords('')).toBe('')
  })
})
