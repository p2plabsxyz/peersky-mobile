import { Asset } from 'expo-asset'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import { Directory, File, Paths } from 'expo-file-system'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import WebView from 'react-native-webview'

import {
  buildNsfwScannerPage,
  NSFW_INPUT_SIZE,
  NSFW_LIBRARY_FILE,
  NSFW_MODEL_FILE,
  NSFW_PAGE_FILE,
  SAFETY_CORE_FILE,
  SAFETY_DATA_FILE,
  SAFETY_SCRIPT_FILE
} from './nsfw-scanner-page.mjs'
import {
  MEDIA_UNSCANNED,
  mediaVerdict,
  settleWithin
} from './media-moderation.mjs'
import { setUploadScanner, type MediaChecks, type UploadAsset } from './upload-gate'

// A phone should not be stuck on a picture that will not decode. The gate
// treats a timeout as unscanned, the same as a classifier that fell over. One
// deadline for the whole check, from the moment it is asked for: waiting for
// the classifier to start, shrinking the picture, and the classifier.
const SCAN_TIMEOUT_MS = 20_000
// Above this it is almost certainly not a photo a canvas can take, and pushing
// tens of megabytes of base64 across the bridge would stall the app.
const MAX_SCANNED_BYTES = 24 * 1024 * 1024

type Pending = {
  resolve: (verdict: string) => void
  timer: ReturnType<typeof setTimeout>
  // What goes to the page, kept so it can go again to a page that restarted.
  request: string
  checks?: MediaChecks
}

// Module scope on purpose. The send path screens what you are about to upload
// and the receive path screens what arrived, and a peer running a modified
// build is exactly why the second one has to exist. Both go through here.
let liveWebView: WebView | null = null
// Whether the classifier page is on its way, loaded, or not coming. A picture
// posted to a page that is not listening is never answered, so it waits for
// 'ready'. One asked about while the page starts, as a picture arriving in a
// chat opened just after launch is, waits for it too: it used to go through
// unchecked. With no page coming there is nothing to wait for.
type ScannerState = 'off' | 'starting' | 'ready' | 'failed'
let scannerState: ScannerState = 'off'
const pending = new Map<string, Pending>()
let nextId = 0

function timeLeft (deadline: number) {
  return Math.max(0, deadline - Date.now())
}

// Posting can fail while a page is torn down. The scan then waits for the next
// page, or for its deadline.
function post (request: string) {
  try {
    liveWebView?.postMessage(request)
  } catch {}
}

function settleAll (verdict: string) {
  for (const id of [...pending.keys()]) settle(id, verdict)
}

function settle (id: string, verdict: string) {
  const entry = pending.get(id)
  if (!entry) return
  pending.delete(id)
  clearTimeout(entry.timer)
  entry.resolve(verdict)
}

/**
 * The verdict on a picture: allowed, blocked, graphic or unscanned. It always
 * answers, by SCAN_TIMEOUT_MS after it was asked at the latest, and never
 * throws. A picture someone sent shows "Checking this picture" until this
 * answers, so a check that never ended kept it there for good, through every
 * refresh. checks is what mediaChecksFor gives; left out, both run.
 */
export async function scanMedia (asset: {
  uri?: string
  base64?: string
  mimeType?: string
  size?: number
}, checks?: MediaChecks) {
  const deadline = Date.now() + SCAN_TIMEOUT_MS
  try {
    return await scanBefore(asset, deadline, checks)
  } catch {
    return MEDIA_UNSCANNED
  }
}

async function scanBefore (asset: {
  uri?: string
  base64?: string
  mimeType?: string
  size?: number
}, deadline: number, checks?: MediaChecks) {
  // Video needs frames pulled out of it, which needs a decoder this does not
  // have yet. Pictures are what actually get posted.
  const declared = asset.mimeType || ''
  if (declared.startsWith('video/') || declared === 'image/svg+xml') return MEDIA_UNSCANNED
  if ((asset.size ?? 0) > MAX_SCANNED_BYTES) return MEDIA_UNSCANNED
  if (scannerState === 'off' || scannerState === 'failed') return MEDIA_UNSCANNED

  // Within the deadline too. The decoder had no end of its own: a picture it
  // could not finish reading kept the check waiting before its timer started.
  const base64 = await settleWithin(shrinkForClassifier(asset), timeLeft(deadline), '')
  if (!base64) return MEDIA_UNSCANNED

  const id = String(++nextId)
  return await new Promise<string>((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      resolve(MEDIA_UNSCANNED)
    }, timeLeft(deadline))
    const request = JSON.stringify({ id, dataUrl: `data:image/jpeg;base64,${base64}` })
    pending.set(id, { resolve, timer, request, checks })
    if (scannerState === 'ready') post(request)
  })
}

