import { useRef, useState } from 'react'
import { View } from 'react-native'
import { useApi } from './auth'
import { errorMessage } from './hooks'
import { t } from './i18n'
import { Alert } from './notice'
import { pickFile, pickFailureText } from './pickFile'
import type { PickedFile } from './types'
import { SmallButton } from './ui'
import { useLaunchTerms } from './launchModeration'

export function LogoEditor({ chatKey, logo, onSaved }: {
  chatKey: string
  logo?: string
  onSaved: (logo?: string) => void
}) {
  const api = useApi()
  // A group's picture, and a bot's (it shows in the groups it is in), are seen by other people:
  // the community rules before a new one is even picked. Removing one publishes nothing.
  const terms = useLaunchTerms()
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  async function save(remove: boolean) {
    if (pending.current) return
    if (!remove && !terms.allowed()) return
    pending.current = true
    setBusy(true)
    try {
      let file: PickedFile | null = null
      if (!remove) {
        const picked = await pickFile('logo')
        if (!picked.ok) {
          const message = picked.reason === 'too_large' ? t('logo.invalid') : pickFailureText('photo', picked.reason)
          if (message) Alert.alert(t('bot.saveFailed'), message)
          return
        }
        file = picked.file
      }
      const result = await api.setLogo(chatKey, file)
      onSaved(result.logo ?? undefined)
    } catch (error) {
      Alert.alert(t('bot.saveFailed'), errorMessage(error))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', marginVertical: 6 }}>
      <SmallButton disabled={busy} label={t(busy ? 'common.saving' : 'logo.choose')} icon="image-outline" onPress={() => void save(false)} />
      {logo && <SmallButton disabled={busy} label={t('logo.remove')} onPress={() => void save(true)} />}
      {terms.element}
    </View>
  )
}
