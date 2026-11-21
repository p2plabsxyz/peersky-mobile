import { requireOptionalNativeModule } from 'expo'

// What decides whether this phone runs models for the person's other
// devices: charging, Low Power Mode or Battery Saver, how hot it is, and how
// much memory the app may still take (modules/peersky-device-state). The
// backend makes the call (backend/ai/engine.mjs, lendingState).

export type AIDeviceState = {
  charging?: boolean
  battery?: string
  lowPower?: boolean
  thermal?: string
  available?: number
  total?: number
}

const native = requireOptionalNativeModule<{ getState(): Promise<AIDeviceState> }>('PeerSkyDeviceState')

/** The phone as it is now, or null in a build without the module. */
export async function readAIDeviceState (): Promise<AIDeviceState | null> {
  if (!native) return null
  try {
    const state = await native.getState()
    return state && typeof state === 'object' ? state : null
  } catch {
    return null
  }
}
