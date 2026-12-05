import { useEffect, useRef, useState } from 'react'
import { Alert } from './notice'
import { ActionSheet } from './ActionSheet'
import { useApi } from './auth'
import { statusWord } from './chatList'
import { CODING_AGENTS } from './codingAgents'
import { addSubBotInBackground } from './pendingSubBots'
import { TextPrompt } from './TextPrompt'
import type { InboxBot } from './types'
import { t } from './i18n'

/**
 * Add a sub-bot: pick the bot it goes in (skipped when there is only one) and name
 * it. Setting it up then runs in the background (pendingSubBots), so nothing waits
 * on it. A sub-bot has its own memory and chats inside the same bot, on that bot's
 * model and allowance. A coding workspace's sub-bot also gets a coding agent, and
 * needs the workspace running only to work, not to be made.
 */
export function AddSubBot({
  visible,
  parents,
  bots,
  onClose,
}: {
  visible: boolean
  /** Bots it can go in; one means no picker. */
  parents: InboxBot[]
  /** Every bot in the list, so a lost answer can tell the new sub-bot from older ones. */
  bots: readonly InboxBot[]
  onClose: () => void
}) {
  const api = useApi()
  const [step, setStep] = useState<'pick' | 'name' | 'agent' | null>(null)
  const [name, setName] = useState('')
  const [parent, setParent] = useState<InboxBot | null>(null)
  // Enter and the Add button can both fire before the prompt closes; only the first counts.
  const submitted = useRef(false)

  useEffect(() => {
    if (!visible) return
    submitted.current = false
    if (parents.length === 1) choose(parents[0])
    else setStep('pick')
    // Opening is the only trigger; parents is read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  const close = () => {
    setStep(null)
    onClose()
  }

  function choose(b: InboxBot) {
    if (b.type !== 'coding_workspace' && b.status !== 'running') {
      setStep(null)
      onClose()
      Alert.alert(t('addSub.turnOnFirstTitle', { name: b.name }), t('addSub.turnOnFirst'))
      return
    }
    setParent(b)
    setStep('name')
  }

  const add = (name: string, harness?: string) => {
    if (!parent || submitted.current) return
    submitted.current = true
    setStep(null)
    onClose()
    addSubBotInBackground(api, parent, name, bots, harness)
  }

  const named = (n: string) => {
    if (parent?.type !== 'coding_workspace') return add(n)
    setName(n)
    setStep('agent')
  }

  return (
    <>
      <ActionSheet
        visible={step === 'pick'}
        title={t('addSub.pickTitle')}
        subtitle={t('addSub.pickSubtitle')}
        options={parents.map((b) => ({
          label: b.status === 'running' ? b.name : `${b.name} · ${statusWord(b.status)}`,
          icon: b.type === 'hermes' ? 'sparkles-outline' : b.type === 'coding_workspace' ? 'code-slash-outline' : 'hardware-chip-outline',
          onPress: () => choose(b),
        }))}
        cancel
        onClose={() => step === 'pick' && close()}
      />
      <TextPrompt
        visible={step === 'name'}
        title={parent ? t('addSub.newIn', { name: parent.name }) : t('addSub.new')}
        hint={t(parent?.type === 'coding_workspace' ? 'addSub.hintCoding' : 'addSub.hint')}
        initial=""
        placeholder={t('addSub.placeholder')}
        saveLabel={t('common.add')}
        onSave={named}
        onClose={() => step === 'name' && close()}
      />
      <ActionSheet
        visible={step === 'agent'}
        title={t('addSub.agentTitle', { name })}
        subtitle={t('addSub.agentSub')}
        options={CODING_AGENTS.map((a) => ({ label: a.label, icon: 'terminal-outline' as const, onPress: () => add(name, a.id) }))}
        cancel
        onClose={() => step === 'agent' && close()}
      />
    </>
  )
}
