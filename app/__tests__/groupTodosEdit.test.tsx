import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import GroupTodos from '../app/group-todos/[id]'
import { ApiError } from '../src/api'
import type { GroupCheck } from '../src/types'

jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  return {
    useFocusEffect: (fn: () => void | (() => void)) => React.useEffect(fn, [fn]),
    useLocalSearchParams: () => ({ id: 'g1' }),
    router: { push: jest.fn() },
    Stack: { Screen: () => null },
  }
})
jest.mock('@expo/vector-icons/Ionicons', () => () => null)
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
jest.mock('../src/TaskShareButton', () => ({ TaskShareButton: () => null }))
jest.mock('../src/toast', () => ({ toast: jest.fn() }))
jest.mock('../src/auth', () => ({ useApi: () => mockApi, useAuth: () => ({ api: mockApi, mediaHeaders: () => ({}), getToken: () => mockToken }) }))
// Each test signs in as its own account, agreed to the community rules unless it says otherwise.
let mockToken = 'bix_test'
let mockRulesAgreed = true
jest.mock('../src/cache', () => ({
  ...jest.requireActual('../src/cache'),
  readCache: (k: string) => (k.startsWith('terms_') && mockRulesAgreed ? jest.requireActual('../src/moderation').TERMS_VERSION : null),
  writeCache: () => true,
}))
jest.mock('../src/pickFile', () => ({
  ...jest.requireActual('../src/pickFile'),
  pickFiles: jest.fn(async () => ({ ok: true, files: [{ uri: 'file:///plan.html', name: 'plan.html', type: 'text/html', size: 12 }], tooLarge: [] })),
}))
jest.mock('../src/chatUi', () => ({
  // The sheet, reduced to its File option.
  AttachSheet: ({ visible, onPick }: { visible: boolean; onPick: (k: 'file') => void }) => {
    const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native')
    return visible ? (
      <Pressable accessibilityRole="button" accessibilityLabel="Pick a file" onPress={() => onPick('file')}>
        <Text>File</Text>
      </Pressable>
    ) : null
  },
  openAttachment: jest.fn(),
}))

const todo = (id: string, text: string, extra: Partial<GroupCheck> = {}): GroupCheck => ({
  id,
  code: id,
  kind: 'todo',
  text,
  messageId: null,
  by: 'life',
  createdAt: '2026-12-01T00:00:00Z',
  done: false,
  doneAt: null,
  people: [],
  mine: false,
  canRemove: true,
  canEdit: true,
  ...extra,
})

let checks: GroupCheck[]
const mockApi = {
  groupChecks: jest.fn(async () => ({ checks })),
  editGroupCheck: jest.fn(async (_g: string, _c: string, _text: string, _from: string): Promise<{ ok: true }> => ({ ok: true })),
  addGroupTodo: jest.fn(async (_g: string, _text: string) => ({ id: 'new1' })),
  addTodoFile: jest.fn(async (_g: string, _c: string, _f: unknown) => ({ ids: ['f1'] })),
  session: () => ({ current: () => true }),
  // The real batch sends one request per file: recorded here per file.
  addTodoFiles: jest.fn(async (g: string, c: string, files: readonly unknown[], _onFail: unknown, _asOf?: unknown) => {
    for (const f of files) await mockApi.addTodoFile(g, c, f)
  }),
  removeTodoFile: jest.fn(async (_g: string, _c: string, _f: string) => ({ ok: true as const })),
  setGroupCheck: jest.fn(async (_g: string, _c: string, _done: boolean) => ({ ok: true as const })),
  termsVersion: jest.fn(async () => ({ version: null as string | null })),
  acceptTerms: jest.fn(async (_v: string) => ({ ok: true as const })),
}

let account = 0
beforeEach(() => {
  mockToken = `bix_test_${++account}`
  mockRulesAgreed = true
  mockApi.acceptTerms.mockClear()
  checks = [todo('c1', '周报草稿：数据、图表'), todo('c2', 'Buy milk')]
  mockApi.groupChecks.mockClear()
  mockApi.addGroupTodo.mockClear()
  mockApi.addTodoFile.mockClear()
  mockApi.removeTodoFile.mockClear()
  mockApi.setGroupCheck.mockClear()
  mockApi.editGroupCheck.mockReset()
  // Stored like the server does, so the refetch after a save reads it back.
  mockApi.editGroupCheck.mockImplementation(async (_g, c, text) => {
    checks = checks.map((x) => (x.id === c ? { ...x, text } : x))
    return { ok: true }
  })
})

