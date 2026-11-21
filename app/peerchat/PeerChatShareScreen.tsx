import { useMemo, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View
} from 'react-native'

import CheckIcon from '../../assets/icons/bootstrap/check2.svg'
import FileIcon from '../../assets/icons/bootstrap/file-text.svg'
import PlayIcon from '../../assets/icons/bootstrap/play-fill.svg'
import CloseIcon from '../../assets/icons/bootstrap/x-lg.svg'
import { t, tp } from '../i18n/i18n.mjs'
import type { SharedBatch, SharedFile } from '../share-inbox'
import { PEERCHAT_SEARCH_QUERY_MAX_CHARACTERS } from './message-search.mjs'
import { describeSharedLeftOut, isSharedPicture, isSharedVideo } from './shared-files.mjs'

export type PeerChatShareTarget = {
  roomKey: string
  name: string
  avatar: string | null
  isDM: boolean
}

type Colors = {
  background: string
  surface: string
  input: string
  border: string
  text: string
  muted: string
  accent: string
  accentSoft: string
}

export type PeerChatShareProgress = {
  number: number
  total: number
  name: string
}

/**
 * Files another app shared to PeerSky, and the chats to send them to. Any
 * number of chats can be picked; every file goes to each of them. Cancel
 * leaves nothing behind, and while they go out it stops after the one going.
 */
export function PeerChatShareScreen ({
  batch,
  busy,
  colors,
  onCancel,
  onSend,
  progress,
  sending,
  targets
}: {
  batch: SharedBatch
  busy: boolean
  colors: Colors
  onCancel: () => void
  onSend: (roomKeys: string[]) => void
  progress: PeerChatShareProgress | null
  sending: boolean
  targets: PeerChatShareTarget[]
}) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [query, setQuery] = useState('')
  const leftOut = describeSharedLeftOut(batch) as string[]
  const shown = useMemo(() => {
    const search = query.trim().toLowerCase()
    return search ? targets.filter((target) => target.name.toLowerCase().includes(search)) : targets
  }, [query, targets])
  // A chat picked and then gone (left, or closed) is not sent to.
  const pickedKeys = targets.filter((target) => picked.has(target.roomKey)).map((target) => target.roomKey)
  const canSend = pickedKeys.length > 0 && batch.files.length > 0 && !busy && !sending

  function toggle (roomKey: string) {
    if (sending) return
    setPicked((current) => {
      const next = new Set(current)
      if (next.has(roomKey)) next.delete(roomKey)
      else next.add(roomKey)
      return next
    })
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.screen, { backgroundColor: colors.background }]}
    >
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <Text accessibilityRole='header' style={[styles.heading, { color: colors.text }]}>{t('Send to')}</Text>
        <Pressable
          accessibilityLabel={t('Cancel')}
          accessibilityRole='button'
          hitSlop={10}
          onPress={onCancel}
        >
          <CloseIcon width={18} height={18} color={colors.muted} />
        </Pressable>
      </View>
      <FlatList
        contentContainerStyle={styles.list}
        data={batch.files.length ? shown : []}
        keyExtractor={(target) => target.roomKey}
        keyboardShouldPersistTaps='handled'
        ListHeaderComponent={(
          <View style={styles.top}>
            <View style={[styles.files, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              {batch.files.map((file) => <SharedFileRow colors={colors} file={file} key={file.uri} />)}
              {!batch.files.length && (
                <Text style={[styles.note, { color: colors.text }]}>{t('There is nothing here PeerSky can send.')}</Text>
              )}
            </View>
            {leftOut.map((line) => (
              <Text key={line} style={[styles.note, { color: colors.muted }]}>{line}</Text>
            ))}
            {batch.files.length > 0 && (
              <TextInput
                autoCapitalize='none'
                autoCorrect={false}
                editable={!sending}
                maxLength={PEERCHAT_SEARCH_QUERY_MAX_CHARACTERS}
                onChangeText={setQuery}
                placeholder={t('Search chats')}
                placeholderTextColor={colors.muted}
                returnKeyType='search'
                style={[styles.search, { backgroundColor: colors.input, color: colors.text }]}
                value={query}
              />
            )}
          </View>
        )}
        ListEmptyComponent={batch.files.length && !query.trim()
          ? <Text style={[styles.note, styles.empty, { color: colors.muted }]}>{t('No chats to send to yet.')}</Text>
          : null}
        renderItem={({ item }) => {
          const checked = picked.has(item.roomKey)
          return (
            <Pressable
              accessibilityLabel={item.name}
              accessibilityRole='checkbox'
              accessibilityState={{ checked, disabled: sending }}
              onPress={() => toggle(item.roomKey)}
              style={({ pressed }) => [
                styles.row,
                { borderBottomColor: colors.border },
                pressed ? { backgroundColor: colors.input } : null
              ]}
            >
              {item.avatar
                ? <Image source={{ uri: item.avatar }} style={styles.avatar} />
                : (
                  <View style={[styles.avatar, styles.avatarFallback, { backgroundColor: colors.accentSoft }]}>
                    <Text style={[styles.avatarText, { color: colors.accent }]}>{initials(item.name)}</Text>
                  </View>
                  )}
              <Text numberOfLines={1} style={[styles.rowName, { color: colors.text }]}>{item.name}</Text>
              <View
                style={[
                  styles.check,
                  checked
                    ? { backgroundColor: colors.accent, borderColor: colors.accent }
                    : { borderColor: colors.muted }
                ]}
              >
                {checked && <CheckIcon width={14} height={14} color='#ffffff' />}
              </View>
            </Pressable>
          )
        }}
      />
      <View style={[styles.footer, { backgroundColor: colors.surface, borderTopColor: colors.border }]}>
        {progress && (
          <View style={styles.progress}>
            <ActivityIndicator color={colors.accent} size='small' />
            <Text numberOfLines={1} style={[styles.progressText, { color: colors.muted }]}>
              {t('Uploading {number} of {count}: {name}', { number: progress.number, count: progress.total, name: progress.name })}
            </Text>
          </View>
        )}
        <Pressable
          accessibilityRole='button'
          accessibilityState={{ disabled: !canSend }}
          disabled={!canSend}
          onPress={() => onSend(pickedKeys)}
          style={[styles.send, { backgroundColor: colors.accent }, canSend ? null : styles.disabled]}
        >
          {sending && !progress
            ? <ActivityIndicator color='#ffffff' />
            : (
              <Text style={styles.sendText}>
                {pickedKeys.length > 1
                  ? tp({ one: 'Send to {count} chat', other: 'Send to {count} chats' }, pickedKeys.length)
                  : t('Send')}
              </Text>
              )}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  )
}

