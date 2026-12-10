import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import vm from 'node:vm'

import {
  PEERTUNES_SCAN_BRIDGE_SCRIPT,
  PEERTUNES_VOLUME_BRIDGE_SCRIPT,
  createPeerTunesVolumeAnswerScript,
  createPeerTunesVolumeMovedScript,
  parsePeerTunesVolumeFollow,
  parsePeerTunesVolumeRequest,
  shouldFollowPeerTunesVolume
} from '../../app/peertunes/peertunes-screen.mjs'

// iOS plays a song in a WebView at full volume whatever the page sets, so
// turning PeerTunes' wheel on Now Playing did nothing while a song played. On
// iOS the page asks native to move the phone's own volume instead.

// The bridge as the page runs it, with a native side the test answers for.
function page () {
  const sent = []
  const timers = []
  const events = []
  const window = {
    ReactNativeWebView: { postMessage: (message) => sent.push(JSON.parse(message)) },
    dispatchEvent: (event) => events.push({ type: event.type, detail: event.detail })
  }
  vm.runInNewContext(PEERTUNES_VOLUME_BRIDGE_SCRIPT, {
    window,
    JSON,
    Number,
    Math,
    Promise,
    CustomEvent,
    isFinite,
    setTimeout: (fn, ms) => timers.push({ fn, ms })
  })
  const answer = (requestId, volume) => vm.runInNewContext(createPeerTunesVolumeAnswerScript(requestId, volume), { window })
  const moved = (volume) => {
    const script = createPeerTunesVolumeMovedScript(volume)
    if (script) vm.runInNewContext(script, { window })
  }
  return { window, sent, timers, events, answer, moved }
}

test('a turn of the wheel asks native to move the volume, and gets where it is now', async () => {
  const { window, sent, answer } = page()
  const turned = window.peerskyVolume.change(-0.05)
  assert.deepEqual(sent, [{ type: 'peertunes-volume', requestId: 'volume-1', step: -0.05 }])
  answer('volume-1', 0.45)
  assert.deepEqual({ ...(await turned) }, { volume: 0.45 })
})

test('no volume to set reads as none, and an answer that never comes too', async () => {
  const { window, timers, answer } = page()
  const simulator = window.peerskyVolume.change(0.05)
  answer('volume-1', null)
  assert.equal(await simulator, null)

  const lost = window.peerskyVolume.change(0.05)
  assert.equal(timers.at(-1).ms, 2000)
  timers.at(-1).fn()
  assert.equal(await lost, null)
  // A late answer for it changes nothing.
  answer('volume-2', 0.9)
})

test('the answer is held between 0 and 1, and only a number counts', () => {
  assert.match(createPeerTunesVolumeAnswerScript('volume-3', 1.7), /\{"volume":1\}/)
  assert.match(createPeerTunesVolumeAnswerScript('volume-3', -2), /\{"volume":0\}/)
  for (const volume of [null, undefined, NaN, '0.5']) {
    assert.match(createPeerTunesVolumeAnswerScript('volume-3', volume), /\("volume-3", null\)/)
  }
})

test('only a well formed volume request is read as one', () => {
  assert.deepEqual(parsePeerTunesVolumeRequest('{"type":"peertunes-volume","requestId":"volume-7","step":0.05}'), { requestId: 'volume-7', step: 0.05 })
  assert.deepEqual(parsePeerTunesVolumeRequest('{"type":"peertunes-volume","requestId":"volume-7","step":9}'), { requestId: 'volume-7', step: 1 })
  for (const raw of [
    '{"type":"peertunes-volume","requestId":"volume-7","step":"loud"}',
    '{"type":"peertunes-volume","requestId":"scan-7","step":0.05}',
    '{"type":"peertunes-volume","requestId":"volume-7\\");alert(1);(\\"","step":0.05}',
    '{"type":"peertunes-haptic","weight":"light"}',
    'not json',
    ''
  ]) {
    assert.equal(parsePeerTunesVolumeRequest(raw), null, raw)
  }
})

test('Now Playing asks to follow the phone volume, and hears where it moved', () => {
  const { window, sent, events, moved } = page()
  window.peerskyVolume.follow(true)
  window.peerskyVolume.follow('yes')
  window.peerskyVolume.follow(false)
  assert.deepEqual(sent, [
    { type: 'peertunes-volume-follow', on: true },
    { type: 'peertunes-volume-follow', on: false },
    { type: 'peertunes-volume-follow', on: false }
  ])
  moved(0.3125)
  moved(7)
  moved(NaN)
  moved('0.5')
  window.__peerskyVolumeMoved('0.5')
  window.__peerskyVolumeMoved(-1)
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [
    { type: 'peersky-volume', detail: { volume: 0.3125 } },
    { type: 'peersky-volume', detail: { volume: 1 } },
    { type: 'peersky-volume', detail: { volume: 0 } }
  ])
})

