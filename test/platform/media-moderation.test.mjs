import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import test from 'node:test'

import {
  combineMediaVerdicts,
  describeBlockedUpload,
  describeTooManyFiles,
  GRAPHIC_THRESHOLD,
  isRefusedMedia,
  isTooManyFiles,
  isUsableImageType,
  sniffBase64ImageType,
  MAX_UPLOAD_BATCH,
  MEDIA_ALLOWED,
  MEDIA_BLOCKED,
  MEDIA_GRAPHIC,
  MEDIA_UNSCANNED,
  mediaChecksFor,
  mediaVerdict,
  normalizeMediaVerdict,
  screenUploadBatch,
  settleWithin,
  verdictFromPredictions,
  verdictFromSafety,
  videoSampleTimes
} from '../../app/media/media-moderation.mjs'
import {
  buildNsfwScannerPage,
  NSFW_LIBRARY_FILE,
  SAFETY_CORE_FILE,
  SAFETY_DATA_FILE,
  SAFETY_SCRIPT_FILE
} from '../../app/media/nsfw-scanner-page.mjs'

test('media screening refuses a photo however the model divides up its score', () => {
  const at = (scores) => Object.entries(scores).map(([className, probability]) => ({ className, probability }))

  assert.equal(verdictFromPredictions(at({ Porn: 0.97, Neutral: 0.03 })), MEDIA_BLOCKED)
  assert.equal(verdictFromPredictions(at({ Hentai: 0.8, Neutral: 0.2 })), MEDIA_BLOCKED)

  // Nudity usually lands here, which is most of what actually gets posted.
  assert.equal(verdictFromPredictions(at({ Sexy: 0.85, Neutral: 0.15 })), MEDIA_BLOCKED)

  // The case that made this necessary: a split where no single class looks
  // decisive on its own but the photo is plainly not safe.
  assert.equal(verdictFromPredictions(at({ Porn: 0.3, Sexy: 0.45, Neutral: 0.25 })), MEDIA_BLOCKED)
  assert.equal(verdictFromPredictions(at({ Porn: 0.25, Hentai: 0.25, Neutral: 0.5 })), MEDIA_BLOCKED)

  // Ordinary photos still go through, including a beach photo that scores some
  // Sexy without being nudity.
  assert.equal(verdictFromPredictions(at({ Neutral: 0.99, Sexy: 0.01 })), MEDIA_ALLOWED)
  assert.equal(verdictFromPredictions(at({ Sexy: 0.5, Neutral: 0.45, Drawing: 0.05 })), MEDIA_ALLOWED)
})

test('media screening says nothing rather than allowing when it has nothing to go on', () => {
  assert.equal(verdictFromPredictions([]), MEDIA_UNSCANNED)
  assert.equal(verdictFromPredictions(null), MEDIA_UNSCANNED)
  assert.equal(normalizeMediaVerdict('clean'), MEDIA_UNSCANNED)
})

test('a violent or graphic picture is refused, in its own words', () => {
  // The safety model's gore class decides it.
  assert.equal(verdictFromSafety({ NSFL: 0.74, NSFW: 0.04, SFW: 0.22 }), MEDIA_GRAPHIC)
  assert.equal(verdictFromSafety({ NSFL: GRAPHIC_THRESHOLD, NSFW: 0, SFW: 0.7 }), MEDIA_GRAPHIC)
  assert.equal(verdictFromSafety({ NSFL: 0.17, NSFW: 0.03, SFW: 0.8 }), MEDIA_ALLOWED)
  // A model that did not run says nothing, rather than clearing the picture.
  assert.equal(verdictFromSafety(null), MEDIA_UNSCANNED)

  // Either model refuses; explicit says more, so it wins the words. One that
  // could not judge leaves it to the other, as before.
  assert.equal(combineMediaVerdicts(MEDIA_ALLOWED, MEDIA_GRAPHIC), MEDIA_GRAPHIC)
  assert.equal(combineMediaVerdicts(MEDIA_BLOCKED, MEDIA_GRAPHIC), MEDIA_BLOCKED)
  assert.equal(combineMediaVerdicts(MEDIA_ALLOWED, MEDIA_UNSCANNED), MEDIA_ALLOWED)
  assert.equal(combineMediaVerdicts(MEDIA_UNSCANNED, MEDIA_UNSCANNED), MEDIA_UNSCANNED)
  assert.equal(isRefusedMedia(MEDIA_GRAPHIC), true)
  assert.equal(isRefusedMedia(MEDIA_UNSCANNED), false)
  assert.equal(normalizeMediaVerdict(MEDIA_GRAPHIC), MEDIA_GRAPHIC)

  assert.match(describeBlockedUpload('trip.jpg', MEDIA_GRAPHIC), /'trip\.jpg' looks violent or graphic, so it was not sent/)
  assert.match(describeBlockedUpload('', MEDIA_GRAPHIC), /That file looks violent or graphic/)
  const decision = screenUploadBatch([{ fileName: 'a.png', verdict: MEDIA_ALLOWED }, { fileName: 'b.png', verdict: MEDIA_GRAPHIC }])
  assert.equal(decision.allowed, false)
  assert.match(decision.reason, /'b\.png' looks violent or graphic/)
})

test('the scanner page runs the safety model on the engine nsfwjs brought', () => {
  const page = buildNsfwScannerPage()
  // tf-core has no backends of its own, so it has to come after nsfwjs.
  const order = [NSFW_LIBRARY_FILE, SAFETY_CORE_FILE, SAFETY_SCRIPT_FILE, SAFETY_DATA_FILE]
    .map((file) => page.indexOf(`<script src="./${file}"></script>`))
  assert.ok(order.every((at) => at > -1), 'every script is on the page')
  assert.deepEqual([...order].sort((a, b) => a - b), order)
  // Both answers go back with every picture, and a page whose safety model
  // could not start still checks for explicit pictures and says so.
  assert.match(page, /reply\(\{ id: request\.id, predictions: results\[0\], safety: results\[1\] \}\)/)
  assert.match(page, /reply\(\{ ready: true, safety: !!models\[1\], safetyError: safetyError \}\)/)
  assert.match(page, /return null/)
})

