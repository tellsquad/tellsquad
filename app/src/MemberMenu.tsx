import { useState } from 'react'
import { router } from 'expo-router'
import { ActionSheet, type SheetOption } from './ActionSheet'
import { TextPrompt } from './TextPrompt'
import { useApi } from './auth'
import { errorMessage } from './hooks'
import { mentionHandle } from './mentions'
import { toast } from './toast'
import type { GroupMember } from './types'
import { t } from './i18n'

const MAX_ROLE_LEN = 160

/**
 * What tapping a bot in a group offers: @mention it, message it privately, set its
 * role, make it the lead, open its settings, or take it out of the group.
 */
export function MemberMenu({
  groupId,
  member,
  members,
  guest = false,
  onMention,
  onChanged,
  onClose,
  mayPublish,
}: {
  groupId: string
  member: GroupMember | null
  members: readonly GroupMember[]
  /** Invited into someone else's group: the bots are theirs, so only mentioning is offered. */
  guest?: boolean
  onMention: (handle: string) => void
  onChanged: () => void
  onClose: () => void
  /** Asked before a role is written (everyone in the group reads it): false does nothing. */
  mayPublish?: () => boolean
}) {
  const api = useApi()
  // The member the role editor or the remove question is open for (the menu closes first).
  const [editing, setEditing] = useState<GroupMember | null>(null)
  const [removing, setRemoving] = useState<GroupMember | null>(null)

  const change = async (m: GroupMember, c: { job?: string; lead?: true }) => {
    if (c.job && mayPublish && !mayPublish()) return
    try {
      await api.updateGroupMember(groupId, m.id, c)
      toast(c.lead ? t('groupInfo.nowLead', { name: m.name }) : t('groupInfo.roleSaved'))
      onChanged()
    } catch (e) {
      toast(errorMessage(e))
    }
  }
  const remove = async (m: GroupMember) => {
    try {
      await api.setGroupMembers(
        groupId,
        members.filter((x) => x.id !== m.id).map((x) => ({ key: x.key, displayName: x.name })),
      )
      toast(t('member.removed', { name: m.name }))
      onChanged()
    } catch (e) {
      toast(errorMessage(e))
    }
  }

  const m = member
  const lead = m?.role === 'front_door'
  const options: SheetOption[] = m && guest
    ? [{ label: t('member.mention', { handle: mentionHandle(m.name) }), icon: 'at', onPress: () => onMention(mentionHandle(m.name)) }]
    : m
    ? [
        { label: t('member.mention', { handle: mentionHandle(m.name) }), icon: 'at', onPress: () => onMention(mentionHandle(m.name)) },
        ...(m.key.startsWith('instance:') || m.key.startsWith('inbox_bot:')
          ? [
              {
                label: t('member.private'),
                icon: 'chatbubble-outline',
                onPress: () => router.push({ pathname: '/chat/[key]', params: { key: m.key, name: m.name, color: m.color, letter: m.avatarLetter, status: m.status } }),
              } as SheetOption,
            ]
          : []),
        { label: m.job ? t('member.editRole') : t('member.setRole'), icon: 'create-outline', onPress: () => {
          if (!mayPublish || mayPublish()) setEditing(m)
        } },
        ...(!lead && members.length > 1 ? [{ label: t('groupInfo.makeLead'), icon: 'star-outline', onPress: () => void change(m, { lead: true }) } as SheetOption] : []),
        { label: t('member.settings'), icon: 'settings-outline', onPress: () => router.push({ pathname: '/bot/[key]', params: { key: m.key } }) },
        // A group keeps at least two bots.
        ...(members.length > 1 ? [{ label: t('member.remove'), icon: 'person-remove-outline', danger: true, onPress: () => setRemoving(m) } as SheetOption] : []),
      ]
    : []

  return (
    <>
      <ActionSheet
        visible={!!m}
        title={m?.name}
        subtitle={m ? [lead && members.length > 1 ? t('groupInfo.lead') : null, m.job || null].filter(Boolean).join(' · ') || undefined : undefined}
        options={options}
        onClose={onClose}
      />
      <TextPrompt
        visible={!!editing}
        title={editing ? t('member.roleTitle', { name: editing.name }) : ''}
        hint={t('groupInfo.roleSeen')}
        initial={editing?.job ?? ''}
        placeholder={t('groupInfo.rolePlaceholder')}
        maxLength={MAX_ROLE_LEN}
        saveLabel={t('groupInfo.saveRole')}
        extra={
          editing?.job
            ? {
                label: t('member.clearRole'),
                onPress: () => {
                  const target = editing
                  setEditing(null)
                  void change(target, { job: '' })
                },
              }
            : undefined
        }
        onSave={(v) => {
          const target = editing
          setEditing(null)
          if (target) void change(target, { job: v.replace(/\s+/g, ' ').trim() })
        }}
        onClose={() => setEditing(null)}
      />
      <ActionSheet
        visible={!!removing}
        title={removing ? t('member.removeTitle', { name: removing.name }) : undefined}
        subtitle={t('member.removeSub')}
        subtitleLines={0}
        options={[
          { label: t('member.remove'), icon: 'person-remove-outline', danger: true, onPress: () => removing && void remove(removing) },
          { label: t('common.cancel'), icon: 'close', onPress: () => undefined },
        ]}
        onClose={() => setRemoving(null)}
      />
    </>
  )
}
