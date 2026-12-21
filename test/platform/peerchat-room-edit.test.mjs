import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

import { ROOM_CHECKS, roomChecksOf } from '../../app/peerchat/room-checks.mjs'

const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')

// The backend took a change from the person who made a room, signed it and
// sent it to everyone in the room, but the phone had no way to make one.
test('Room info offers Edit room only to the person who made a group', () => {
  const canEdit = screen.slice(screen.indexOf('function canEditRoom ('), screen.indexOf('function nextSpamRateLimit ('))
  assert.match(canEdit, /return Boolean\(room\?\.isCreator && !room\.isDM && !room\.removedByCreator\)/)
  const info = screen.slice(screen.indexOf('visible={showRoomInfo}'), screen.indexOf('visible={roomDraft !== null}'))
  assert.match(info, /\{canEditRoom\(activeRoom\) && \(\s+<Pressable[\s\S]{0,400}onPress=\{openEditRoom\}/)
  assert.match(info, />\{t\('Edit room'\)\}<\/Text>/)
})

test('Edit room opens with the room as it is, closing Room info first', () => {
  const open = screen.slice(screen.indexOf('function openEditRoom ('), screen.indexOf('function changeRoomDraft ('))
  for (const field of ['name: room.name', 'bio: room.bio', 'link: room.link', 'avatar: room.avatar', 'checks: roomChecksOf(room.moderation)', 'spamRateLimit: room.moderation']) {
    assert.ok(open.includes(field), field)
  }
  // iOS cannot show one sheet while another is still closing.
  assert.match(open, /replaceModal\(\(\) => setShowRoomInfo\(false\), \(\) => setRoomDraft\(draft\)\)/)
})

test('the edit sheet has the create sheet\'s picture, fields and moderation, and says who sees the change', () => {
  const sheet = screen.slice(screen.indexOf('visible={roomDraft !== null}'), screen.indexOf('{activeRoom.removedByCreator && ('))
  // The same picker and screening as the create sheet's picture.
  assert.match(sheet, /onPress=\{\(\) => chooseAvatar\(roomDraft\.avatar, \(avatar\) => changeRoomDraft\(\{ avatar \}\)\)\}/)
  assert.match(sheet, /placeholder=\{t\('Room name'\)\}/)
  assert.match(sheet, /placeholder=\{t\('Description \(optional\)'\)\}/)
  assert.match(sheet, /placeholder=\{t\('https:\/\/ link \(optional\)'\)\}/)
  // Every check the create sheet has, and P2P Republic leaves out the ones it
  // keeps on.
  assert.match(sheet, /\{renderRoomChecks\(roomDraft\.checks, \(checks\) => changeRoomDraft\(\{ checks \}\), roomDraft\.roomKey === PRE_JOINED_PEERCHAT_ROOM_KEY\)\}/)
  assert.match(sheet, /changeRoomDraft\(\{ spamRateLimit: nextSpamRateLimit\(roomDraft\.spamRateLimit\) \}\)/)
  assert.match(sheet, /Everyone in the room sees the change\./)
  assert.match(sheet, /disabled=\{!roomDraft\.name\.trim\(\) \|\| isBusy\}\s+onPress=\{saveRoomDraft\}/)
  assert.match(screen, /function nextSpamRateLimit \(limit: number\) \{\s+return limit === 5 \? 10 : limit === 10 \? 15 : 5\s+\}/)
})

test('saving sends the whole room, and the header, Room info and list show it at once', () => {
  const save = screen.slice(screen.indexOf('function saveRoomDraft ('), screen.indexOf('function openHeaderDetails ('))
  assert.match(save, /callRpc\(RPC_PEERCHAT_ROOM_UPDATE, \{\s+roomKey: draft\.roomKey,\s+name: draft\.name,\s+bio: draft\.bio,\s+link: draft\.link,\s+avatar: draft\.avatar,\s+moderation: \{/)
  assert.match(save, /if \(activeRoomRef\.current\?\.roomKey === saved\.roomKey\) setActiveRoom\(saved\)/)
  assert.match(save, /if \(response\.rooms\) setRooms\(response\.rooms\)/)
  // A change from the creator's other device comes in with every refresh.
  assert.match(screen, /if \(response\.room\) setActiveRoom\(response\.room\)\s+if \(response\.rooms\) setRooms\(response\.rooms\)/)
})

// "Adult domains, NSFW, and violent/graphic: Always blocked" is now three
// switches of their own, next to the two text filters.
test('a group\'s creator picks each of its checks, all on to start, and Room info says which are on', () => {
  assert.deepEqual(ROOM_CHECKS.map((check) => check.key), ['abuseFilter', 'nsfwFilter', 'adultDomainFilter', 'explicitMediaFilter', 'graphicMediaFilter'])
  assert.deepEqual(ROOM_CHECKS.map((check) => check.label), ['Abuse filter', 'Profanity & slurs', 'Adult links', 'Explicit pictures', 'Violent or graphic pictures'])
  assert.deepEqual(ROOM_CHECKS.filter((check) => check.keptOnInRepublic).map((check) => check.key), ['adultDomainFilter', 'explicitMediaFilter', 'graphicMediaFilter'])
  for (const check of ROOM_CHECKS) {
    assert.equal(check.on, `${check.label}: On`)
    assert.equal(check.off, `${check.label}: Off`)
  }
  const all = { abuseFilter: true, nsfwFilter: true, adultDomainFilter: true, explicitMediaFilter: true, graphicMediaFilter: true }
  assert.deepEqual(roomChecksOf(null), all)
  // A room from before the link and picture checks has them on.
  assert.deepEqual(roomChecksOf({ abuseFilter: false, nsfwFilter: true, spamRateLimit: 5 }), { ...all, abuseFilter: false })
  assert.deepEqual(roomChecksOf({ explicitMediaFilter: false, spamRateLimit: 10 }), { ...all, explicitMediaFilter: false })

  const create = screen.slice(screen.indexOf('function createRoom ('), screen.indexOf('function createRoom (') + 1400)
  assert.match(create, /moderation: \{\s+\.\.\.roomChecks,\s+spamRateLimit: roomSpamRateLimit\s+\}/)
  assert.match(create, /setRoomChecks\(roomChecksOf\(null\)\)/)
  assert.match(screen, /\{renderRoomChecks\(roomChecks, setRoomChecks\)\}/)
  const save = screen.slice(screen.indexOf('function saveRoomDraft ('), screen.indexOf('function openHeaderDetails ('))
  assert.match(save, /moderation: \{\s+\.\.\.draft\.checks,\s+spamRateLimit: draft\.spamRateLimit\s+\}/)

  const render = screen.slice(screen.indexOf('function renderRoomChecks ('), screen.indexOf('function changeRoomDraft ('))
  assert.match(render, /ROOM_CHECKS\.filter\(\(check\) => !\(republic && check\.keptOnInRepublic\)\)/)
  assert.match(render, /accessibilityRole='switch'\s+accessibilityState=\{\{ checked: checks\[check\.key\] \}\}/)
  assert.match(render, /onPress=\{\(\) => onChange\(\{ \.\.\.checks, \[check\.key\]: !checks\[check\.key\] \}\)\}/)
  assert.match(render, /\{tKey\(check\.label\)\}/)
  assert.match(render, /Pictures that look explicit, violent or graphic still arrive hidden, with Show anyway\./)

  const info = screen.slice(screen.indexOf('visible={showRoomInfo}'), screen.indexOf('visible={roomDraft !== null}'))
  assert.match(info, /ROOM_CHECKS\.map\(\(check\) => \(\s+<Text key=\{check\.key\}[^>]*>\s+\{tKey\(activeRoom\.moderation\[check\.key\] === false \? check\.off : check\.on\)\}/)
  assert.doesNotMatch(screen, /Always blocked/)
})

test('the create sheet says the room can be changed later', () => {
  assert.match(screen, /You can change these later, and everyone in the room sees the change\./)
  assert.match(screen, /You can change these later too\./)
  assert.doesNotMatch(screen, /cannot be edited after creation|fixed once the group is created/)
})

// A group, room or profile picture could only come from Files, so a photo had
// to be saved there first. It is picked like an attachment now.
test('a chat picture comes from the photo library, the camera or a file, and only pictures are offered', async () => {
  const choose = screen.slice(screen.indexOf('function chooseAvatar ('), screen.indexOf('\n  }\n', screen.indexOf('function chooseAvatar (')))
  assert.match(choose, /const select = \(source: UploadSource\) => void runAction\(\(\) => pictures\.run\(\{[\s\S]{0,250}pickUploads\(\{ source, type: 'image\/\*' \}\)/)
  assert.match(choose, /\{ text: t\('Photo library'\), onPress: \(\) => select\('library'\) \}/)
  assert.match(choose, /\{ text: t\('Take a photo'\), onPress: \(\) => select\('camera'\) \}/)
  assert.match(choose, /\{ text: t\('Choose file'\), onPress: \(\) => select\('files'\) \}/)
  // Android drops a fourth button, so Cancel is left to Back there.
  assert.match(choose, /\.\.\.\(Platform\.OS === 'android' \? \[\] : \[\{ text: t\('Cancel'\), style: 'cancel' as const \}\]\)/)
  assert.match(choose, /\{ text: t\('Choose image'\), onPress: chooseSource \}/)
  for (const call of ['chooseAvatar(roomDraft.avatar, (avatar) => changeRoomDraft({ avatar }))', 'chooseAvatar(profileAvatar, setProfileAvatar)', 'chooseAvatar(roomAvatar, setRoomAvatar)']) {
    assert.ok(screen.includes(call), call)
  }

  // One still on its way counts as a change, and Save waits for it.
  assert.equal(screen.split('if (!pictures.coming() && ').length, 3)
  assert.match(screen, /if \(!saveNext \|\| isBusy\) return\s+setSaveNext\(null\)/)

  const gate = await readFile(new URL('../../app/media/upload-gate.ts', import.meta.url), 'utf8')
  assert.match(gate, /pickFromPhotos\(source, multiple, \[type\]\.flat\(\)\.every\(\(value\) => typeof value === 'string' && value\.startsWith\('image\/'\)\)\)/)
  assert.match(gate, /mediaTypes: imagesOnly \? \['images'\] : \['images', 'videos'\]/)
})