function SharedFileRow ({ colors, file }: { colors: Colors, file: SharedFile }) {
  const picture = isSharedPicture(file)
  const video = !picture && isSharedVideo(file)
  return (
    <View style={styles.file}>
      {picture
        ? <Image resizeMethod='resize' resizeMode='cover' source={{ uri: file.uri }} style={[styles.thumb, { backgroundColor: colors.input }]} />
        : (
          <View style={[styles.thumb, styles.thumbIcon, { backgroundColor: colors.accentSoft }]}>
            {video
              ? <PlayIcon width={20} height={20} color={colors.accent} />
              : <FileIcon width={20} height={20} color={colors.accent} />}
          </View>
          )}
      <View style={styles.fileCopy}>
        <Text ellipsizeMode='middle' numberOfLines={1} style={[styles.fileName, { color: colors.text }]}>{file.name}</Text>
        <Text style={[styles.fileSize, { color: colors.muted }]}>{formatSharedSize(file.size)}</Text>
      </View>
    </View>
  )
}

function formatSharedSize (bytes: number) {
  if (bytes < 1024) return t('{size} B', { size: bytes })
  if (bytes < 1024 * 1024) return t('{size} KB', { size: (bytes / 1024).toFixed(1) })
  if (bytes < 1024 * 1024 * 1024) return t('{size} MB', { size: (bytes / (1024 * 1024)).toFixed(1) })
  return t('{size} GB', { size: (bytes / (1024 * 1024 * 1024)).toFixed(2) })
}

function initials (name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'PC'
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', minHeight: 54, paddingHorizontal: 16 },
  heading: { flex: 1, fontSize: 19, fontWeight: '900' },
  list: { paddingBottom: 16 },
  top: { gap: 10, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  files: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, gap: 10, padding: 10 },
  file: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  thumb: { borderRadius: 8, height: 44, width: 44 },
  thumbIcon: { alignItems: 'center', justifyContent: 'center' },
  fileCopy: { flex: 1, gap: 2 },
  fileName: { fontSize: 14, fontWeight: '700' },
  fileSize: { fontSize: 12 },
  note: { fontSize: 13, lineHeight: 18 },
  empty: { paddingHorizontal: 16, paddingVertical: 20, textAlign: 'center' },
  search: { borderRadius: 10, fontSize: 14, minHeight: 42, paddingHorizontal: 12, paddingVertical: 9 },
  row: { alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', gap: 11, minHeight: 60, paddingHorizontal: 16, paddingVertical: 8 },
  avatar: { borderRadius: 20, height: 40, width: 40 },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 13, fontWeight: '900' },
  rowName: { flex: 1, fontSize: 15, fontWeight: '800' },
  check: { alignItems: 'center', borderRadius: 12, borderWidth: 2, height: 24, justifyContent: 'center', width: 24 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, gap: 8, paddingBottom: 14, paddingHorizontal: 16, paddingTop: 10 },
  progress: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  progressText: { flex: 1, fontSize: 13 },
  send: { alignItems: 'center', borderRadius: 12, justifyContent: 'center', minHeight: 48 },
  sendText: { color: '#ffffff', fontSize: 15, fontWeight: '900' },
  disabled: { opacity: 0.45 }
})
