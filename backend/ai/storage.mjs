import { join } from 'node:path'
import { canSeal, readSealedJson, writeSealedJson } from '../hyper/sealed-file.mjs'

// Where the phone's AI mesh keeps what it must remember, under Documents/
// ai-mesh: this phone's node keys (identity), the meshes it joined with their
// secrets (meshes), how other devices answered (reputation), and the devices
// of its meshes it has met, so one not reachable now shows as offline
// (devices), the meshes it left with their secrets, to join again without
// a code (left), and the devices the person set to Prefer or Never use
// (marks). Whoever has
// a mesh secret can join that mesh, so each file is locked with the local
// seal key (hyper/sealed-file.mjs). Nothing else is written here: chats stay
// in memory. Backups leave the folder out (backup/phone-backup.mjs lists what
// they take), so a restored phone joins its meshes again with their codes.
export const AI_MESH_FOLDER = 'ai-mesh'
export const AI_MESH_FILES = Object.freeze(['identity', 'meshes', 'reputation', 'devices', 'left', 'marks'])

/** The storage a Mesh takes: get(name) and put(name, value). */
export function createSealedMeshStorage (folder) {
  const pathFor = (name) => (AI_MESH_FILES.includes(name) ? join(folder, `${name}.json`) : '')
  return {
    async get (name) {
      const filePath = pathFor(name)
      if (!filePath) return null
      let read
      try {
        read = readSealedJson(filePath)
      } catch (error) {
        // Not JSON at all: what it held is gone either way, and the mesh
        // makes it again. One locked with a key this phone cannot give now
        // stops the start instead, so nothing is written over it.
        if (error instanceof SyntaxError) return null
        throw error
      }
      // Written while the phone had no key, and locked now that it has one:
      // the node keys are written once, so nothing else would lock them.
      if (read && !read.sealed && canSeal()) {
        try {
          writeSealedJson(filePath, read.value)
        } catch {}
      }
      return read?.value ?? null
    },
    async put (name, value) {
      const filePath = pathFor(name)
      if (filePath) writeSealedJson(filePath, value)
    }
  }
}
