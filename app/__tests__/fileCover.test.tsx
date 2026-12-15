import { render, screen } from '@testing-library/react-native'
import { FileCover } from '../src/FileCover'

jest.mock('../src/config', () => ({ API_BASE_URL: 'https://example.test' }))
jest.mock('../src/auth', () => {
  const mediaHeaders = () => ({})
  return { useAuth: () => ({ mediaHeaders }) }
})

afterEach(() => { jest.restoreAllMocks() })

it.each([
  { lines: ['"A,B",12,13'] },
  { lines: ['legacy'], rows: [['A,B', '12', '13']] },
])('renders quoted CSV fields in separate cells for preview %#', async data => {
  jest.spyOn(global, 'fetch').mockResolvedValue({
    ok: true, headers: { get: () => 'application/json' }, json: async () => data,
  } as unknown as Response)
  await render(<FileCover name="report.csv" url="https://example.test/api/mobile/alert-files/a.csv" />)
  expect(await screen.findByText('A,B')).toBeTruthy()
  expect(screen.getByText('12')).toBeTruthy()
  expect(screen.getByText('13')).toBeTruthy()
})