it('edits a to-do in place: pencil, type, save sends the text it started from', async () => {
  await render(<GroupTodos />)
  await screen.findByText('周报草稿：数据、图表')
  await fireEvent.press(screen.getAllByRole('button', { name: 'Edit to-do' })[0])
  const field = screen.getByDisplayValue('周报草稿：数据、图表')
  await fireEvent.changeText(field, '周报草稿：数据、图表、结论')
  await act(async () => {
    fireEvent.press(screen.getByLabelText('Save'))
  })
  expect(mockApi.editGroupCheck).toHaveBeenCalledWith('g1', 'c1', '周报草稿：数据、图表、结论', '周报草稿：数据、图表')
  expect(await screen.findByText('周报草稿：数据、图表、结论')).toBeTruthy()
  expect(screen.queryByLabelText('Save')).toBeNull()
})

it('cancel and an untouched save write nothing; no pencil without canEdit', async () => {
  checks = [todo('c1', 'Mine'), todo('c2', 'Not mine', { canEdit: false, canRemove: false })]
  await render(<GroupTodos />)
  await screen.findByText('Not mine')
  expect(screen.getAllByRole('button', { name: 'Edit to-do' })).toHaveLength(1)
  await fireEvent.press(screen.getByRole('button', { name: 'Edit to-do' }))
  await fireEvent.press(screen.getByLabelText('Cancel'))
  await fireEvent.press(screen.getByRole('button', { name: 'Edit to-do' }))
  await act(async () => {
    fireEvent.press(screen.getByLabelText('Save'))
  })
  expect(mockApi.editGroupCheck).not.toHaveBeenCalled()
  expect(screen.getByText('Mine')).toBeTruthy()
})

it('one edit at a time: the other pencils are disabled while editing', async () => {
  await render(<GroupTodos />)
  await screen.findByText('Buy milk')
  await fireEvent.press(screen.getAllByRole('button', { name: 'Edit to-do' })[0])
  const other = screen.getByRole('button', { name: 'Edit to-do' })
  expect(other.props.accessibilityState?.disabled ?? other.props['aria-disabled']).toBe(true)
})

it('on a conflict keeps the draft open and saves against the newer text next time', async () => {
  await render(<GroupTodos />)
  await screen.findByText('Buy milk')
  await fireEvent.press(screen.getAllByRole('button', { name: 'Edit to-do' })[1])
  await fireEvent.changeText(screen.getByDisplayValue('Buy milk'), 'Buy oat milk')
  mockApi.editGroupCheck.mockRejectedValueOnce(new ApiError(409, 'conflict', 'conflict'))
  checks = [checks[0], todo('c2', 'Buy whole milk')]
  await act(async () => {
    fireEvent.press(screen.getByLabelText('Save'))
  })
  expect(screen.getByDisplayValue('Buy oat milk')).toBeTruthy()
  await act(async () => {
    fireEvent.press(screen.getByLabelText('Save'))
  })
  expect(mockApi.editGroupCheck).toHaveBeenLastCalledWith('g1', 'c2', 'Buy oat milk', 'Buy whole milk')
})