test('only a true or false follow request counts, and a move must be a number', () => {
  assert.equal(parsePeerTunesVolumeFollow('{"type":"peertunes-volume-follow","on":true}'), true)
  assert.equal(parsePeerTunesVolumeFollow('{"type":"peertunes-volume-follow","on":false}'), false)
  for (const raw of [
    '{"type":"peertunes-volume-follow","on":"true"}',
    '{"type":"peertunes-volume-follow"}',
    '{"type":"peertunes-volume","on":true}',
    'not json',
    ''
  ]) {
    assert.equal(parsePeerTunesVolumeFollow(raw), null, raw)
  }
  assert.equal(createPeerTunesVolumeMovedScript(0.5), 'window.__peerskyVolumeMoved && window.__peerskyVolumeMoved(0.5); true;')
  for (const volume of [null, undefined, NaN, Infinity, '0.5', {}]) {
    assert.equal(createPeerTunesVolumeMovedScript(volume), null)
  }
})

test('native follows the volume only with Now Playing open, PeerTunes on screen and the app in front', () => {
  assert.equal(shouldFollowPeerTunesVolume({ pageFollows: true, visible: true, active: true }), true)
  for (const state of [
    { pageFollows: false, visible: true, active: true },
    { pageFollows: true, visible: false, active: true },
    { pageFollows: true, visible: true, active: false },
    { pageFollows: 'yes', visible: true, active: true },
    {}
  ]) {
    assert.equal(shouldFollowPeerTunesVolume(state), false, JSON.stringify(state))
  }
})

