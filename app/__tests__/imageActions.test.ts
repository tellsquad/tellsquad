jest.mock('expo-file-system/legacy', () => ({}))
jest.mock('expo-intent-launcher', () => ({}))
jest.mock('expo-clipboard', () => ({}))
jest.mock('../src/cache', () => ({ readCache: () => null, writeCache: () => undefined }))
import { imageFileName, imageType } from '../src/imageActions'

describe('imageFileName', () => {
  it('keeps a picture name, and adds the type it was sent as when there is none', () => {
    expect(imageFileName('chart.png')).toBe('chart.png')
    expect(imageFileName('report page 5', 'image/webp')).toBe('report page 5.webp')
    expect(imageFileName('report', 'image/png; charset=binary')).toBe('report.png')
    expect(imageFileName('', null)).toBe('image.jpg')
  })
  it('makes a name the phone accepts', () => {
    expect(imageFileName('a/b:c?.png')).toBe('a_b_c_.png')
  })
})

describe('imageType', () => {
  it('reads the type from the extension', () => {
    expect(imageType('x.PNG')).toBe('image/png')
    expect(imageType('x.jpeg')).toBe('image/jpeg')
    expect(imageType('x')).toBe('image/jpeg')
  })
})
