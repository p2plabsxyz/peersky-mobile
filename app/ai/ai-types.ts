// What app/settings/ai-state.mjs and app/ai/ai-chat.mjs hand the screens.

export type AIModelName = { id: string, name: string, alias: string }

export type AIDevice = {
  id: string
  name: string
  // Reached over the local network rather than the internet.
  lan: boolean
  // A phone. One with a model downloaded can lend it to the others too.
  phone: boolean
  // It runs peer-llm itself, such as the command in a terminal.
  peerLlm: boolean
  // Runs chats for the other devices. A computer with models may not:
  // lending turned off, or a laptop on battery.
  lending: boolean
  models: AIModelName[]
  // Met in the mesh before, and not reachable now.
  offline?: boolean
  // The phone's meshes it shares, when the backend says.
  meshes?: string[]
  // The person's word on it, kept on this phone only.
  mark?: AIDeviceMark | null
}

export type AIDeviceMark = 'prefer' | 'never'

// A device list as searched now (ai-state.mjs aiListView): the rows shown,
// whether it is long enough for a search box, and how many more there are.
export type AIListView<T> = { rows: T[], long: boolean, query: boolean, total: number, found: number, more: number }

// A stranger's device on the public mesh, by its key: no name. One marked
// here that is not connected now is offline.
export type AIStranger = {
  id: string
  lending: boolean
  models: AIModelName[]
  // Its score as it stands, 0 to 100, as this phone has it.
  score: number | null
  mark: AIDeviceMark | null
  offline?: boolean
}

export type AIModel = {
  id: string
  name: string
  alias: string
  quant: string
  bytes: number
  // On this phone.
  local: boolean
  // The devices that have it.
  devices: Array<{ id: string, name: string }>
}

// A model this phone can download, has, or is downloading.
export type AIPhoneModel = {
  id: string
  name: string
  quant: string
  bytes: number
  fits: boolean
  recommended: boolean
  downloaded: boolean
  download: { state: 'downloading' | 'checking' | 'failed', received: number, total: number, error: string } | null
  // Found on Hugging Face rather than recommended: the repo, else ''.
  repo: string
}

export type AIPhoneSettings = {
  lend: boolean
  onlyCharging: boolean
  publicUse: boolean
  publicServe: boolean
  // AI Chat and P2PMD keep prompts and answers (ai-memory.mjs).
  memory: boolean
  // Share memory with my meshes: the person's other devices may read it.
  shareMemory: boolean
  // AI Chat's globe: search the web first.
  web: boolean
  // The model AI Chat starts new chats with, '' for Automatic.
  model: string
}

// This phone's own part: whether it runs models, which, and whether it lends.
export type AILocal = {
  engine: boolean
  // The memory the phone may give a model now.
  budget: number
  models: AIPhoneModel[]
  lending: boolean
  reason: string
  settings: Omit<AIPhoneSettings, 'memory' | 'model' | 'web'>
}

export type AIMesh = { id: string, name: string }

// A mesh this phone left, to join again without a code.
export type AILeftMesh = { id: string, name: string, leftAt: number }

export type AIStatus = {
  ok: boolean
  code: string
  enabled: boolean
  meshes: AIMesh[]
  devices: AIDevice[]
  strangers: AIStranger[]
  // How many devices this phone sees on the public mesh now, and how many
  // of them lend models.
  publicMesh: { connected: boolean, seen: number, lending: number }
  models: AIModel[]
  left: AILeftMesh[]
  local: AILocal
  // The mesh memory pool as this phone has it: the meshes, and their devices,
  // pool true for those that have it on now.
  memoryReaders: { meshes: AIMesh[], devices: Array<{ id: string, name: string, online: boolean, pool: boolean }> }
}

export type AIAvailability = 'loading' | 'error' | 'off' | 'no-mesh' | 'waiting' | 'not-lending' | 'never-used' | 'no-models' | 'ready'

export type AIRoute = {
  mode?: string
  executor?: string
  executorName?: string
  local?: boolean
  // A stranger's device on the public mesh ran it.
  public?: boolean
  stages?: unknown
  // The device reads a mixture of experts' experts from its disk.
  storage?: boolean
  served?: { mode?: string, stages?: unknown }
  // With Automatic, the model the mesh picked for the question and why.
  choice?: { model?: { name?: string, alias?: string } | null }
}

// A device that carried an answer on after the one running it stopped.
export type AIMove = { to: string, toName: string }

// A page the web search read, numbered as the answer cites it.
export type AISource = { n: number, url: string, host: string, title: string }

// AI Chat's web search before an answer (ai-chat.mjs shapeAISearch): the
// step it is on, and why it found nothing when it did not.
export type AISearch = {
  step: 'queries' | 'searching' | 'searched' | 'reading' | 'answering' | 'done'
  queries: string[]
  sources: AISource[]
  searched: boolean
  reason: '' | 'blocked' | 'offline' | 'no-results'
  version: number
  // Not searched with the globe off, though the answer may be out of date.
  stale?: true
  // Searched for places around the person, who has not said where they are.
  where?: true
}

export type AISplitDevice = {
  name: string
  layers: number
  modelBytes: number
}

export type AIMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
  reasoning: string
  status: 'waiting' | 'streaming' | 'done' | 'stopped' | 'error'
  route: AIRoute | null
  // The name of the model that answers, once the backend or its route says.
  model: string
  recovered: AIMove[]
  // A split answer: the layers each device ran and its part of the model.
  split?: AISplitDevice[]
  // The backend's code when an answer failed, put into words on screen, and
  // why there was no route when it says.
  error: string
  reason: string
  // A device that has a model but lends nothing now, and why, when that is
  // why there was no route.
  device?: string
  why?: string
  // How a finished answer ended: 'stop', 'length' at the model's limit, or
  // 'repeat' when AI Chat stopped it for writing the same thing over and over.
  finish: string
  search: AISearch | null
  // A small map of the place a question was about, when there is one.
  map?: AIMap | null
  // A question for a picture or audio, which a text model cannot make:
  // answered by PeerSky, not sent to the model.
  generate?: '' | 'image' | 'audio'
  // The person's other devices whose memory went with the question.
  memoryFrom?: string[]
  // It stayed on the person's own devices, and so does the rest of its chat.
  own?: boolean
  // Why it waits before it starts, while it does (describeAIWait).
  waiting?: { reason: 'memory' | 'busy' | 'silent', why?: 'memory' | 'slots' | 'loading', devices?: Array<{ name: string, why?: string }> } | null
  // The links a site in it was published to (site.mjs siteRecord).
  site?: { links: Array<{ url: string, title: string }> } | null
  // An edited question's versions, each with what came after it, and the
  // one on screen (question-versions.mjs).
  versions?: Array<{ content: string, after: AIMessage[] }>
  version?: number
}

// A map beside an answer (backend/ai/maps.mjs): a window of width by
// height, the tiles placed in it as data addresses (some only partly in
// it), and the pin in its middle. query is what DuckDuckGo Maps opens.
// lat, lon and zoom, where a maps app opens it, when the place was found.
export type AIMap = {
  query: string
  place: string
  name: string
  lat?: number
  lon?: number
  zoom?: number
  width: number
  height: number
  pin: { left: number, top: number }
  // None when the map did not load (failed), or in an older saved chat,
  // which keeps the place without its pictures: the place and the link
  // still show.
  tiles: Array<{ left: number, top: number, data: string }>
  failed?: boolean
}

export type AIRpcReply = {
  ok?: boolean
  code?: string
  error?: unknown
  [key: string]: any
}

export type AICallRpc = (command: number, data?: object) => Promise<AIRpcReply>