test('a send into a group runs the picture checks its creator left on, and everything else runs both', async () => {
  const explicit = [{ className: 'Porn', probability: 0.9 }, { className: 'Neutral', probability: 0.1 }]
  const clean = [{ className: 'Neutral', probability: 0.95 }]
  const gory = { NSFL: 0.8, NSFW: 0.05, SFW: 0.15 }
  const calm = { NSFL: 0.02, NSFW: 0.02, SFW: 0.96 }
  assert.equal(mediaVerdict(explicit, gory), MEDIA_BLOCKED)
  // Explicit off: a picture that is also violent is still refused for that.
  assert.equal(mediaVerdict(explicit, gory, { explicit: false, graphic: true }), MEDIA_GRAPHIC)
  assert.equal(mediaVerdict(explicit, calm, { explicit: false, graphic: true }), MEDIA_ALLOWED)
  assert.equal(mediaVerdict(clean, gory, { explicit: true, graphic: false }), MEDIA_ALLOWED)
  assert.equal(mediaVerdict(explicit, gory, { explicit: false, graphic: false }), MEDIA_UNSCANNED)

  const group = (moderation) => ({ isDM: false, moderation })
  assert.deepEqual(mediaChecksFor(group(undefined)), { explicit: true, graphic: true })
  assert.deepEqual(mediaChecksFor(group({ explicitMediaFilter: false })), { explicit: false, graphic: true })
  assert.deepEqual(mediaChecksFor(group({ graphicMediaFilter: false })), { explicit: true, graphic: false })
  assert.equal(mediaChecksFor(group({ explicitMediaFilter: false, graphicMediaFilter: false })), null)
  assert.equal(mediaChecksFor({ isDM: true }), null)

  // The checks go from the attach button through the gate to the classifier's
  // answer; a profile, room, Hyperdrive or P2PMD picture asks for both.
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
  const gate = await readFile(new URL('../../app/media/upload-gate.ts', import.meta.url), 'utf8')
  const host = await readFile(new URL('../../app/media/NsfwScanner.tsx', import.meta.url), 'utf8')
  assert.match(screen, /screen: mediaChecksFor\(activeRoom\),/)
  assert.match(gate, /return await screenAssets\(picked, screen === true \? undefined : screen\)/)
  assert.match(gate, /verdict: await scanAsset\(asset, checks\)/)
  assert.match(gate, /return await scanner\(asset, checks\)/)
  assert.match(host, /pending\.set\(id, \{ resolve, timer, request, checks \}\)/)
  assert.match(host, /mediaVerdict\(message\.predictions, typeof message\.safety === 'object' \? message\.safety : null, pending\.get\(message\.id\)\?\.checks\)/)
  assert.match(screen, /const \[asset\] = await pickUploads\(\{ source, type: 'image\/\*' \}\)/)
})

test('one refused file stops the whole batch', () => {
  const ok = [{ fileName: 'a.png', verdict: MEDIA_ALLOWED }, { fileName: 'b.png', verdict: MEDIA_UNSCANNED }]
  assert.equal(screenUploadBatch(ok).allowed, true)

  const decision = screenUploadBatch([...ok, { fileName: 'c.png', verdict: MEDIA_BLOCKED }])
  assert.equal(decision.allowed, false)
  assert.match(decision.reason, /c\.png/)
})

test('a send carries a bounded number of files', () => {
  assert.equal(isTooManyFiles(MAX_UPLOAD_BATCH), false)
  assert.equal(isTooManyFiles(MAX_UPLOAD_BATCH + 1), true)
  assert.match(describeTooManyFiles(40), new RegExp(String(MAX_UPLOAD_BATCH)))
})

test('a video is sampled away from its first and last frame', () => {
  const times = videoSampleTimes(60, 4)
  assert.equal(times.length, 4)
  assert.ok(times[0] > 0, 'a clip that opens on black tells you nothing')
  assert.ok(times.at(-1) < 60, 'nor does the cut at the end')
  assert.equal(videoSampleTimes(2, 8).length, 2)
  assert.deepEqual(videoSampleTimes(0), [0])
})

