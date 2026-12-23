import { useMemo, useRef, useState } from 'react'
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewToken
} from 'react-native'

import { msg, t, tKey } from '../i18n/i18n.mjs'
import {
  filterPeerChatEmojiEntries,
  PEERCHAT_EMOJI_SEARCH_MAX_CHARACTERS,
  typedPeerChatEmoji
} from './emoji-search.mjs'

type Colors = {
  input: string
  text: string
  muted: string
  accent: string
  accentSoft: string
}

export type PeerChatEmojiEntry = { emoji: string, keywords: string[] }
export type PeerChatEmojiGroup = { id: string, entries: PeerChatEmojiEntry[] }

type Row = { key: string, group: string, title?: string, emoji?: string[] }

const COLUMNS = 8
const ROW_HEIGHT = 44
const TITLE_HEIGHT = 30
const VIEWABILITY = { itemVisiblePercentThreshold: 50 }

// Each group's tab, as a keyboard shows it.
const GROUPS: Record<string, { icon: string, title: string }> = {
  recent: { icon: '🕘', title: msg('Recent') },
  smileys: { icon: '😀', title: msg('Smileys and emotion') },
  people: { icon: '👋', title: msg('People and body') },
  animals: { icon: '🐻', title: msg('Animals and nature') },
  food: { icon: '🍔', title: msg('Food and drink') },
  travel: { icon: '✈️', title: msg('Travel and places') },
  activities: { icon: '⚽', title: msg('Activities') },
  objects: { icon: '💡', title: msg('Objects') },
  symbols: { icon: '🔣', title: msg('Symbols') },
  flags: { icon: '🏁', title: msg('Flags') }
}

function emojiRows (group: string, list: string[]) {
  const rows: Row[] = []
  for (let index = 0; index < list.length; index += COLUMNS) {
    rows.push({ key: `${group}:${index}`, group, emoji: list.slice(index, index + COLUMNS) })
  }
  return rows
}

