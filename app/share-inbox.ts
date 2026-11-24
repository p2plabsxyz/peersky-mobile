import { requireOptionalNativeModule } from 'expo'

import { mergeSharedBatches, normalizeSharedBatch } from './peerchat/shared-files.mjs'

// Files other apps shared to PeerSky, for PeerChat's send screen. The native
// side is modules/peersky-share-inbox; app/peerchat/shared-files.mjs checks
// what it hands over.

export type SharedFile = {
  uri: string
  name: string
  size: number
  mimeType: string
}

export type SharedBatch = {
  // The copies' folders, one for each share taken together.
  ids: string[]
  files: SharedFile[]
  skipped: number
  tooBig: number
  failed: number
}

const inbox = requireOptionalNativeModule<{
  take: () => Promise<unknown>
  discard: (id: string) => void
  clearStaged: () => void
}>('PeerSkyShareInbox')

// What an earlier run copied in and never sent or cancelled goes before the
// first take, which is the first thing this run does with shared files.
let leftoversCleared = false
let taking: Promise<SharedBatch | null> = Promise.resolve(null)

/**
 * Whatever has been shared since the last look, copied into the app, or null.
 * One look at a time: the link that wakes the app and its coming to the front
 * both ask, and the second finds nothing left.
 */
export function takeSharedFiles (): Promise<SharedBatch | null> {
  taking = taking.catch(() => null).then(async () => {
    if (!inbox) return null
    if (!leftoversCleared) {
      leftoversCleared = true
      try {
        inbox.clearStaged()
      } catch (error) {
        console.warn('Unable to clear old shared files:', error)
      }
    }
    const raw = await inbox.take()
    return mergeSharedBatches((Array.isArray(raw) ? raw : []).map(normalizeSharedBatch)) as SharedBatch | null
  })
  return taking
}

function discard (id: string) {
  try {
    inbox?.discard(id)
  } catch (error) {
    console.warn('Unable to remove shared files:', error)
  }
}

/** Removes a share's copies, sent or not. */
export function discardSharedFiles (batch: SharedBatch | null | undefined) {
  for (const id of batch?.ids || []) discard(id)
}
