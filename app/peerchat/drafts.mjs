// What Save has not stored yet in PeerChat settings and Edit room, so
// closing either another way can ask first, and the picture picked there.

export function profileDraftChanged (profile, draft) {
  return profile?.username !== draft.name.trim() ||
    (profile?.bio || '') !== draft.bio.trim() ||
    (profile?.avatar || null) !== draft.avatar ||
    (profile?.linkPreview !== false) !== draft.linkPreview
}

export function roomDraftChanged (saved, draft) {
  if (!saved || !draft) return false
  if (saved.name.trim() !== draft.name.trim() || saved.bio.trim() !== draft.bio.trim() || saved.link.trim() !== draft.link.trim()) return true
  if (saved.avatar !== draft.avatar || saved.spamRateLimit !== draft.spamRateLimit) return true
  return Object.keys({ ...saved.checks, ...draft.checks }).some((key) => !!saved.checks[key] !== !!draft.checks[key])
}

// A picture on its way into a draft: picked, shown, then made smaller to
// send. Only the last one counts, and only until it is dropped, so one that
// was discarded never comes in late.
export function createPicturePick () {
  let coming = null
  return {
    coming: () => coming !== null,
    drop () { coming = null },
    async run ({ choose, makeSmaller, current, onChange }) {
      const mine = coming = {}
      const show = (avatar) => { if (coming === mine) onChange(avatar) }
      try {
        const uri = await choose()
        if (!uri) return
        show(uri)
        show(await makeSmaller(uri))
      } catch (cause) {
        if (coming !== mine) return
        onChange(current)
        throw cause
      } finally {
        if (coming === mine) coming = null
      }
    }
  }
}
