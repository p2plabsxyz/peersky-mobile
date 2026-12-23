import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { readFile } from 'node:fs/promises'

import {
  createPeerChatEmojiEntries,
  filterPeerChatEmojiEntries,
  groupPeerChatEmojiEntries,
  PEERCHAT_EMOJI_GROUPS,
  PEERCHAT_EMOJI_SEARCH_MAX_CHARACTERS,
  typedPeerChatEmoji
} from '../../app/peerchat/emoji-search.mjs'

const readJson = async (path) => JSON.parse(await readFile(new URL(`../../${path}`, import.meta.url), 'utf8'))

describe('PeerChat emoji search', () => {
  const entries = createPeerChatEmojiEntries({
    '😀': ['grinning_face', 'happy'],
    '🐱': ['cat_face', 'animal', 'kitten'],
    invalid: 'not-an-array'
  })

  it('builds entries only from valid keyword arrays', () => {
    assert.deepEqual(entries, [
      { emoji: '😀', keywords: ['grinning_face', 'happy'] },
      { emoji: '🐱', keywords: ['cat_face', 'animal', 'kitten'] }
    ])
  })

  it('matches keywords case-insensitively and returns all entries for an empty query', () => {
    assert.deepEqual(filterPeerChatEmojiEntries(entries, 'KIT'), [entries[1]])
    assert.equal(filterPeerChatEmojiEntries(entries, ''), entries)
  })

  it('puts emoji with a word starting with the search first', () => {
    const found = createPeerChatEmojiEntries({
      '🥴': ['woozy_face', 'intoxicated'],
      '😺': ['grinning_cat', 'smile'],
      '🫡': ['saluting face', 'respect'],
      '🐈': ['cat', 'pet']
    })
    assert.deepEqual(filterPeerChatEmojiEntries(found, 'cat').map((entry) => entry.emoji), ['😺', '🐈', '🥴'])
    assert.deepEqual(filterPeerChatEmojiEntries(found, 'face').map((entry) => entry.emoji), ['🥴', '🫡'])
  })

  it('bounds user-controlled search queries', () => {
    const query = `${'x'.repeat(PEERCHAT_EMOJI_SEARCH_MAX_CHARACTERS)}kitten`
    assert.deepEqual(filterPeerChatEmojiEntries(entries, query), [])
  })
})

describe('PeerChat emoji groups', () => {
  it('puts every emoji PeerChat has in exactly one group', async () => {
    const keywords = await readJson('assets/peerchat/emojilib-emoji-en-US.json')
    const groups = await readJson('assets/peerchat/emoji-groups.json')
    assert.deepEqual(Object.keys(groups), PEERCHAT_EMOJI_GROUPS)
    const grouped = Object.values(groups).flat()
    assert.equal(new Set(grouped).size, grouped.length)
    assert.deepEqual([...grouped].sort(), Object.keys(keywords).sort())

    const sections = groupPeerChatEmojiEntries(createPeerChatEmojiEntries(keywords), groups)
    assert.deepEqual(sections.map((section) => section.id), PEERCHAT_EMOJI_GROUPS)
    assert.equal(sections[0].entries[0].emoji, '😀')
    assert.equal(sections.at(-1).entries.some((entry) => entry.emoji === '🇮🇳'), true)
  })

  it('leaves out what is not in the list, and groups it has no data for', () => {
    const entries = createPeerChatEmojiEntries({ '😀': ['grinning_face'] })
    assert.deepEqual(groupPeerChatEmojiEntries(entries, { smileys: ['😀', '🫨'], people: 'not-a-list' }), [
      { id: 'smileys', entries: [{ emoji: '😀', keywords: ['grinning_face'] }] }
    ])
    assert.deepEqual(groupPeerChatEmojiEntries(entries, null), [])
  })
})

describe('An emoji typed with the keyboard', () => {
  it('is taken when it has the shape of one emoji', () => {
    for (const emoji of ['👍', '❤️', '👍🏽', '🏳️‍🌈', '🇮🇳', '1️⃣', '👨‍👩‍👧‍👦', '🏴󠁧󠁢󠁳󠁣󠁴󠁿', '🫟', ' 🙂‍↔️ ']) {
      assert.equal(typedPeerChatEmoji(emoji), emoji.trim(), emoji)
    }
  })

  it('is not taken when it is two, or text', () => {
    for (const value of ['👍👍', 'cat', '😀a', '🇦', '1', '#', '', null, '🔥'.repeat(20)]) {
      assert.equal(typedPeerChatEmoji(value), '', String(value))
    }
  })
})