test('the screen follows on the page\'s word, the tab and the app state, and passes moves to the page', async () => {
  const screen = await readFile(new URL('../../app/peertunes/PeerTunesScreen.tsx', import.meta.url), 'utf8')
  assert.match(screen, /const follow = parsePeerTunesVolumeFollow\(event\.nativeEvent\.data\)\n\s+if \(follow !== null\) \{\n\s+pageFollowsVolumeRef\.current = follow\n\s+syncVolumeFollow\(\)/)
  assert.match(screen, /audioRoute\?\.followVolume\?\.\(follow\)/)
  assert.match(screen, /useEffect\(\(\) => \{ syncVolumeFollow\(\) \}, \[visible, syncVolumeFollow\]\)/)
  assert.match(screen, /AppState\.addEventListener\('change', syncVolumeFollow\)/)
  assert.match(screen, /mediaCommandEvents\.addListener\('PeerSkyVolumeChanged'/)
  assert.match(screen, /createPeerTunesVolumeMovedScript\(volume\)/)
  // A page that loads again has no Now Playing open, and an unmount stops it.
  assert.match(screen, /onLoadStart=\{\(\) => \{\n\s+pageLoadedRef\.current = false\n[^}]*pageFollowsVolumeRef\.current = false\n\s+syncVolumeFollow\(\)/)
  const index = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
  assert.match(index, /<PeerTunesScreen\n[^>]*visible=\{activeTab === 'peertunes' && browserSource\.kind === 'app'\}/)
})

test('the volume bridge goes in on iOS only, where the song volume is fixed', async () => {
  const screen = await readFile(new URL('../../app/peertunes/PeerTunesScreen.tsx', import.meta.url), 'utf8')
  assert.match(screen, /Platform\.OS === 'ios' \? PEERTUNES_VOLUME_BRIDGE_SCRIPT : ''/)
  assert.doesNotMatch(PEERTUNES_SCAN_BRIDGE_SCRIPT, /peerskyVolume/)
  assert.match(screen, /const volume = parsePeerTunesVolumeRequest\(event\.nativeEvent\.data\)/)
  assert.match(screen, /volume = \(await audioRoute\?\.changeVolume\?\.\(step\)\) \?\? null/)
  assert.match(screen, /injectJavaScript\(createPeerTunesVolumeAnswerScript\(requestId, volume\)\)/)
})

const NATIVE = new URL('../../plugins/templates/PeerSkyAudioRoute.m.template', import.meta.url)

test('native moves the volume through a hidden volume view, and gives none without a slider', async () => {
  const native = await readFile(NATIVE, 'utf8')
  assert.match(native, /#import <MediaPlayer\/MediaPlayer\.h>/)
  assert.match(native, /RCT_EXPORT_METHOD\(changeVolume:\(double\)step/)
  assert.match(native, /RCT_EXPORT_METHOD\(followVolume:\(BOOL\)on\)/)
  assert.match(native, /if \(!slider\) \{\n\s+os_log\([^;]+;\n\s+resolve\(\[NSNull null\]\);/)
  // Where the volume is comes from the slider. outputVolume keeps an old value
  // since iOS 18 in an app whose own session is not playing, and a turn that
  // started from it jumped the volume; it is only logged now.
  assert.match(native, /float reading = slider\.value;\n\s+int from = PeerSkyVolumeFromSlider;\n\s+float start = PeerSkyVolumeNow\(reading, _volumeMarks, _volumeMarkCount, now, &from\);/)
  assert.match(native, /float to = PeerSkyVolumeStep\(start, step\);/)
  assert.match(native, /_volumeMarkCount = PeerSkyVolumeMarkTurn\(_volumeMarks, _volumeMarkCount, from, start, to, now\);/)
  assert.doesNotMatch(native, /(start|from|to) = [^;]*outputVolume/)
  assert.doesNotMatch(native, /setActive|setCategory/)
  assert.match(native, /\[slider setValue:to animated:NO\];\n\s+\[slider sendActionsForControlEvents:UIControlEventValueChanged\];/)
  // Hidden, so the side buttons keep the phone's own volume pill.
  assert.match(native, /_volumeView\.hidden = YES;/)
  assert.match(native, /initWithFrame:CGRectMake\(-2000, -2000, 160, 40\)/)
  // A slider that is not there yet is looked for again before null.
  assert.match(native, /if \(tries > 1\) \{/)
  assert.match(native, /static const NSUInteger PeerSkyVolumeSliderTries = 10;/)
  // A simulator, which has none, answers at once after the first look.
  assert.match(native, /tries:self->_sliderMissing \? 1 : PeerSkyVolumeSliderTries\]/)
  // Following: only while the app is in front, and told only of real moves.
  assert.match(native, /applicationState != UIApplicationStateActive\) return;/)
  assert.match(native, /if \(_listening\) \[self sendEventWithName:PeerSkyVolumeChangedName body:@\(volume\)\];/)
  assert.match(native, /return @\[PeerSkyMediaCommandName, PeerSkyVolumeChangedName\];/)
  // The view leaves the window once the wheel stops and nothing follows.
  assert.match(native, /if \(turn == self->_volumeTurns && !self->_following\) \[self->_volumeView removeFromSuperview\];/)
})

// The C between the markers, with a main that prints what each case gives.
async function runVolumeMath (cases) {
  const native = await readFile(NATIVE, 'utf8')
  const math = native.slice(native.indexOf('// volume math begins'), native.indexOf('// volume math ends'))
  assert.ok(math.includes('PeerSkyVolumeNow'), 'the markers hold the volume math')
  const directory = await mkdtemp(path.join(tmpdir(), 'peersky-volume-'))
  try {
    const source = path.join(directory, 'volume.c')
    const binary = path.join(directory, 'volume')
    await writeFile(source, `#include <math.h>\n#include <stdio.h>\n${math}\nint main (void) {\n${cases}\n  return 0;\n}\n`)
    execFileSync('cc', ['-std=c99', '-Wall', '-Werror', '-Wno-unused-function', '-o', binary, source, '-lm'])
    return execFileSync(binary, { encoding: 'utf8' }).trim().split('\n')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

function hasCompiler () {
  try {
    execFileSync('cc', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

test('a turn starts from the volume as it is, never from a reading the wheel already moved past', { skip: !hasCompiler() && 'no C compiler' }, async () => {
  // C leaves open the order a call's arguments are worked out in: GCC on Linux
  // read from before PeerSkyVolumeNow set it, clang after. NOW keeps the volume
  // first, then prints it with from.
  const lines = await runVolumeMath(`
  int from = -1;
  float got;
#define NOW(...) (got = PeerSkyVolumeNow(__VA_ARGS__), printf("%.4f %d\\n", got, from))
  PeerSkyVolumeMark marks[3] = { { 0.55f, 10.0 }, { 0.50f, 10.2 }, { 0.45f, 10.4 } };
  /* No turn yet: the slider's reading. */
  NOW(0.6875f, marks, 0, 10.0, &from);
  /* Just after quick turns the slider can still show any of them: the last counts. */
  NOW(0.55f, marks, 3, 10.5, &from);
  NOW(0.45f, marks, 3, 10.5, &from);
  /* A reading the wheel never set, the side buttons say, wins and says so. */
  NOW(0.8125f, marks, 3, 10.5, &from);
  /* A second after the last turn the reading is the truth, set or not. */
  NOW(1.0f, marks, 3, 11.4, &from);
  /* A value the wheel set more than a second ago is not one of ours any more. */
  PeerSkyVolumeMark late[2] = { { 0.30f, 5.0 }, { 0.25f, 10.4 } };
  NOW(0.30f, late, 2, 10.5, &from);
  /* Steps stay between 0 and 1, down to 0 and back up. */
  printf("%.4f\\n", PeerSkyVolumeStep(0.03f, -0.05));
  printf("%.4f\\n", PeerSkyVolumeStep(0.0f, 0.05));
  printf("%.4f\\n", PeerSkyVolumeStep(0.98f, 0.05));
  printf("%.4f\\n", PeerSkyVolumeStep(0.5f, -1.0));
  printf("%.4f\\n", PeerSkyVolumeStep(NAN, 0.05));
  /* A series from the slider marks where it started; a move from outside clears the rest. */
  PeerSkyVolumeMark kept[PEERSKY_VOLUME_MARKS];
  int count = PeerSkyVolumeMarkTurn(kept, 0, PeerSkyVolumeFromSlider, 0.6f, 0.55f, 1.0);
  count = PeerSkyVolumeMarkTurn(kept, count, PeerSkyVolumeFromTurn, 0.55f, 0.5f, 1.1);
  printf("%d %.2f %.2f %.2f\\n", count, kept[0].value, kept[1].value, kept[2].value);
  count = PeerSkyVolumeMarkTurn(kept, count, PeerSkyVolumeFromOutside, 0.8125f, 0.7625f, 1.2);
  printf("%d %.4f %.4f\\n", count, kept[0].value, kept[1].value);
  for (int i = 0; i < 20; i++) count = PeerSkyVolumeMarkTurn(kept, count, PeerSkyVolumeFromTurn, 0, i / 100.0f, 2.0 + i);
  printf("%d %.2f %.2f\\n", count, kept[0].value, kept[count - 1].value);
  `)
  assert.deepEqual(lines, [
    '0.6875 1',
    '0.4500 0',
    '0.4500 0',
    '0.8125 2',
    '1.0000 1',
    '0.3000 2',
    '0.0000',
    '0.0500',
    '1.0000',
    '0.0000',
    '0.0000',
    '3 0.60 0.55 0.50',
    '2 0.8125 0.7625',
    '8 0.12 0.19'
  ])
})

// The native module's turn, as moveVolume runs it, against a slider that can
// lag a turn behind and a phone that takes every value it is given.
const TURNS = `
  PeerSkyVolumeMark marks[PEERSKY_VOLUME_MARKS];
  int count = 0;
  float phone = START;
  float slider = START;
  double now = 0;
  for (int turn = 0; turn < 40; turn++) {
    double step = turn < 20 ? -0.05 : 0.05;
    int from = 0;
    float start = PeerSkyVolumeNow(slider, marks, count, now, &from);
    float to = PeerSkyVolumeStep(start, step);
    count = PeerSkyVolumeMarkTurn(marks, count, from, start, to, now);
    /* The slider shows the turn before this one for a moment. */
    slider = phone;
    phone = to;
    if (turn == 19 || turn == 39) printf("%.2f\\n", phone);
    /* A pause after every fifth turn, longer than a set counts for. */
    if (turn % 5 == 4) {
      now += 1.5;
      slider = phone;
    } else {
      now += 0.1;
    }
  }
`

test('twenty turns down reach 0 and twenty up reach 1, pauses and a lagging slider included', { skip: !hasCompiler() && 'no C compiler' }, async () => {
  // The bug: after each pause a turn started again from a stale 1.0 and landed
  // at 0.95, so the volume never went below 90%.
  for (const start of ['1.0f', '0.6f']) {
    assert.deepEqual(await runVolumeMath(`#define START ${start}\n${TURNS}`), ['0.00', '1.00'], start)
  }
})

test('PeerTunes on the phone turns the volume through the player', async () => {
  const player = await readFile(new URL('../../assets/peertunes/js/player.js', import.meta.url), 'utf8')
  const ui = await readFile(new URL('../../assets/peertunes/js/ui.js', import.meta.url), 'utf8')
  assert.match(player, /stepVolume\(delta\) \{/)
  assert.match(player, /window\.peerskyVolume/)
  assert.match(ui, /ui\.player\.stepVolume\(dir \* 0\.05\);/)
  const runtime = await readFile(new URL('../../backend/peertunes/peertunes-runtime.mjs', import.meta.url), 'utf8')
  assert.ok(runtime.includes('stepVolume'), 'the runtime the app serves has it too')
})