test('every upload in the app goes through the one gate', async () => {
  const gate = await readFile(new URL('../../app/media/upload-gate.ts', import.meta.url), 'utf8')

  // Screen the whole batch, then upload. Uploading as we go would leave half a
  // send behind when the third file is refused.
  const screenAt = gate.indexOf('screenUploadBatch')
  assert.ok(screenAt > -1)
  assert.match(gate, /if \(!decision\.allowed\) throw new Error\(decision\.reason\)/)

  // A classifier that fell over must not read as cleared.
  assert.match(gate, /catch \{[\s\S]{0,200}return MEDIA_UNSCANNED/)

  for (const [file, label] of [
    ['../../app/peerchat/PeerChatScreen.tsx', 'PeerChat attachments'],
    ['../../app/hyperdrive/HyperdriveScreen.tsx', 'Hyperdrive uploads']
  ]) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8')
    assert.match(source, /pickUploads\(/, `${label} must use the gate`)
    // The raw picker is the way around it, so nothing may still reach for it.
    assert.doesNotMatch(source, /DocumentPicker\.getDocumentAsync/, `${label} still calls the picker directly`)
  }

  // P2PMD's images arrive as base64 from a WebView, with no file to point at.
  const app = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
  const upload = app.slice(app.indexOf('async function uploadP2pmdImage'), app.indexOf('function resolveP2pmdBridgeRequest'))
  assert.match(upload, /await screenUploadBytes\(/)
  const screenAtP2pmd = upload.indexOf('screenUploadBytes')
  assert.ok(upload.indexOf('RPC_P2PMD_IMAGE_UPLOAD') > screenAtP2pmd, 'the screen must come before the upload')
})

test('the classifier page answers tfjs out of memory instead of the network', async () => {
  const { buildNsfwScannerPage, NSFW_MODEL_URL, NSFW_WEIGHTS_NAME } =
    await import('../../app/media/nsfw-scanner-page.mjs')

  const page = buildNsfwScannerPage({
    library: 'window.nsfwjs = { load: function () {} }',
    modelJson: '{"modelTopology":{}}',
    weightsBase64: 'AAAA'
  })

  // The library has to exist before the script that calls into it.
  assert.ok(page.indexOf('window.nsfwjs = ') < page.indexOf('window.nsfwjs.load'))

  // tfjs fetches model.json and then the shard its manifest names. There is no
  // server here, so both are answered from memory and everything else refused.
  assert.match(page, /window\.fetch = function/)
  assert.ok(page.includes(NSFW_MODEL_URL))
  assert.ok(page.includes(NSFW_WEIGHTS_NAME))
  assert.match(page, /return Promise\.reject\(new Error\('blocked: '/)

  // Nothing in the page may reach the open web.
  const inline = page.replace(/window\.nsfwjs = [^\n]*/g, '')
  assert.doesNotMatch(inline, /https?:\/\/(?!peersky\.local)/)
})

test('a classifier that cannot answer never clears an upload', async () => {
  const host = await readFile(new URL('../../app/media/NsfwScanner.tsx', import.meta.url), 'utf8')

  // Timeout, oversized file, unreadable picture, no classifier coming, wrong
  // type: every one of them is unscanned, never allowed.
  for (const guard of [
    /if \(declared\.startsWith\('video\/'\).*\) return MEDIA_UNSCANNED/,
    /if \(!base64\) return MEDIA_UNSCANNED/,
    /if \(!asset\.base64\) return ''/,
    /if \(\(asset\.size \?\? 0\) > MAX_SCANNED_BYTES\) return MEDIA_UNSCANNED/,
    /if \(scannerState === 'off' \|\| scannerState === 'failed'\) return MEDIA_UNSCANNED/,
    /resolve\(MEDIA_UNSCANNED\)\n {4}\}, timeLeft\(deadline\)\)/,
    /message\.error\s*\?\s*MEDIA_UNSCANNED\s*:\s*mediaVerdict\(message\.predictions/
  ]) {
    assert.match(host, guard)
  }

  // A file the decoder cannot open gives no picture, and no picture is a
  // picture it cannot judge.
  assert.match(host, /\} catch \{\n {4}\/\/ Not something the platform can decode, so not something it can judge\.\n {4}return ''/)
  // A re-encode that produced nothing is not a clean picture either.
  assert.match(host, /if \(!base64\) return MEDIA_UNSCANNED/)

  // Off screen, not hidden: both platforms pause a hidden WebView and it would
  // never answer.
  assert.match(host, /position: 'absolute'/)
  assert.doesNotMatch(host, /display: 'none'/)
})

test('the classifier assets stay on an extension Metro already resolves', async () => {
  const host = await readFile(new URL('../../app/media/NsfwScanner.tsx', import.meta.url), 'utf8')
  const metro = await readFile(new URL('../../metro.config.js', import.meta.url), 'utf8')

  // A new assetExt means a resolver change, and a Metro that has not been
  // restarted then fails the build outright rather than falling back.
  const required = [...host.matchAll(/assets\/nsfw\/([\w.-]+)/g)].map((match) => match[1])
  // nsfwjs and its model, then the safety model: its code, its weights and
  // the TensorFlow.js core it runs on.
  assert.equal(required.length, 5)
  for (const name of required) {
    assert.ok(name.endsWith('.txt'), `${name} needs an extension Metro already treats as an asset`)
    assert.match(metro, /assetExts\.push\('txt'/)
  }

  for (const name of required) {
    const asset = await stat(new URL(`../../assets/nsfw/${name}`, import.meta.url))
    assert.ok(asset.size > 1000, `${name} is missing or empty`)
  }
})

test('a file pick abandoned by leaving the app does not wedge the screen', async () => {
  const gate = await readFile(new URL('../../app/media/upload-gate.ts', import.meta.url), 'utf8')

  // The picker's result never arrives if the app was killed while it was open,
  // so the promise stays pending and whatever awaited it stays busy forever.
  // That is what hides the attach button behind its own spinner.
  assert.match(gate, /abandonPick = \(\) => resolve\(null\)/)
  assert.match(gate, /state !== 'active'/)
  assert.match(gate, /abandonPick = null/)

  // Coming back from a pick that did work also fires active, a moment before
  // the result lands, so there has to be a grace period between the two.
  assert.match(gate, /setTimeout\([\s\S]{0,120}ABANDONED_PICK_GRACE_MS\)/)
  const grace = gate.match(/ABANDONED_PICK_GRACE_MS = ([\d_]+)/)
  assert.ok(grace && Number(grace[1].replace(/_/g, '')) >= 10_000, 'too short and a big or cloud file gets thrown away')
  // On iOS the picker's result still comes after a return, a photo from
  // iCloud included, so it is never given up on there.
  assert.match(gate, /if \(Platform\.OS === 'ios' \|\| state !== 'active' \|\| !abandonPick\) return/)

  // Android rejects a second pick outright; the user can do nothing with that.
  assert.match(gate, /document picking in progress/i)
  // A pick still outstanding is given up on rather than blocking the new one.
  // See the wedged-picker test further down for why refusing was worse.
  assert.match(gate, /supersedePendingPick\(\)/)
})

test('the classifier page is served from a file and says whether it started', async () => {
  const host = await readFile(new URL('../../app/media/NsfwScanner.tsx', import.meta.url), 'utf8')

  // A six megabyte page handed over as a prop is slow on iOS and silently
  // fails on Android, so the files are staged on disk and pulled in with
  // script tags. Nothing large may be built in JavaScript.
  assert.match(host, /source=\{source\}/)
  assert.doesNotMatch(host, /source=\{\{ html/)
  assert.match(host, /allowFileAccess/)
  assert.match(host, /allowingReadAccessToURL/)
  assert.match(host, /\.copy\(target\)/)

  const page = await readFile(new URL('../../app/media/nsfw-scanner-page.mjs', import.meta.url), 'utf8')
  // A file:// page cannot fetch its own siblings on iOS, so the model has to
  // arrive as a script that assigns globals.
  assert.match(page, /<script src="\.\/\$\{NSFW_MODEL_FILE\}"><\/script>/)
  assert.match(page, /<script src="\.\/\$\{NSFW_LIBRARY_FILE\}"><\/script>/)
  assert.match(page, /classifier files did not load/)

  // Without this a classifier that never started looks exactly like a clean
  // picture: silence, and every upload waved through.
  assert.match(host, /if \(message\.ready !== undefined\)/)
  assert.match(host, /classifier failed to start/)
  assert.match(host, /onError=/)
})

test('a refused upload stays on screen long enough to read', async () => {
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')

  // A refresh clears the error, and refreshes now arrive the moment anything
  // changes, so the message was gone in about a second.
  const floor = screen.match(/ERROR_MIN_VISIBLE_MS = (\d+)/)
  assert.ok(floor && Number(floor[1]) >= 5000, 'a refused upload has to be readable')
  assert.match(screen, /function clearReadError \(\)/)
  assert.match(screen, /Date\.now\(\) - errorShownAtRef\.current < ERROR_MIN_VISIBLE_MS/)

  // The refresh path must go through the guarded clear, not setError(null).
  const refresh = screen.slice(screen.indexOf('const refreshRoom = useCallback'), screen.indexOf('pollInFlightRef.current = false'))
  assert.match(refresh, /clearReadError\(\)/)
  assert.doesNotMatch(refresh, /setError\(null\)/)
})

test('what arrives is screened too, not only what is sent', async () => {
  const host = await readFile(new URL('../../app/media/NsfwScanner.tsx', import.meta.url), 'utf8')
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')

  // One scan core, reachable from both directions. A peer running a modified
  // build is exactly why the receiving side has to have its own say.
  assert.match(host, /export async function scanMedia \(/)
  assert.match(host, /setUploadScanner\(\(asset: UploadAsset, checks\?: MediaChecks\) => scanMedia\(asset, checks\)\)/)

  const attachment = screen.slice(screen.indexOf('const [hiddenAs'), screen.indexOf('if (mediaUrl && mediaKind === \'image\')'))
  // With both checks, whatever the group's creator turned off for sending.
  assert.match(attachment, /void scanMedia\(\{ uri: mediaUrl, mimeType: getPeerChatAttachmentMimeType\(item\.fileName \|\| ''\), size: item\.fileSize \}\)\n/)
  // Your own upload was already screened on the way out.
  assert.match(attachment, /if \(!mediaUrl \|\| item\.self \|\| mediaKind !== 'image'\) return/)

  // The picture must not render while the verdict is still outstanding, nor
  // once it came back explicit, violent or graphic unless the reader asked to
  // see it anyway.
  assert.match(attachment, /setHiddenAs\(isRefusedMedia\(verdict\) \? verdict : null\)/)
  assert.match(screen, /if \(mediaUrl && mediaKind === 'image' && \(isScreening \|\| \(hiddenAs && !isRevealed\)\)\)/)
  assert.match(screen, /Hidden: this looks explicit/)
  assert.match(screen, /hiddenAs === MEDIA_GRAPHIC \? t\('Hidden: this looks violent or graphic'\)/)
})

// A picture someone sent shows "Checking this picture" until its check
// answers. One check that never ended kept it there for good, through every
// refresh, and one that ended with an error did too.
test('a picture someone sent never waits on its check for good', async () => {
  const host = await readFile(new URL('../../app/media/NsfwScanner.tsx', import.meta.url), 'utf8')
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
  const scan = host.slice(host.indexOf('export async function scanMedia ('), host.indexOf('async function stageScannerFiles'))

  // One deadline, taken when the check is asked for, and nothing thrown.
  assert.match(scan, /const deadline = Date\.now\(\) \+ SCAN_TIMEOUT_MS\n {2}try \{\n {4}return await scanBefore\(asset, deadline, checks\)\n {2}\} catch \{\n {4}return MEDIA_UNSCANNED/)
  // Shrinking the picture used to have no end, and the timer only started
  // after it. It counts against the same deadline now.
  assert.match(scan, /await settleWithin\(shrinkForClassifier\(asset\), timeLeft\(deadline\), ''\)/)
  assert.ok(scan.indexOf('settleWithin(shrinkForClassifier') < scan.indexOf('new Promise<string>'))
  assert.doesNotMatch(scan, /\}, SCAN_TIMEOUT_MS\)/)
  // A post to a page being torn down cannot fail the check either.
  assert.match(host, /function post \(request: string\) \{\n {2}try \{\n {4}liveWebView\?\.postMessage\(request\)\n {2}\} catch \{\}/)
  assert.doesNotMatch(host, /liveWebView\?\.postMessage\(entry\.request\)/)

  // And the picture leaves "Checking this picture" whatever the check did.
  const attachment = screen.slice(screen.indexOf('const [hiddenAs'), screen.indexOf('if (mediaUrl && mediaKind === \'image\')'))
  assert.match(attachment, /void scanMedia\(\{ uri: mediaUrl[^\n]*\)\n {6}\.catch\(\(\) => MEDIA_UNSCANNED\)\n {6}\.then\(\(verdict\) => \{/)
})

// A chat opened just after launch shows pictures before the classifier page
// has loaded. They went through unchecked then, and so did an upload.
test('a picture asked about while the classifier starts waits for it', async () => {
  const host = await readFile(new URL('../../app/media/NsfwScanner.tsx', import.meta.url), 'utf8')

  assert.doesNotMatch(host, /if \(!liveWebView\) return MEDIA_UNSCANNED/)
  assert.match(host, /if \(scannerState === 'ready'\) post\(request\)/)
  // Starting from the first moment the scanner is there, and again when a
  // page that died is replaced.
  assert.match(host, /let cancelled = false\n {4}scannerState = 'starting'/)
  assert.match(host, /const restart = useCallback\(\(\) => \{\n {4}scannerState = 'starting'/)
  // With no page coming there is nothing to wait for: what waits is answered.
  assert.match(host, /scannerState = 'failed'\n {8}settleAll\(MEDIA_UNSCANNED\)/)
  assert.match(host, /scannerState = 'failed'\n {14}settleAll\(MEDIA_UNSCANNED\)/)
  assert.match(host, /scannerState = 'off'\n {6}settleAll\(MEDIA_UNSCANNED\)/)
  assert.match(host, /scannerState = 'ready'\n {14}for \(const entry of pending\.values\(\)\) post\(entry\.request\)/)
})

test('a wait with an end gives the answer in time, or the fallback after', async () => {
  assert.equal(await settleWithin(Promise.resolve('allowed'), 1000, 'late'), 'allowed')
  assert.equal(await settleWithin('allowed', 1000, 'late'), 'allowed')
  // Never answers, or answers too late.
  assert.equal(await settleWithin(new Promise(() => {}), 20, 'late'), 'late')
  assert.equal(await settleWithin(new Promise((resolve) => setTimeout(() => resolve('allowed'), 200)), 20, 'late'), 'late')
  // Fails.
  assert.equal(await settleWithin(Promise.reject(new Error('decoder')), 1000, 'late'), 'late')
  // No time left, or no sense of time at all.
  assert.equal(await settleWithin(new Promise(() => {}), 0, 'late'), 'late')
  assert.equal(await settleWithin(new Promise(() => {}), -5, 'late'), 'late')
  assert.equal(await settleWithin(new Promise(() => {}), Number.NaN, 'late'), 'late')
})

test('an attachment upload can never lock the composer forever', async () => {
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')

  // The upload streams and normally replies, but a stall must not leave the
  // composer stuck busy for the rest of the session.
  assert.match(screen, /function withUploadTimeout /)
  assert.match(screen, /Promise\.race\(/)
  assert.match(screen, /withUploadTimeout\(callRpc\(RPC_PEERCHAT_ATTACHMENT_UPLOAD/)

  // Generous, and generous in proportion to the file, so a real two hour film
  // is not cut off part way through being sealed and written.
  const { UPLOAD_TIMEOUT_MS, getPeerChatUploadTimeout } =
    await import('../../app/peerchat/attachment-timeout.mjs')
  assert.ok(UPLOAD_TIMEOUT_MS >= 120000, 'too short would cut a real upload')
  assert.match(screen, /getPeerChatUploadTimeout\(byteLength\)/)
  assert.ok(getPeerChatUploadTimeout(1024 * 1024 * 1024) > UPLOAD_TIMEOUT_MS)
})

test('the media viewer close button clears the Dynamic Island', async () => {
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
  const viewer = screen.slice(screen.indexOf('function PeerChatMediaViewer'), screen.indexOf('function AttachmentCaption'))

  // A Modal is its own root view on iOS, so a bare SafeAreaView inside it
  // reports zero top inset and the close button lands under the island.
  assert.match(viewer, /<SafeAreaProvider initialMetrics=\{initialWindowMetrics\}>/)
  assert.match(viewer, /edges=\{\['top', 'bottom', 'left', 'right'\]\}/)
})

test('the real image type is read off the bytes when nobody declares one', () => {
  // Verified against real byte sequences, not guessed.
  const samples = {
    'image/png': 'iVBORw0KGgoAAAAN',
    'image/jpeg': '/9j/4AAQSkZJRgAB',
    'image/gif': 'R0lGODdhLi4uLg==',
    'image/webp': 'UklGRgAAAABXRUJQ'
  }
  for (const [expected, base64] of Object.entries(samples)) {
    assert.equal(sniffBase64ImageType(base64), expected)
  }
  assert.equal(sniffBase64ImageType('R0lGODlhLi4uLg=='), 'image/gif')
  assert.equal(sniffBase64ImageType('bm90IGFuIGltYWdl'), '')
  assert.equal(sniffBase64ImageType(''), '')
})

test('a wildcard type is not a type anything can decode', () => {
  // 'image/*' passes a naive startsWith check, builds data:image/*;base64,...,
  // fails to decode, and the picture reads as clean. That is how P2PMD uploads
  // were getting through.
  assert.equal(isUsableImageType('image/*'), false)
  assert.equal(isUsableImageType(''), false)
  assert.equal(isUsableImageType('video/mp4'), false)
  assert.equal(isUsableImageType('image/png'), true)
})

test('P2PMD images are screened with a type the decoder accepts', async () => {
  const app = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
  const upload = app.slice(app.indexOf('async function uploadP2pmdImage'), app.indexOf('function resolveP2pmdBridgeRequest'))

  // P2PMD sends bare base64 with no type at all.
  assert.match(upload, /isUsableImageType\(declared\) \? declared : sniffBase64ImageType\(base64\)/)
  // Anchor on code, not prose: the comment explains the wildcard it replaced.
  const code = upload.replace(/\/\/[^\n]*/g, '')
  assert.doesNotMatch(code, /'image\/\*'/)
  assert.ok(upload.indexOf('screenUploadBytes') < upload.indexOf('RPC_P2PMD_IMAGE_UPLOAD'))
})

test('bytes with no file behind them are shrunk before they cross the bridge', async () => {
  const host = await readFile(new URL('../../app/media/NsfwScanner.tsx', import.meta.url), 'utf8')
  const fn = host.slice(host.indexOf('export async function scanMedia ('), host.indexOf('async function stageScannerFiles'))

  // P2PMD hands over a whole photo as base64. Posting that at full size took
  // longer than the scan timeout, and a timeout counts as unscanned, so the
  // picture went up unchecked. Bytes are written to a scratch file so they go
  // through the same resize every picked file does.
  assert.match(fn, /scratch\.write\(asset\.base64, \{ encoding: 'base64' \}\)/)
  assert.ok(fn.indexOf('scratch.write') < fn.indexOf('ImageManipulator.manipulate'))

  // One resize, one format, one code path. Nothing reaches the classifier at
  // its original size any more.
  assert.equal(fn.match(/ImageManipulator\.manipulate/g).length, 1)
  assert.match(fn, /\.resize\(\{ width: NSFW_INPUT_SIZE \}\)/)
  assert.match(fn, /dataUrl: `data:image\/jpeg;base64,\$\{base64\}`/)

  // The scratch file is temporary, not something left behind on the phone.
  assert.match(fn, /scratch\?\.delete\(\)/)

  // Video is turned away up front, so a large clip is never decoded.
  assert.ok(fn.indexOf("declared.startsWith('video/')") < fn.indexOf('ImageManipulator.manipulate'))
})

test('a P2PMD photo is measured by its real size, not its base64 length', async () => {
  const app = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')
  const upload = app.slice(app.indexOf('async function uploadP2pmdImage'), app.indexOf('function resolveP2pmdBridgeRequest'))

  // Base64 runs a third longer than the bytes it carries. Passing the string
  // length made a large photo look bigger than the scan limit, so it skipped
  // the check on a size it had not actually reached.
  assert.match(upload, /size: Math\.floor\(\(base64\.length \* 3\) \/ 4\)/)
  assert.doesNotMatch(upload, /size: base64\.length/)
})

test('a folder upload screens every file in it before any of them go', async () => {
  const gate = await readFile(new URL('../../app/media/upload-gate.ts', import.meta.url), 'utf8')
  const fn = gate.slice(gate.indexOf('export async function pickUploadFolder'), gate.indexOf('* The one place every upload'))

  // Same rule as a hand-picked batch: screen everything, then decide once.
  assert.ok(fn.indexOf('scanAsset(asset)') < fn.indexOf('screenUploadBatch(screened)'))
  assert.match(fn, /if \(!decision\.allowed\)/)
  assert.match(fn, /throw new Error\(decision\.reason\)/)

  // A refused folder must not leave its staged copies behind.
  const refusal = fn.slice(fn.indexOf('if (!decision.allowed)'))
  assert.match(refusal, /staging\.delete\(\)/)
})

test('a folder walk is bounded in both depth and count', async () => {
  const gate = await readFile(new URL('../../app/media/upload-gate.ts', import.meta.url), 'utf8')

  const files = gate.match(/MAX_FOLDER_FILES = (\d+)/)
  const depth = gate.match(/MAX_FOLDER_DEPTH = (\d+)/)
  assert.ok(files && Number(files[1]) > 0 && Number(files[1]) <= 200, 'an unbounded folder would screen forever')
  assert.ok(depth && Number(depth[1]) > 0 && Number(depth[1]) <= 10, 'a pathological tree must not walk forever')

  // Both limits are actually enforced in the walk, not just declared.
  const walk = gate.slice(gate.indexOf('function collectFiles'), gate.indexOf('export async function pickUploadFolder'))
  assert.match(walk, /depth > MAX_FOLDER_DEPTH \|\| into\.length >= MAX_FOLDER_FILES/)
  assert.match(walk, /if \(into\.length >= MAX_FOLDER_FILES\) return/)
  // A zero byte entry breaks the backend size guard.
  assert.match(walk, /\(entry\.size \?\? 0\) > 0/)
})

test('the backend opens staged folder files and nothing else', async () => {
  // One definition now, shared by Hyperdrive uploads and PeerChat attachments,
  // because two copies drifted the moment the camera roll was added.
  const localFile = await readFile(new URL('../../backend/hyper/local-file.mjs', import.meta.url), 'utf8')
  const library = await readFile(new URL('../../backend/hyper/library.mjs', import.meta.url), 'utf8')
  const attachments = await readFile(new URL('../../backend/peerchat/attachments.mjs', import.meta.url), 'utf8')
  const gate = await readFile(new URL('../../app/media/upload-gate.ts', import.meta.url), 'utf8')

  assert.match(library, /normalizePickedLocalFile\(fileUri, byteLength\)/)
  assert.match(attachments, /normalizePickedLocalFile\(fileUri, byteLength\)/)

  // The originals live outside the sandbox, and on Android behind a content
  // uri the backend cannot open, so a folder stages its files first.
  const staging = gate.match(/STAGING_FOLDER = '([\w-]+)'/)
  assert.ok(staging)
  assert.ok(localFile.includes(`'${staging[1]}'`), 'the backend must accept the staging folder')

  // And still nothing outside the picker caches.
  assert.match(localFile, /parsed\.protocol !== 'file:'/)
  assert.match(localFile, /segment === '\.\.'/)
})

test('Hyperdrive routes a folder through the same gate as files', async () => {
  const screen = await readFile(new URL('../../app/hyperdrive/HyperdriveScreen.tsx', import.meta.url), 'utf8')
  const upload = screen.slice(screen.indexOf('async function uploadFile ('), screen.indexOf('async function fetchLocation'))

  assert.match(upload, /source === 'folder' \? await pickUploadFolder\(\) : await pickUploads/)
  // Never the raw picker, which would skip the screen.
  assert.doesNotMatch(screen, /DocumentPicker\.getDocumentAsync/)
})

test('the classifier is staged fresh, so a bad copy cannot outlive a fix', async () => {
  const host = await readFile(new URL('../../app/media/NsfwScanner.tsx', import.meta.url), 'utf8')
  const fn = host.slice(host.indexOf('async function stageScannerFiles'), host.indexOf('export function NsfwScanner'))

  // Keeping whatever was already there meant a truncated copy from an earlier
  // build survived forever and no fix could take effect.
  assert.match(fn, /if \(folder\.exists\) folder\.delete\(\)/)
  assert.doesNotMatch(fn, /if \(target\.exists\) continue/)

  // And a copy that did not land must be loud, not silently unscreened.
  assert.match(fn, /did not stage/)
})

test('a picked folder survives Android content uris', async () => {
  const gate = await readFile(new URL('../../app/media/upload-gate.ts', import.meta.url), 'utf8')
  const fn = gate.slice(gate.indexOf('export async function pickUploadFolder'), gate.indexOf('* The one place every upload'))

  // copy() refuses a content:// uri outright, which is how every folder upload
  // on Android died. The older copy streams it through the same provider.
  assert.match(fn, /source\.copy\(target\)/)
  assert.match(fn, /await copyAsync\(\{ from: source\.uri, to: target\.uri \}\)/)
  assert.ok(fn.indexOf('source.copy(target)') < fn.indexOf('await copyAsync('), 'copy is tried first')
  assert.match(gate, /import \{ copyAsync \} from 'expo-file-system\/legacy'/)

  // Never read whole: a file over 2 GB could not be, and a smaller one sat in
  // memory in full on its way to the staging folder.
  assert.doesNotMatch(fn, /\.bytes\(\)/)
  assert.doesNotMatch(fn, /\.base64\(\)/)
})

test('every storage choice is reachable on Android', async () => {
  const screen = await readFile(new URL('../../app/hyperdrive/HyperdriveScreen.tsx', import.meta.url), 'utf8')
  const fn = screen.slice(screen.indexOf('function chooseUploadVisibility'), screen.indexOf('async function uploadFile'))

  // Android renders at most three Alert buttons and drops the rest, which is
  // why Public never appeared there.
  assert.match(fn, /Platform\.OS === 'android' \? \[\] :/)
  assert.match(fn, /cancelable: true/)
  for (const option of ['private', 'device', 'public']) {
    assert.ok(fn.includes(`uploadFile('${option}'`), `${option} must be offered`)
  }
})

test('the classifier is not torn down by the parent re-rendering', async () => {
  const host = await readFile(new URL('../../app/media/NsfwScanner.tsx', import.meta.url), 'utf8')

  // App re-renders on every PeerChat change. A fresh {uri} object each time is
  // a new source to the WebView, which reloads the page and orphans whatever
  // scan is in flight until it times out as unscanned.
  assert.match(host, /export const NsfwScanner = memo\(/)
  assert.match(host, /const source = useMemo\(\(\) => \(\{ uri: pageUri \|\| '' \}\), \[pageUri\]\)/)
  assert.match(host, /source=\{source\}/)
  assert.doesNotMatch(host, /source=\{\{ uri: pageUri \}\}/)
})

test('video is never put through the image screen', async () => {
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')

  // There is no frame decoder here, so a video always came back unscanned.
  // Worse, flipping isScreening rebuilt the video player mid-render and the
  // native object was already released.
  assert.match(screen, /item\.self \|\| mediaKind !== 'image'\) return/)
  assert.match(screen, /mediaKind === 'image' && \(isScreening \|\|/)
  assert.doesNotMatch(screen, /mediaKind && \(isScreening \|\|/)
})

// The attach button stayed disabled with nothing on screen: iOS was being asked
// to present the picker while it was still dismissing the sheet that asked
// which one, so the presentation was dropped and the picker's promise never
// settled. Nothing after that could run, and the next tap was blocked too.
test('the picker waits for the sheet that asked to finish dismissing', async () => {
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')

  // An in-app sheet, so the handover runs off the modal actually finishing
  // rather than a guess at how long a system alert takes.
  assert.doesNotMatch(screen, /Alert\.alert\('Attach'/)
  assert.match(screen, /visible=\{isAttachSheetOpen\}/)
  assert.match(screen, /onDismiss=\{flushPendingModal\}[\s\S]{0,200}visible=\{isAttachSheetOpen\}/)

  const attach = screen.slice(
    screen.indexOf('function attachFrom ('),
    screen.indexOf('function startAttach (')
  )
  assert.match(attach, /replaceModal\(\(\) => setIsAttachSheetOpen\(false\), \(\) => startAttach\(source\)\)/)
  // The timer is only the backstop for a sheet closed before it finished
  // presenting, which never fires onDismiss.
  assert.match(screen, /setTimeout\(flushPendingModal, SHEET_HANDOVER_MS\)/)
})

test('a hidden picture can still be opened by whoever wants to', async () => {
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')

  // Hiding it is a warning, not a verdict: the classifier is wrong often
  // enough that a reader has to be able to look.
  assert.match(screen, /hiddenAs && !isRevealed/)
  assert.match(screen, /setIsRevealed\(true\)/)
  assert.match(screen, /Show anyway/)
})

test('a pick that never came back does not disable attaching for good', async () => {
  const gate = await readFile(new URL('../../app/media/upload-gate.ts', import.meta.url), 'utf8')

  // It used to refuse a new pick while one was outstanding, which turned one
  // wedged picker into a silent no-op for the rest of the session.
  assert.doesNotMatch(gate, /if \(abandonPick\) return null/)
  assert.match(gate, /function supersedePendingPick \(\)/)
  assert.equal(gate.split('supersedePendingPick()').length - 1, 2)
  // And a picker that never appeared is given up on rather than waited on.
  assert.match(gate, /PICK_TIMEOUT_MS = 2 \* 60 \* 1000/)
  assert.equal(gate.split('setTimeout(() => abandonPick?.(), PICK_TIMEOUT_MS)').length - 1, 2)
})

// Revealing flickered and had to be done twice: the row unmounts when it
// scrolls out of the list, and the screen ran again on the way back, so the
// picture returned hidden and the decision was lost.
test('a picture the reader opened stays open', async () => {
  const screen = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')

  // Outside the component, so a remount cannot forget it.
  assert.match(screen, /const revealedAttachments = new Set<string>\(\)/)
  const component = screen.slice(screen.indexOf('function PeerChatAttachment ('))
  assert.doesNotMatch(component, /const revealedAttachments/)

  assert.match(screen, /useState\(\(\) => revealedAttachments\.has\(item\.message\)\)/)
  assert.match(screen, /revealedAttachments\.add\(item\.message\)/)
  // And it is not screened again, which is what put "Checking this picture"
  // back over a picture already on screen.
  assert.match(screen, /if \(revealedAttachments\.has\(item\.message\)\) return/)
})

// iOS ends a hidden WebView's page process while the app is in the background,
// and the page then answered nothing again: every picture sent in a room waited
// the whole timeout, and seemed to go only once the app was put away and back,
// when the overdue timer fired. The page is loaded again when its process goes,
// and a picture is posted only to a page that said it is ready.
test('the classifier page comes back after its process is ended, and gets only what it can answer', async () => {
  const host = await readFile(new URL('../../app/media/NsfwScanner.tsx', import.meta.url), 'utf8')
  assert.match(host, /onContentProcessDidTerminate=\{restart\}/)
  assert.match(host, /onRenderProcessGone=\{restart\}/)
  assert.match(host, /key=\{generation\}/)
  assert.match(host, /scannerState = 'starting'\s*setGeneration\(\(value\) => value \+ 1\)/)
  assert.match(host, /if \(scannerState === 'ready'\) post\(request\)/)
  // Waiting scans go to the page as soon as it is ready, or give up at once if
  // it failed to start.
  assert.match(host, /scannerState = 'ready'\s*for \(const entry of pending\.values\(\)\) post\(entry\.request\)/)
  assert.match(host, /scannerState = 'failed'\s*settleAll\(MEDIA_UNSCANNED\)\s*\}\s*return/)

  // And the screen says a picture is being checked, rather than looking stuck.
  const gate = await readFile(new URL('../../app/media/upload-gate.ts', import.meta.url), 'utf8')
  assert.match(gate, /onPicked\?\.\(picked\)\s*return await screenAssets\(picked, screen === true \? undefined : screen\)/)
  const chat = await readFile(new URL('../../app/peerchat/PeerChatScreen.tsx', import.meta.url), 'utf8')
  assert.match(chat, /onPicked: \(picked\) => onStatus\(/)
})

// A folder uploaded from the phone landed loose at the top of the drive, its
// subfolders gone, and the link was to its last file.
test('a picked folder keeps its layout in the drive and gets its own link', async () => {
  const gate = await readFile(new URL('../../app/media/upload-gate.ts', import.meta.url), 'utf8')
  assert.match(gate, /collectFiles\(entry, depth \+ 1, into, path \? `\$\{path\}\/\$\{entry\.name\}` : entry\.name\)/)
  assert.match(gate, /collectFiles\(folder, 0, found, folder\.name \|\| t\('Folder'\)\)/)
  assert.match(gate, /mimeType: '',\s+folder: place/)
  const screen = await readFile(new URL('../../app/hyperdrive/HyperdriveScreen.tsx', import.meta.url), 'utf8')
  assert.match(screen, /\.\.\.\(asset\.folder \? \{ folder: asset\.folder \} : \{\}\)/)
  assert.match(screen, /folderItem = \{ type: 'directory', name: asset\.folder\.split\('\/'\)\[0\], url: response\.folderUrl, visibility \}/)
  assert.match(screen, /if \(folderItem\) \{\s+remember\(folderItem, 'uploaded'\)\s+lastItem = folderItem/)
})

// Every picked file is decoded, pictures or not. On Android a load that failed
// was run again when the network came back, and its second answer closed the app.
// Expo links its prebuilt loader unless the app asks for a build from source.
test('on Android a picture that fails to load is answered once and not run again', async () => {
  const packageJson = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'))
  assert.ok(packageJson.expo?.autolinking?.android?.buildFromSource?.includes('expo-image-loader'))
  const kotlin = await readFile(new URL('../../node_modules/expo-image-loader/android/src/main/java/expo/modules/imageloader/ImageLoaderService.kt', import.meta.url), 'utf8')
  assert.equal(kotlin.match(/\.into\(resultListenerTarget\(requestManager, resultListener\)\)/g)?.length, 2)
  assert.doesNotMatch(kotlin, /\.into\(object : CustomTarget/)

  const ready = kotlin.slice(kotlin.indexOf('override fun onResourceReady'), kotlin.indexOf('override fun onLoadCleared'))
  assert.match(ready, /if \(hasResult\) \{\s*return\s*\}\s*hasResult = true\s*resultListener\.onSuccess\(resource\)/)
  const failed = kotlin.slice(kotlin.indexOf('override fun onLoadFailed'))
  assert.match(failed, /if \(hasResult\) \{\s*return\s*\}\s*hasResult = true\s*resultListener\.onFailure\(/)
  assert.match(failed, /Handler\(Looper\.getMainLooper\(\)\)\.post \{ requestManager\.clear\(this\) \}/)
})
