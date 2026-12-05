import { useState } from 'react'
import { Platform, Pressable, Share } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import Ionicons from '@expo/vector-icons/Ionicons'
import { ActionSheet, type SheetOption } from './ActionSheet'
import { errorMessage } from './hooks'
import { t } from './i18n'
import { startSendTo } from './sendTo'
import { shareTaskOutside, taskShareDraft } from './taskShare'
import { usePalette } from './theme'
import { toast } from './toast'
import type { GroupCheck } from './types'

export function TaskShareButton({ check, size = 19 }: { check: GroupCheck; size?: number }) {
  const p = usePalette()
  const [open, setOpen] = useState(false)
  const sendToChat = () => {
    const draft = taskShareDraft(check)
    if (draft) startSendTo(draft.parts, draft.from)
  }
  const shareOutside = () => {
    void shareTaskOutside(check, {
      platform: Platform.OS,
      share: async (text) => Share.share({ message: text }).then(() => true, () => false),
      copy: async (text) => { await Clipboard.setStringAsync(text) },
      notice: () => toast(t('task.shareCopied')),
    }).catch((e) => toast(errorMessage(e)))
  }
  const options: SheetOption[] = [
    { label: t('task.shareToChat'), icon: 'paper-plane-outline', onPress: sendToChat },
    { label: t('task.shareToApps'), icon: 'share-outline', onPress: shareOutside },
  ]
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={t('task.share')}
        style={{ marginLeft: 8 }}
      >
        <Ionicons name="share-outline" size={size} color={p.secondary} />
      </Pressable>
      <ActionSheet visible={open} title={t('task.shareTitle')} options={options} cancel onClose={() => setOpen(false)} />
    </>
  )
}
