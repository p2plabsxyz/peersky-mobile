import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createPicturePick, profileDraftChanged, roomDraftChanged } from '../../app/peerchat/drafts.mjs'

describe('PeerChat unsaved changes', () => {
  const profile = { username: 'Alice', bio: 'Hello', avatar: 'data:image/jpeg;base64,a', linkPreview: true }
  const draft = { name: 'Alice', bio: 'Hello', avatar: 'data:image/jpeg;base64,a', linkPreview: true }

  it('sees none in settings left as they opened', () => {
    assert.equal(profileDraftChanged(profile, draft), false)
    assert.equal(profileDraftChanged(profile, { ...draft, name: ' Alice ', bio: 'Hello ' }), false)
    // A profile saved before link previews had a choice has them on.
    assert.equal(profileDraftChanged({ ...profile, linkPreview: undefined }, draft), false)
  })

  it('sees a new picture, name, bio or link preview choice', () => {
    assert.equal(profileDraftChanged(profile, { ...draft, avatar: 'data:image/jpeg;base64,b' }), true)
    assert.equal(profileDraftChanged({ ...profile, avatar: undefined }, { ...draft, avatar: 'data:image/jpeg;base64,b' }), true)
    assert.equal(profileDraftChanged(profile, { ...draft, name: 'Alicia' }), true)
    assert.equal(profileDraftChanged(profile, { ...draft, bio: '' }), true)
    assert.equal(profileDraftChanged(profile, { ...draft, linkPreview: false }), true)
  })

  const room = {
    roomKey: 'room',
    name: 'Hikers',
    bio: '',
    link: '',
    avatar: null,
    checks: { abuseFilter: true, nsfwFilter: true, adultDomainFilter: false },
    spamRateLimit: 10
  }

  it('sees none in Edit room left as it opened', () => {
    assert.equal(roomDraftChanged(room, { ...room, checks: { ...room.checks } }), false)
    assert.equal(roomDraftChanged(room, { ...room, name: 'Hikers ' }), false)
    assert.equal(roomDraftChanged(null, room), false)
    assert.equal(roomDraftChanged(room, null), false)
  })

  it('sees a new room picture, name, check or spam limit', () => {
    assert.equal(roomDraftChanged(room, { ...room, avatar: 'data:image/jpeg;base64,c' }), true)
    assert.equal(roomDraftChanged(room, { ...room, name: 'Climbers' }), true)
    assert.equal(roomDraftChanged(room, { ...room, link: 'https://example.org' }), true)
    assert.equal(roomDraftChanged(room, { ...room, checks: { ...room.checks, adultDomainFilter: true } }), true)
    assert.equal(roomDraftChanged(room, { ...room, spamRateLimit: 20 }), true)
  })
})

describe('a picture on its way into a PeerChat profile or room', () => {
  // The picker and the smaller copy answer when the test says so, as a photo
  // from iCloud or a big one takes a moment.
  function picking (pictures, current = null) {
    const pick = { shown: [] }
    pick.done = pictures.run({
      choose: () => new Promise((resolve, reject) => { pick.chosen = resolve; pick.failed = reject }),
      makeSmaller: () => new Promise((resolve, reject) => { pick.made = resolve; pick.unreadable = reject }),
      current,
      onChange: (avatar) => pick.shown.push(avatar)
    })
    return pick
  }
  const settle = () => new Promise((resolve) => setImmediate(resolve))

  it('counts from the picker on, shows at once, then is the copy to send', async () => {
    const pictures = createPicturePick()
    assert.equal(pictures.coming(), false)
    const pick = picking(pictures)
    assert.equal(pictures.coming(), true)
    pick.chosen('file:///a.jpg')
    await settle()
    assert.deepEqual(pick.shown, ['file:///a.jpg'])
    assert.equal(pictures.coming(), true)
    pick.made('data:a')
    await pick.done
    assert.deepEqual(pick.shown, ['file:///a.jpg', 'data:a'])
    assert.equal(pictures.coming(), false)
  })

  it('never comes in late once it is discarded, not even as an error', async () => {
    const pictures = createPicturePick()
    const early = picking(pictures)
    pictures.drop()
    assert.equal(pictures.coming(), false)
    early.chosen('file:///a.jpg')
    await settle()
    early.made('data:a')
    await early.done
    assert.deepEqual(early.shown, [])

    const late = picking(pictures)
    late.chosen('file:///b.jpg')
    await settle()
    pictures.drop()
    late.unreadable(new Error('Unreadable'))
    await late.done
    assert.deepEqual(late.shown, ['file:///b.jpg'])
  })

  it('gives way to the next one', async () => {
    const pictures = createPicturePick()
    const first = picking(pictures)
    const second = picking(pictures)
    first.chosen('file:///a.jpg')
    await settle()
    first.made('data:a')
    await first.done
    assert.deepEqual(first.shown, [])
    assert.equal(pictures.coming(), true)
    second.chosen('file:///b.jpg')
    await settle()
    second.made('data:b')
    await second.done
    assert.deepEqual(second.shown, ['file:///b.jpg', 'data:b'])
  })

  it('goes back to the picture before when it cannot be read, and says why', async () => {
    const pictures = createPicturePick()
    const pick = picking(pictures, 'data:old')
    pick.chosen('file:///a.jpg')
    await settle()
    pick.unreadable(new Error('Unreadable'))
    await assert.rejects(pick.done, /Unreadable/)
    assert.deepEqual(pick.shown, ['file:///a.jpg', 'data:old'])
    assert.equal(pictures.coming(), false)
  })

  it('changes nothing when nobody picked one', async () => {
    const pictures = createPicturePick()
    const pick = picking(pictures, 'data:old')
    pick.chosen(undefined)
    await pick.done
    assert.deepEqual(pick.shown, [])
    assert.equal(pictures.coming(), false)
  })
})
