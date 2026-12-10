// The files AI Chat's agents are kept in, under Documents, each locked with
// the chat key like the past chats (hyper/sealed-file.mjs). Only the backend
// reads and writes them (agent-store.mjs): the app's private-file calls do
// not serve them, so nothing reaches an agent but through RPC_AI_AGENT and
// its checks. Clear all P2P data leaves them, as it leaves the chats
// (hyper/p2p-reset.mjs), and Remove my data from this phone takes them with
// the rest; backups, transfers and device sync leave them out.

// The agents themselves, the names they gave the notes they made, and the
// notes P2PMD's Recent notes has not taken yet.
export const AGENTS_FILE = 'ai-agents.json'
// What the screen shows of each chat with an agent.
export const AGENT_CHATS_FILE = 'ai-agent-chats.json'
// Where a run got to, saved after each step, to go on from.
export const AGENT_RUNS_FILE = 'ai-agent-runs.json'
// What each agent keeps from earlier chats, when its memory is on.
export const AGENT_MEMORY_FILE = 'ai-agent-memory.json'
// The text of the files dropped on an agent.
export const AGENT_DROPPED_FILE = 'ai-agent-files.json'

export const AGENT_FILES = Object.freeze([
  AGENTS_FILE,
  AGENT_CHATS_FILE,
  AGENT_RUNS_FILE,
  AGENT_MEMORY_FILE,
  AGENT_DROPPED_FILE
])