// Every emoji by group or by its words, plus one typed with the keyboard's
// own emoji. Works offline: the list comes with the app.
export function EmojiPicker ({
  colors,
  entries,
  groups,
  label,
  onPick,
  recent,
  selected
}: {
  colors: Colors
  entries: PeerChatEmojiEntry[]
  groups: PeerChatEmojiGroup[]
  // What picking one does, said with the emoji, for screen readers.
  label: (emoji: string) => string
  onPick: (emoji: string) => void
  recent: string[]
  selected?: string
}) {
  const [query, setQuery] = useState('')
  const [shownGroup, setShownGroup] = useState('')
  const listRef = useRef<FlatList<Row>>(null)

  const rows = useMemo(() => {
    if (query.trim()) {
      const found = (filterPeerChatEmojiEntries(entries, query) as PeerChatEmojiEntry[]).map((entry) => entry.emoji)
      const typed = typedPeerChatEmoji(query)
      return emojiRows('found', typed && !found.includes(typed) ? [typed, ...found] : found)
    }
    const sections = recent.length > 0 ? [{ id: 'recent', list: recent }] : []
    for (const group of groups) sections.push({ id: group.id, list: group.entries.map((entry) => entry.emoji) })
    return sections.flatMap(({ id, list }) => [
      { key: id, group: id, title: tKey(GROUPS[id]?.title || id) },
      ...emojiRows(id, list)
    ])
  }, [entries, groups, query, recent])

  const offsets = useMemo(() => {
    const list = [0]
    for (const row of rows) list.push(list[list.length - 1] + (row.title ? TITLE_HEIGHT : ROW_HEIGHT))
    return list
  }, [rows])

  const tabs = recent.length > 0 ? ['recent', ...groups.map((group) => group.id)] : groups.map((group) => group.id)
  const currentGroup = shownGroup || tabs[0]

  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken<Row>[] }) => {
    const first = viewableItems.find((token) => token.isViewable)?.item
    if (first && first.group !== 'found') setShownGroup(first.group)
  }).current

  function showGroup (id: string) {
    const index = rows.findIndex((row) => row.title && row.group === id)
    if (index < 0) return
    setShownGroup(id)
    listRef.current?.scrollToIndex({ animated: false, index })
  }

  return (
    <View style={styles.picker}>
      <TextInput
        accessibilityLabel={t('Search emoji, e.g. cat')}
        autoCapitalize='none'
        autoCorrect={false}
        maxLength={PEERCHAT_EMOJI_SEARCH_MAX_CHARACTERS}
        onChangeText={setQuery}
        placeholder={t('Search emoji, e.g. cat')}
        placeholderTextColor={colors.muted}
        style={[styles.search, { backgroundColor: colors.input, color: colors.text }]}
        value={query}
      />
      {!query.trim() && (
        <View accessibilityRole='tablist' style={styles.tabs}>
          {tabs.map((id) => {
            const current = id === currentGroup
            return (
              <Pressable
                accessibilityLabel={tKey(GROUPS[id]?.title || id)}
                accessibilityRole='tab'
                accessibilityState={{ selected: current }}
                hitSlop={4}
                key={id}
                onPress={() => showGroup(id)}
                style={[styles.tab, current ? { backgroundColor: colors.accentSoft } : null]}
              >
                <Text allowFontScaling={false} style={[styles.tabIcon, current ? null : styles.tabIconIdle]}>{GROUPS[id]?.icon}</Text>
              </Pressable>
            )
          })}
        </View>
      )}
      <FlatList
        data={rows}
        getItemLayout={(_data, index) => ({ index, length: offsets[index + 1] - offsets[index], offset: offsets[index] })}
        initialNumToRender={12}
        keyboardShouldPersistTaps='handled'
        keyExtractor={(row) => row.key}
        ListEmptyComponent={<Text style={[styles.empty, { color: colors.muted }]}>{t('No emoji found')}</Text>}
        maxToRenderPerBatch={12}
        onViewableItemsChanged={onViewableItemsChanged}
        ref={listRef}
        renderItem={({ item }) => item.title
          ? <Text accessibilityRole='header' style={[styles.title, { color: colors.muted }]}>{item.title}</Text>
          : (
            <View style={styles.row}>
              {(item.emoji || []).map((emoji) => (
                <Pressable
                  accessibilityLabel={label(emoji)}
                  accessibilityRole='button'
                  accessibilityState={{ selected: emoji === selected }}
                  key={emoji}
                  onPress={() => onPick(emoji)}
                  style={({ pressed }) => [
                    styles.cell,
                    emoji === selected ? { backgroundColor: colors.accentSoft } : null,
                    pressed ? styles.pressed : null
                  ]}
                >
                  <Text allowFontScaling={false} style={styles.emoji}>{emoji}</Text>
                </Pressable>
              ))}
              {Array.from({ length: COLUMNS - (item.emoji || []).length }, (_value, index) => (
                <View key={`gap-${index}`} style={styles.cell} />
              ))}
            </View>
            )}
        style={styles.list}
        viewabilityConfig={VIEWABILITY}
        windowSize={7}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  picker: { flexShrink: 1, gap: 8 },
  search: { borderRadius: 10, fontSize: 15, minHeight: 40, paddingHorizontal: 12, paddingVertical: 8 },
  tabs: { flexDirection: 'row', justifyContent: 'space-between' },
  tab: { alignItems: 'center', borderRadius: 10, height: 34, justifyContent: 'center', minWidth: 30, paddingHorizontal: 2 },
  tabIcon: { fontSize: 19 },
  tabIconIdle: { opacity: 0.55 },
  // Shorter on a small screen with the keyboard up, down to two rows.
  list: { flexGrow: 0, flexShrink: 1, height: ROW_HEIGHT * 6 + TITLE_HEIGHT, minHeight: ROW_HEIGHT * 2 },
  title: { fontSize: 11, fontWeight: '800', height: TITLE_HEIGHT, paddingTop: 10, textTransform: 'uppercase' },
  row: { flexDirection: 'row', height: ROW_HEIGHT },
  cell: { alignItems: 'center', borderRadius: 10, flex: 1, height: ROW_HEIGHT, justifyContent: 'center' },
  emoji: { fontSize: 26 },
  pressed: { opacity: 0.55 },
  empty: { fontSize: 13, paddingVertical: 24, textAlign: 'center' }
})
