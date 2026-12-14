import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'

import {
  DOUBLE_TAP_ZOOM,
  MAX_PICTURE_ZOOM,
  fingerDistance,
  fingersMiddle,
  heldPan,
  pinchZoom,
  zoomAbout
} from '../../app/ai/picture-zoom.mjs'

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')

// A picture AI Chat made did nothing when tapped on the phone, and a picture
// sent with a question opened fit to the screen with no way to look closer.
describe('a picture opened bigger in AI Chat', () => {
  test('pinches between its own size and four times it', () => {
    const touches = [{ pageX: 100, pageY: 100 }, { pageX: 160, pageY: 180 }]
    assert.equal(fingerDistance(touches), 100)
    assert.deepEqual(fingersMiddle(touches), { x: 130, y: 140 })
    assert.equal(fingerDistance([touches[0]]), 0)
    assert.equal(pinchZoom(1, 100, 200), 2)
    assert.equal(pinchZoom(2, 100, 50), 1)
    assert.equal(pinchZoom(1, 100, 1000), MAX_PICTURE_ZOOM)
    assert.equal(pinchZoom(1, 100, 10), 1)
    // Fingers with no distance between them leave it as it is.
    assert.equal(pinchZoom(1.5, 0, 100), 1.5)
    assert.equal(pinchZoom(1.5, 100, 0), 1.5)
    assert.ok(DOUBLE_TAP_ZOOM > 1 && DOUBLE_TAP_ZOOM <= MAX_PICTURE_ZOOM)
  })

  test('keeps the point under the fingers where it is as it zooms', () => {
    // Zoomed in twice about a point 100 to the right of the middle: that
    // point stays put, so the picture moves 100 to the left.
    assert.deepEqual(zoomAbout({ x: 100, y: 0 }, { x: 0, y: 0 }, 1, 2), { x: -100, y: 0 })
    // About the middle it does not move.
    assert.deepEqual(zoomAbout({ x: 0, y: 0 }, { x: 0, y: 0 }, 1, 3), { x: 0, y: 0 })
    // From a zoom and move it already had.
    assert.deepEqual(zoomAbout({ x: 50, y: 50 }, { x: -50, y: 0 }, 2, 4), { x: -150, y: -50 })
  })

  test('never moves off its room, and one that fits stays in the middle', () => {
    const box = { width: 300, height: 200 }
    const room = { width: 300, height: 500 }
    // Not zoomed: nothing to move.
    assert.deepEqual(heldPan({ x: 80, y: 80 }, box, room, 1), { x: 0, y: 0 })
    // Twice as big: 150 each way across, and still none up or down, where
    // 400 is shorter than the room's 500.
    assert.deepEqual(heldPan({ x: 400, y: 80 }, box, room, 2), { x: 150, y: 0 })
    assert.deepEqual(heldPan({ x: -400, y: -80 }, box, room, 2), { x: -150, y: 0 })
    // Four times: 800 tall, 150 each way up and down.
    assert.deepEqual(heldPan({ x: 10, y: -300 }, box, room, 4), { x: 10, y: -150 })
    // Nothing that is not a number moves it.
    assert.deepEqual(heldPan({ x: NaN, y: undefined }, box, room, 4), { x: 0, y: 0 })
  })

  test('is a pinch, a move while zoomed, a double tap, and a swipe down to shut it', async () => {
    const files = await read('app/ai/AIFiles.tsx')
    const view = files.slice(files.indexOf('function PictureView'), files.indexOf('function TextView'))
    // Two fingers take the gesture from the picture and the backdrop.
    assert.match(view, /onStartShouldSetPanResponderCapture: \(e\) => e\.nativeEvent\.touches\.length >= 2/)
    assert.match(view, /g\.numberActiveTouches >= 2 \|\| \(shown\.current\.zoom > 1/)
    assert.match(view, /const next = pinchZoom\(at\.zoom, at\.distance, fingerDistance\(touches\)\)/)
    assert.match(view, /showZoom\(\{ zoom: at\.zoom, x: at\.x \+ g\.dx - at\.dx, y: at\.y \+ g\.dy - at\.dy \}\)/)
    // Every move is held to the room, and drawn by the native driver.
    assert.match(view, /const held = \{ zoom: next\.zoom, \.\.\.heldPan\(next, place\.current\.box, place\.current\.room, next\.zoom\) \}/)
    assert.match(view, /transform: \[\{ translateX: panX \}, \{ translateY: panY \}, \{ scale: zoom \}\]/)
    assert.match(view, /onResponderRelease=\{tapped\}/)
    // Zoomed, the picture stays under the header with Close.
    assert.match(files, /viewerBody: \{ flex: 1, overflow: 'hidden' \}/)
  })

  test('a picture AI Chat made opens there, named for what was asked, with Save as on the desktop', async () => {
    const chat = await read('app/ai/AIChatScreen.tsx')
    const files = await read('app/ai/AIFiles.tsx')
    const bubble = chat.slice(chat.indexOf('function AnswerBubble'), chat.indexOf('function describeEmptyState'))
    assert.match(bubble, /accessibilityLabel=\{t\('Open \{name\}', \{ name: picture\.prompt \|\| t\('Picture'\) \}\)\}\n\s+accessibilityRole='button'\n\s+onPress=\{\(\) => onOpenPicture\(\{ file: madePictureFile\(picture\), from: pictureRef, save: async \(\) => \(await savePicture\(picture\)\)\?\.message \|\| '' \}\)\}/)
    assert.match(chat, /onOpenPicture=\{setOpenedFile\}/)
    const made = chat.slice(chat.indexOf('function madePictureFile'), chat.indexOf('// How far a picture is'))
    assert.match(made, /name: picture\.prompt \|\| t\('Picture'\)/)
    assert.match(made, /meta: \[picture\.model, picture\.ms > 0 \?/)
    assert.match(made, /read: \{ id: '', name: picture\.prompt, kind: 'image', dataUrl: picture\.uri, width: picture\.width, height: picture\.height \}/)
    // Save shows only for it: a picture sent with a question has none, as on
    // the desktop, and there is no other way out of the view with it.
    assert.match(files, /<PictureView file=\{file\} onClose=\{onClose\} onSave=\{opened\?\.save\} \/>/)
    assert.match(files, /\{onSave && \(\n\s+<Pressable\n\s+accessibilityLabel=\{Platform\.OS === 'ios' \? t\('Save to Photos'\) : t\('Save to gallery'\)\}/)
    assert.match(files, /\{file\.meta \?\? metaText\(file\)\}/)
    assert.doesNotMatch(files, /Sharing|shareAsync|Share\.share/)
  })
})
