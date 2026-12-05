import { useColorScheme } from 'react-native'
import { WallpaperSurface } from '../src/WallpaperSurface'

jest.mock('react-native', () => ({
  Image: 'Image',
  View: 'View',
  StyleSheet: { absoluteFill: {} },
  useColorScheme: jest.fn(),
}))
jest.mock('../src/theme', () => ({ usePalette: () => ({ chatBg: '#8090a0' }) }))

describe.each(['light', 'dark'] as const)('custom wallpaper in %s appearance', appearance => {
  it.each(['file:///wallpapers/photo-0', 'data:image/jpeg;base64,legacy', 'data:image/png;base64,new'])(
    'renders the selected image at full opacity (%s)',
    uri => {
      jest.mocked(useColorScheme).mockReturnValue(appearance)
      const surface = WallpaperSurface({ value: { kind: 'photo', uri } })
      expect(surface.props.children.props.source).toEqual({ uri })
      expect(surface.props.children.props.style.opacity).toBe(1)
    },
  )
})