describe('files on a to-do', () => {
  const file = { id: 'f1', name: 'mockup.html', size: 10, url: '/api/mobile/groups/g1/todo-files/todo-x.html?exp=1&sig=s' }

  it('shows a to-do\'s files, each opened by a tap', async () => {
    const { openAttachment } = jest.requireMock<{ openAttachment: jest.Mock }>('../src/chatUi')
    checks = [todo('c1', 'Review the mockup', { files: [file] })]
    await render(<GroupTodos />)
    await fireEvent.press(await screen.findByLabelText('Open mockup.html'))
    expect(openAttachment).toHaveBeenCalledWith(expect.stringContaining('/todo-files/todo-x.html'), 'mockup.html', expect.any(Function))
  })

  it('adds a new to-do with a file: the to-do first, then its file onto it', async () => {
    await render(<GroupTodos />)
    await screen.findByText('Buy milk')
    await fireEvent.changeText(screen.getByPlaceholderText('Add a to-do'), 'Check this page')
    await fireEvent.press(screen.getAllByRole('button', { name: 'Add a file' })[0])
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Pick a file'))
    })
    expect(await screen.findByText('plan.html')).toBeTruthy()
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Add'))
    })
    expect(mockApi.addGroupTodo).toHaveBeenCalledWith('g1', 'Check this page')
    expect(mockApi.addTodoFile).toHaveBeenCalledWith('g1', 'new1', expect.objectContaining({ name: 'plan.html' }))
  })

  it('a to-do of only a file is named after it', async () => {
    await render(<GroupTodos />)
    await screen.findByText('Buy milk')
    await fireEvent.press(screen.getAllByRole('button', { name: 'Add a file' })[0])
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Pick a file'))
    })
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Add'))
    })
    expect(mockApi.addGroupTodo).toHaveBeenCalledWith('g1', 'plan.html')
  })

  it('while editing, files can be removed and added at once', async () => {
    checks = [todo('c1', 'Review the mockup', { files: [file] })]
    await render(<GroupTodos />)
    await fireEvent.press(await screen.findByRole('button', { name: 'Edit to-do' }))
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Remove mockup.html'))
    })
    expect(mockApi.removeTodoFile).toHaveBeenCalledWith('g1', 'c1', 'f1')
    await fireEvent.press(screen.getAllByRole('button', { name: 'Add a file' })[1])
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Pick a file'))
    })
    expect(mockApi.addTodoFile).toHaveBeenCalledWith('g1', 'c1', expect.objectContaining({ name: 'plan.html' }))
  })
})

describe('the community rules', () => {
  it('not agreed: Add opens them and adds nothing, the words stay; agreed, the next Add adds it once', async () => {
    mockRulesAgreed = false
    await render(<GroupTodos />)
    await screen.findByText('Buy milk')
    await fireEvent.changeText(screen.getByPlaceholderText('Add a to-do'), 'Plan the trip')
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Add'))
    })
    await act(async () => {
      fireEvent.press(await screen.findByLabelText('I agree'))
    })
    expect(mockApi.acceptTerms).toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByLabelText('I agree')).toBeNull())
    expect(mockApi.addGroupTodo).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('Add a to-do').props.value).toBe('Plan the trip')
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Add'))
    })
    await waitFor(() => expect(mockApi.addGroupTodo).toHaveBeenCalledTimes(1))
    expect(mockApi.addGroupTodo).toHaveBeenCalledWith('g1', 'Plan the trip')
  })

  it('not agreed: an edit is not saved, and stays open as typed', async () => {
    mockRulesAgreed = false
    await render(<GroupTodos />)
    await screen.findByText('Buy milk')
    await fireEvent.press(screen.getAllByRole('button', { name: 'Edit to-do' })[1])
    await fireEvent.changeText(screen.getByDisplayValue('Buy milk'), 'Buy oat milk')
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Save'))
    })
    expect(await screen.findByLabelText('I agree')).toBeTruthy()
    expect(mockApi.editGroupCheck).not.toHaveBeenCalled()
    expect(screen.getByDisplayValue('Buy oat milk')).toBeTruthy()
  })

  it('not agreed: ticking a to-do done (told to the group with my name) opens them and marks nothing', async () => {
    mockRulesAgreed = false
    await render(<GroupTodos />)
    await act(async () => {
      fireEvent.press(await screen.findByRole('checkbox', { name: 'Buy milk' }))
    })
    expect(await screen.findByLabelText('I agree')).toBeTruthy()
    expect(mockApi.setGroupCheck).not.toHaveBeenCalled()
  })

  it('not agreed: un-ticking my own tick still works (it publishes nothing)', async () => {
    mockRulesAgreed = false
    checks = [{ ...todo('c2', 'Buy milk'), mine: true }]
    await render(<GroupTodos />)
    await act(async () => {
      fireEvent.press(await screen.findByRole('checkbox', { name: 'Buy milk' }))
    })
    await waitFor(() => expect(mockApi.setGroupCheck).toHaveBeenCalledWith('g1', 'c2', false))
    expect(screen.queryByLabelText('I agree')).toBeNull()
  })
})