// Files and bare bytes both go through the decoder. It turns anything the
// platform can open into one JPEG, so a HEIC is judged, not waved through,
// and shrinks it to the model's size before it crosses the bridge. P2PMD
// hands over whole photos as base64, and posting those at full size outlasted
// the scan timeout, so they went through unscanned. The JPEG as base64, or ''
// for anything it cannot open. It tidies up after itself even when the scan
// stopped waiting for it.
async function shrinkForClassifier (asset: { uri?: string, base64?: string }) {
  let scratch: File | null = null
  let jpegUri = ''
  try {
    let sourceUri = asset.uri || ''
    if (!sourceUri) {
      if (!asset.base64) return ''
      scratch = new File(Paths.cache, `nsfw-scan-${Date.now().toString(36)}-${++nextId}`)
      if (scratch.exists) scratch.delete()
      scratch.create()
      scratch.write(asset.base64, { encoding: 'base64' })
      sourceUri = scratch.uri
    }
    const rendered = await ImageManipulator.manipulate(sourceUri)
      .resize({ width: NSFW_INPUT_SIZE })
      .renderAsync()
    const jpeg = await rendered.saveAsync({ base64: true, compress: 0.9, format: SaveFormat.JPEG })
    jpegUri = jpeg.uri
    return jpeg.base64 || ''
  } catch {
    // Not something the platform can decode, so not something it can judge.
    return ''
  } finally {
    try { scratch?.delete() } catch {}
    // The manipulator always writes the JPEG to a file as well. For a picture
    // someone sent, that copy outlived the chat, Clear all P2P data included.
    try { if (jpegUri) new File(jpegUri).delete() } catch {}
  }
}

// All of them are .txt, which Metro already treats as an asset. Giving the
// weights their own extension would mean a resolver change, and a Metro that
// has not been restarted then fails to build rather than falling back.
// Copied out of the bundle into one folder so the page can pull them in with
// script tags. A file:// page cannot fetch its own siblings on iOS, and a
// six megabyte page handed over as a prop fails on Android, so this is what
// reaches both.
async function stageScannerFiles () {
  // Rebuilt from scratch every launch. Keeping whatever was already there
  // meant a truncated copy from an earlier build survived forever, and no
  // amount of fixing the classifier could take effect. Copying a few megabytes
  // file to file is cheap next to being silently broken.
  const folder = new Directory(Paths.cache, 'peersky-nsfw')
  if (folder.exists) folder.delete()
  folder.create()

  for (const [module, name] of [
    [require('../../assets/nsfw/nsfwjs.txt'), NSFW_LIBRARY_FILE],
    [require('../../assets/nsfw/model-data.txt'), NSFW_MODEL_FILE],
    [require('../../assets/nsfw/tf-core.txt'), SAFETY_CORE_FILE],
    [require('../../assets/nsfw/safety-model.txt'), SAFETY_SCRIPT_FILE],
    [require('../../assets/nsfw/safety-data.txt'), SAFETY_DATA_FILE]
  ] as Array<[number, string]>) {
    const asset = Asset.fromModule(module)
    await asset.downloadAsync()
    const source = new File(asset.localUri || asset.uri)
    const target = new File(folder, name)
    source.copy(target)
    if (!target.exists || (target.size ?? 0) < 1000) {
      throw new Error(`${name} did not stage (${target.size ?? 0} bytes)`)
    }
  }

  const page = new File(folder, NSFW_PAGE_FILE)
  page.create()
  page.write(buildNsfwScannerPage())
  return { folder: folder.uri, page: page.uri }
}

/**
 * Runs the same vendored models the desktop app uses, inside a hidden WebView:
 * nsfwjs for explicit pictures, the safety model for violent or graphic ones.
 * That avoids a native classifier: no extra runtime per ABI, no model
 * conversion, and one classifier to reason about across both platforms.
 *
 * Mounted once by the app shell. It registers itself as the upload gate's
 * scanner, so nothing else has to know it exists.
 */
export const NsfwScanner = memo(function NsfwScanner () {
  const [pageUri, setPageUri] = useState<string | null>(null)
  const [folderUri, setFolderUri] = useState<string | null>(null)
  // iOS ends a WebView's page process while the app is in the background, and
  // Android can lose its renderer. The view then stays blank and answered
  // nothing again, so every picture waited the whole timeout: pictures sent
  // in a room went out only after a 20 second wait, which looked like waiting
  // for the app to go to the background, since timers catch up when it comes
  // back. A new WebView loads the page again; scans waiting go to it once it
  // is ready.
  const [generation, setGeneration] = useState(0)
  const restart = useCallback(() => {
    scannerState = 'starting'
    setGeneration((value) => value + 1)
  }, [])

  useEffect(() => {
    let cancelled = false
    scannerState = 'starting'

    void stageScannerFiles()
      .then((staged) => {
        if (cancelled) return
        setFolderUri(staged.folder)
        setPageUri(staged.page)
      })
      .catch((error) => {
        // Without the model nothing can be judged. Uploads still work; they are
        // simply unscanned, which is what the gate already assumes.
        console.warn('[nsfw] could not stage the classifier:', error)
        scannerState = 'failed'
        settleAll(MEDIA_UNSCANNED)
      })

    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    setUploadScanner((asset: UploadAsset, checks?: MediaChecks) => scanMedia(asset, checks))
    return () => {
      setUploadScanner(null)
      scannerState = 'off'
      settleAll(MEDIA_UNSCANNED)
    }
  }, [])

  // A fresh object every render is a new source to the WebView, which reloads
  // the page and orphans any scan already in flight until it times out as
  // unscanned. The parent re-renders on every PeerChat change, so this matters.
  const source = useMemo(() => ({ uri: pageUri || '' }), [pageUri])

  if (!pageUri) return null

  return (
    <View pointerEvents='none' style={styles.hidden}>
      <WebView
        key={generation}
        androidLayerType='software'
        originWhitelist={['*']}
        allowFileAccess
        allowFileAccessFromFileURLs
        allowingReadAccessToURL={folderUri || undefined}
        onMessage={(event) => {
          let message: {
            id?: string
            predictions?: unknown
            // The safety model's scores for a picture, or whether it started
            // at all on the ready message.
            safety?: Record<string, number> | boolean | null
            error?: string
            ready?: boolean
            safetyError?: string
          }
          try {
            message = JSON.parse(event.nativeEvent.data)
          } catch {
            return
          }

          // Without this the classifier failing to start looks exactly like a
          // clean picture: silence, and every upload waved through.
          if (message.ready !== undefined) {
            if (message.ready) {
              console.log('[nsfw] classifier ready')
              // Explicit pictures are still caught without it.
              if (message.safety === false) console.warn('[nsfw] violent or graphic check failed to start:', message.safetyError)
              scannerState = 'ready'
              for (const entry of pending.values()) post(entry.request)
            } else {
              console.warn('[nsfw] classifier failed to start:', message.error)
              scannerState = 'failed'
              settleAll(MEDIA_UNSCANNED)
            }
            return
          }

          if (!message.id) return
          // A classifier that could not read the picture has not cleared it.
          settle(message.id, message.error
            ? MEDIA_UNSCANNED
            : mediaVerdict(message.predictions, typeof message.safety === 'object' ? message.safety : null, pending.get(message.id)?.checks))
        }}
        onError={(event) => {
          console.warn('[nsfw] classifier page failed:', event.nativeEvent.description)
        }}
        onContentProcessDidTerminate={restart}
        onRenderProcessGone={restart}
        ref={(instance) => { liveWebView = instance }}
        source={source}
      />
    </View>
  )
})

const styles = StyleSheet.create({
  // Off screen rather than display:none, so the WebView still runs. A hidden
  // WebView is paused on both platforms and would never answer.
  hidden: { height: 1, left: -10_000, opacity: 0, position: 'absolute', top: -10_000, width: 1 }
})
