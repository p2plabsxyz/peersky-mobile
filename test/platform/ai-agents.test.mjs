import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'
import { AGENT_FIELDS, AGENT_ICONS, DEFAULT_AGENTS, normalizeAgent, stepText, writePreview } from '@p2plabs/peer-llm'
import {
  AGENT_EMOJI,
  AGENT_ICON_IDS,
  AGENT_LIMITS,
  AGENT_STYLE_KINDS,
  AGENT_SWITCHES,
  agentAbout,
  agentDriveItem,
  agentFromDraft,
  agentLinkFrom,
  agentPicture,
  agentStockWords,
  agentToolLines,
  describeAgentAsk,
  describeAgentError,
  describeAgentInviteError,
  describeAgentKnows,
  describeAgentModel,
  describeAgentSaveError,
  describeAgentStep,
  newAgentDraft
} from '../../app/ai/agent-words.mjs'
import { MAX_DROPPED_FILES } from '../../backend/ai/agent-store.mjs'

// The app's side of AI Chat's agents: the words for a step and an ask, what
// the editor saves, and who may reach the agents at all.

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')

describe('what the editor holds an agent to', () => {
  test('the same limits as the SDK checks an agent with', () => {
    assert.equal(AGENT_LIMITS.name, AGENT_FIELDS.name)
    assert.equal(AGENT_LIMITS.instructions, AGENT_FIELDS.instructions)
    assert.equal(AGENT_LIMITS.knows, AGENT_FIELDS.knows)
    assert.equal(AGENT_LIMITS.starters, AGENT_FIELDS.starters)
    assert.equal(AGENT_LIMITS.starter, AGENT_FIELDS.starter)
    assert.equal(AGENT_LIMITS.style, AGENT_FIELDS.style)
    assert.equal(AGENT_LIMITS.files, MAX_DROPPED_FILES)
    // Every icon the phone offers is one the SDK takes, and one from a
    // computer that the phone has no app for shows as AI Chat's.
    for (const id of AGENT_ICON_IDS) assert.ok(AGENT_ICONS.includes(id), id)
    assert.deepEqual(agentPicture('icon:wiki'), { icon: 'ai-chat', emoji: '' })
    assert.deepEqual(agentPicture('icon:p2pmd'), { icon: 'p2pmd', emoji: '' })
    assert.deepEqual(agentPicture('📚'), { icon: '', emoji: '📚' })
    assert.deepEqual(agentPicture(undefined), { icon: 'ai-chat', emoji: '' })
    assert.deepEqual([...AGENT_SWITCHES], Object.keys(normalizeAgent({ name: 'A' }).tools))
    assert.deepEqual([...AGENT_STYLE_KINDS], ['none', 'short', 'detailed', 'table', 'custom'])
  })

  test('a new agent, and one with every field typed, are agents the SDK takes as they are', () => {
    const empty = agentFromDraft({ ...newAgentDraft(), name: '  Helper ' })
    assert.deepEqual(normalizeAgent(empty), { ...empty, ownNotes: [] })
    assert.deepEqual([empty.name, empty.picture, empty.ask.writeNotes, empty.model.kind, empty.memory], ['Helper', '🤖', 'ask', 'auto', true])
    // Every picture offered is one the SDK takes as an agent's picture.
    for (const picture of AGENT_EMOJI) assert.equal(normalizeAgent({ name: 'A', picture }).picture, picture)
    const full = agentFromDraft({
      id: 'a-1',
      name: 'Trip planner',
      picture: ' 🧭 ',
      instructions: 'Plan my trips.',
      knows: [{ kind: 'note', name: 'Trips' }, { kind: 'link', url: 'https://example.com/guide' }],
      tools: { webSearch: true, readPages: 'yes', readNotes: true, writeNotes: true, openTabs: false },
      ask: { writeNotes: 'own' },
      model: { kind: 'name', name: 'qwen3.5-4b' },
      memory: false,
      starters: ['  Plan a   weekend ', '', 'What should I pack?', 'a', 'b', 'c'],
      style: { kind: 'custom', text: ' Always end with a checklist ' }
    })
    assert.deepEqual(normalizeAgent(full), { ...full, ownNotes: [] })
    assert.deepEqual(full.tools, { webSearch: true, readPages: false, readNotes: true, writeNotes: true, openTabs: false })
    assert.deepEqual(full.starters, ['Plan a weekend', 'What should I pack?', 'a', 'b'])
    assert.deepEqual(full.style, { kind: 'custom', text: 'Always end with a checklist' })
    // "Don't ask" means nothing without the switch it is under.
    assert.equal(agentFromDraft({ ...full, tools: { writeNotes: false } }).ask.writeNotes, 'ask')
    assert.deepEqual(agentFromDraft({ ...full, style: { kind: 'custom', text: '  ' } }).style, { kind: 'none', text: '' })
    assert.deepEqual(agentFromDraft({ ...full, model: { kind: 'device' } }).model, { kind: 'device' })
    assert.deepEqual(agentFromDraft({ ...full, model: { kind: 'name', name: '' } }).model, { kind: 'auto' })
  })

  test('a link is a public web address, typed with or without https', () => {
    assert.equal(agentLinkFrom('example.com/guide'), 'https://example.com/guide')
    assert.equal(agentLinkFrom(' http://example.org/a?b=1 '), 'http://example.org/a?b=1')
    for (const bad of ['', '   ', 'two words.com', 'javascript:alert(1)', 'file:///etc/passwd', 'hyper://abc/', 'localhost', 'https://user:pw@example.com/', 'x'.repeat(2100) + '.com', 5, null]) {
      assert.equal(agentLinkFrom(bad), '', String(bad).slice(0, 30))
    }
    // What it lets through, the SDK takes as a link.
    assert.equal(normalizeAgent({ name: 'A', knows: [{ kind: 'link', url: agentLinkFrom('example.com/guide') }] }).knows.length, 1)
  })

  test('a file or folder from Hyperdrive is given by its drive and path', () => {
    const key = 'k'.repeat(52)
    assert.deepEqual(agentDriveItem({ url: `hyper://${key}/plans/a%20b.md`, name: 'a b.md', type: 'file' }), { kind: 'drive', drive: key, name: 'a b.md', path: '/plans/a b.md' })
    assert.deepEqual(agentDriveItem({ url: `hyper://${key}/plans`, name: 'plans', type: 'directory' }), { kind: 'drive', drive: key, name: 'plans', path: '/plans/' })
    assert.deepEqual(agentDriveItem({ url: `hyper://${key}/`, name: '', type: 'directory' }), { kind: 'drive', drive: key, name: key.slice(0, 12), path: '/' })
    for (const bad of [null, {}, { url: 'https://example.com/' }, { url: 'hyper://short/a' }, { url: `hyper://${key}/%E0%A4%A` }]) assert.equal(agentDriveItem(bad), null)
    const agent = normalizeAgent({ name: 'A', knows: [agentDriveItem({ url: `hyper://${key}/plans`, name: 'plans', type: 'directory' })] })
    assert.deepEqual(agent.knows, [{ kind: 'drive', drive: key, name: 'plans', path: '/plans/' }])
    assert.deepEqual(describeAgentKnows(agent.knows[0]), { kind: 'drive', title: 'plans', detail: '/plans/' })
    assert.deepEqual(describeAgentKnows({ kind: 'note', name: 'Reading' }), { kind: 'note', title: 'Reading', detail: '' })
  })

  test('the two agents PeerSky comes with have their words by the SDK\'s ids', () => {
    const words = agentStockWords()
    assert.deepEqual(Object.keys(words), DEFAULT_AGENTS.map((agent) => agent.id))
    for (const stock of DEFAULT_AGENTS) {
      // In English they are the SDK's own text, so both apps start the same.
      assert.deepEqual(words[stock.id], { name: stock.name, instructions: stock.instructions, starters: stock.starters })
    }
    assert.match(agentAbout({ stock: 'researcher', about: 'x' }), /^Finds things on the web/)
    assert.match(agentAbout({ stock: 'notes-helper', about: 'x' }), /^Reads and edits your notes/)
    assert.equal(agentAbout({ stock: '', about: 'Keeps my reading list.' }), 'Keeps my reading list.')
  })
})

describe('a step in plain words', () => {
  // The backend sends the SDK's kind and parts (stepText): the app's words
  // for each, as both apps say them.
  const step = (tool, status, args, preview) => ({ ...stepText({ tool, status, args, preview }), ...(preview?.mode ? { mode: preview.mode } : {}) })

  test('what it does, did and could not do', () => {
    assert.equal(describeAgentStep(step('web_search', 'running', { query: 'tide tables' })), 'Searching for tide tables')
    assert.equal(describeAgentStep(step('web_search', 'done', { query: 'tide tables' })), 'Searched for tide tables')
    assert.equal(describeAgentStep(step('web_search', 'failed', { query: 'tide tables' })), 'Could not search for tide tables')
    assert.equal(describeAgentStep(step('list_notes', 'failed', {})), 'Could not look at your notes')
    assert.equal(describeAgentStep(step('read_page', 'running', { url: 'https://www.example.com/a' })), 'Reading example.com')
    assert.equal(describeAgentStep(step('read_page', 'done', { url: 'https://example.com/a' })), 'Read example.com')
    assert.equal(describeAgentStep(step('read_page', 'failed', { url: 'https://example.com/a' })), 'Could not read example.com')
    assert.equal(describeAgentStep(step('list_notes', 'running', {})), 'Looking at your notes')
    assert.equal(describeAgentStep(step('list_notes', 'done', {})), 'Looked at your notes')
    assert.equal(describeAgentStep(step('read_note', 'running', { name: 'Reading' })), 'Reading the note Reading')
    assert.equal(describeAgentStep(step('read_note', 'done', { name: 'Reading' })), 'Read the note Reading')
    assert.equal(describeAgentStep(step('read_note', 'failed', { name: 'Reading' })), 'No note named Reading')
    assert.equal(describeAgentStep(step('read_drive_file', 'running', { drive: 'Docs', path: '/a.md' })), 'Reading /a.md')
    assert.equal(describeAgentStep(step('read_drive_file', 'done', { drive: 'Docs', path: '/a.md' })), 'Read /a.md')
    assert.equal(describeAgentStep(step('read_drive_file', 'failed', { drive: 'Docs', path: '/a.md' })), 'Could not read /a.md')
    // A call that never reached its tool: bad arguments, no such tool.
    for (const tool of ['read_drive_file', 'web_search', 'append_note', 'made_up_tool']) assert.equal(describeAgentStep(step(tool, 'refused', {})), 'A step could not run')
  })

  test('what it wants to do, in the words of the change itself', () => {
    const preview = (tool, args, existing) => writePreview(tool, args, { existing, name: args.name })
    const add = { name: 'Reading', text: 'a\nb\nc' }
    assert.equal(describeAgentStep(step('append_note', 'asking', add, preview('append_note', add, 'x'))), 'Wants to add 3 lines to Reading')
    assert.equal(describeAgentStep(step('append_note', 'running', add, preview('append_note', add, 'x'))), 'Adding 3 lines to Reading')
    assert.equal(describeAgentStep(step('append_note', 'done', add, preview('append_note', add, 'x'))), 'Added 3 lines to Reading')
    const one = { name: 'Reading', text: 'a' }
    assert.equal(describeAgentStep(step('append_note', 'asking', one, preview('append_note', one, 'x'))), 'Wants to add a line to Reading')
    assert.equal(describeAgentStep(step('append_note', 'done', one, preview('append_note', one, 'x'))), 'Added a line to Reading')
    // A note that is not there yet is made, whichever tool asked.
    assert.equal(describeAgentStep(step('append_note', 'asking', add, preview('append_note', add, null))), 'Wants to make the note Reading')
    assert.equal(describeAgentStep(step('write_note', 'running', add, preview('write_note', add, null))), 'Making the note Reading')
    assert.equal(describeAgentStep(step('write_note', 'done', add, preview('write_note', add, null))), 'Made the note Reading')
    // A replace is never worded as an add.
    assert.equal(describeAgentStep(step('write_note', 'asking', add, preview('write_note', add, 'old'))), 'Wants to replace the note Reading')
    assert.equal(describeAgentStep(step('write_note', 'running', add, preview('write_note', add, 'old'))), 'Replacing the note Reading')
    assert.equal(describeAgentStep(step('write_note', 'done', add, preview('write_note', add, 'old'))), 'Replaced the note Reading')
    assert.equal(describeAgentStep(step('write_note', 'failed', add, preview('write_note', add, 'old'))), 'Could not change the note Reading')
    const tab = writePreview('open_tab', { url: 'https://example.com/a?b=c' })
    assert.equal(describeAgentStep(step('open_tab', 'asking', { url: tab.url }, tab)), 'Wants to open example.com')
    assert.equal(describeAgentStep(step('open_tab', 'running', { url: tab.url }, tab)), 'Opening example.com')
    assert.equal(describeAgentStep(step('open_tab', 'done', { url: tab.url }, tab)), 'Opened example.com')
    assert.equal(describeAgentStep(step('open_tab', 'failed', { url: tab.url }, tab)), 'Could not open example.com')
    assert.equal(describeAgentStep(step('read_page', 'asking', { url: 'https://example.org/x' }, writePreview('read_page', { url: 'https://example.org/x' }))), 'Wants to read example.org')
    // A write that ran by "Don't ask for notes it made" says it was not asked.
    assert.equal(describeAgentStep({ ...step('append_note', 'done', add, preview('append_note', add, 'x')), unasked: true }), 'Added 3 lines to Reading · Not asked')
    assert.equal(describeAgentStep({ ...step('append_note', 'failed', add, preview('append_note', add, 'x')), unasked: true }), describeAgentStep(step('append_note', 'failed', add, preview('append_note', add, 'x'))))
    // What the person said no to keeps its line, with the no after it.
    assert.equal(describeAgentStep(step('append_note', 'denied', add, preview('append_note', add, 'x'))), 'Wants to add 3 lines to Reading · You said no')
    assert.equal(describeAgentStep(step('write_note', 'denied', add, preview('write_note', add, 'old'))), 'Wants to replace the note Reading · You said no')
    assert.equal(describeAgentStep(step('open_tab', 'denied', { url: tab.url }, tab)), 'Wants to open example.com · You said no')
    assert.equal(describeAgentStep(step('read_page', 'denied', { url: 'https://example.org/x' }, writePreview('read_page', { url: 'https://example.org/x' }))), 'Wants to read example.org · You said no')
  })
})

describe('the ask before a write', () => {
  test('shows the SDK\'s preview: the note, what happens to it, and all of the text', () => {
    const text = 'Hyperion\nA pilgrimage'
    const made = describeAgentAsk({ tool: 'write_note', again: false, preview: writePreview('write_note', { name: 'Reading', text }, { existing: null }) })
    assert.deepEqual(made, { title: 'Make the note Reading?', detail: '', warning: '', again: '', body: text, address: false })
    const added = describeAgentAsk({ tool: 'append_note', again: false, preview: writePreview('append_note', { name: 'reading', text }, { existing: 'Dune', name: 'Reading' }) })
    assert.deepEqual(added, { title: 'Add 2 lines to Reading?', detail: '', warning: '', again: '', body: text, address: false })
    assert.equal(describeAgentAsk({ preview: writePreview('append_note', { name: 'Reading', text: 'x' }, { existing: 'Dune' }) }).title, 'Add a line to Reading?')
    // A replace says so, with both line counts, so it is not taken for an add.
    const replaced = describeAgentAsk({ tool: 'write_note', again: false, preview: writePreview('write_note', { name: 'Reading', text }, { existing: 'a\nb\nc\nd\ne' }) })
    assert.deepEqual(replaced, { title: 'Replace the note Reading?', detail: 'It has 5 lines now and will have 2.', warning: 'This replaces everything in the note.', again: '', body: text, address: false })
    assert.equal(describeAgentAsk({ preview: writePreview('write_note', { name: 'Reading', text }, { existing: 'one line' }) }).detail, 'It has 1 line now and will have 2.')
  })

  test('shows the whole address for a tab and for a page nobody gave it', () => {
    const url = 'https://evil.example.com/collect?d=everything+it+read&more=' + 'x'.repeat(300)
    const tab = describeAgentAsk({ tool: 'open_tab', again: false, preview: writePreview('open_tab', { url }) })
    assert.deepEqual(tab, { title: 'Open this in a new tab?', detail: '', warning: '', again: '', body: url, address: true })
    const page = describeAgentAsk({ tool: 'read_page', again: false, preview: writePreview('read_page', { url }) })
    assert.deepEqual(page, { title: 'Read this page?', detail: 'The address did not come from you or from a page it read.', warning: '', again: '', body: url, address: true })
  })

  test('says when it may have happened already, and never hides a change it does not know', () => {
    const again = describeAgentAsk({ tool: 'append_note', again: true, preview: writePreview('append_note', { name: 'Reading', text: 'x' }, { existing: 'Dune' }) })
    assert.equal(again.again, 'It may have done this already before PeerSky closed. Do it again?')
    const other = describeAgentAsk({ tool: 'future_tool', again: false, preview: { kind: 'tool', tool: 'future_tool', args: { a: 1 } } })
    assert.equal(other.title, 'Allow this?')
    assert.match(other.body, /"future_tool"/)
    assert.equal(describeAgentAsk(null).title, 'Allow this?')
  })
})

describe('the notes about the model, and why something was refused', () => {
  test('says when only a small model, or none, can use tools', () => {
    assert.equal(describeAgentModel({ ok: true, name: 'Qwen3.5 4B', weak: false, local: false }), '')
    assert.equal(describeAgentModel({ ok: true, name: 'Qwen3.5 0.8B', weak: true, local: true }), 'Only a small model is available. This agent may not work well.')
    assert.equal(describeAgentModel({ ok: false, reason: 'no-model', local: false }), 'No model in your mesh can use tools. Add a bigger one in Settings.')
    assert.equal(describeAgentModel({ ok: false, reason: 'no-model', local: true }), 'This device has no model that can use tools.')
    assert.equal(describeAgentModel({ ok: false, reason: 'unknown-model', local: false }), 'That model is not on your devices now. Choose another one.')
    assert.equal(describeAgentModel(null), '')
    assert.equal(describeAgentError('ERR_NO_ROUTE', 'no-model', { why: 'local' }), 'This device has no model that can use tools.')
    assert.equal(describeAgentError('ERR_NO_ROUTE', 'no-model', {}), 'No model in your mesh can use tools. Add a bigger one in Settings.')
    for (const code of ['ERR_NOT_AGENT_ROUTE', 'ERR_PUBLIC_ROUTE']) assert.equal(describeAgentError(code), 'This agent stopped: the answer was not kept on your own devices.')
    assert.equal(describeAgentError('ERR_NOT_LOCAL'), 'This agent runs on this device only, and this device could not run it now.')
    assert.equal(describeAgentError('ERR_CLOSED'), 'PeerSky left the screen, so the agent stopped.')
    assert.equal(describeAgentError('ERR_AI_DISABLED'), 'Turn on AI in Settings first.')
  })

  test('says which field of an agent is wrong, and what is wrong with an invite', () => {
    assert.equal(describeAgentSaveError({ code: 'ERR_BAD_AGENT', field: 'name', reason: 'missing' }), 'Give the agent a name.')
    assert.equal(describeAgentSaveError({ code: 'ERR_BAD_AGENT', field: 'name', reason: 'too-long' }), 'That name is too long.')
    assert.equal(describeAgentSaveError({ code: 'ERR_BAD_AGENT', field: 'picture', reason: 'bad-item' }), 'The picture must be one emoji or an icon.')
    assert.match(describeAgentSaveError({ code: 'ERR_BAD_AGENT', field: 'knows', reason: 'bad-item' }), /public web address/)
    assert.equal(describeAgentSaveError({ code: 'ERR_BAD_AGENT', field: 'instructions', reason: 'too-long' }), 'That is too long.')
    assert.match(describeAgentSaveError({ code: 'ERR_TOO_MANY_AGENTS' }), /Delete one first/)
    assert.equal(describeAgentInviteError({ code: 'ERR_BAD_INVITE', reason: 'not-invite' }), 'This is not an agent invite.')
    assert.equal(describeAgentInviteError({ code: 'ERR_BAD_INVITE', reason: 'cut' }), 'This invite is cut or too long.')
    assert.deepEqual(agentToolLines({ webSearch: true, readPages: false, readNotes: true, writeNotes: true, openTabs: false }), ['Search the web', 'Read your notes', 'Write your notes'])
    assert.deepEqual(agentToolLines({}), [])
  })
})

describe('who may reach the agents', () => {
  // The backend takes RPC_AI_AGENT from the app alone, over its own IPC. In
  // the app, one file sends it, and only the agent screens and Settings >
  // Local AI use that file. Fails if a page bridge, a link handler or the
  // share sheet is given a way in.
  test('only the app\'s own agent screens send the command', async () => {
    const files = []
    async function walk (dir) {
      for (const entry of await readdir(new URL(`../../${dir}/`, import.meta.url), { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`
        if (entry.isDirectory()) {
          if (entry.name !== 'vendor' && entry.name !== 'i18n') await walk(path)
        } else if (/\.(mjs|ts|tsx|js)$/.test(entry.name) && entry.name !== 'app.bundle.mjs') {
          files.push(path)
        }
      }
    }
    await walk('app')
    const naming = []
    const using = []
    for (const path of files) {
      const source = await read(path)
      if (/\bRPC_AI_AGENT\b/.test(source)) naming.push(path)
      // Only what calls it counts: a file that takes its types sends nothing.
      if (/from '(?:\.\.?\/)+(?:ai\/)?agents-client'/.test(source) && /\bagentCall\b/.test(source)) using.push(path)
    }
    assert.deepEqual(naming, ['app/ai/agents-client.ts'])
    assert.deepEqual(using.sort(), ['app/ai/AIChatScreen.tsx', 'app/ai/AgentChat.tsx', 'app/ai/AgentEditor.tsx', 'app/ai/AgentList.tsx', 'app/settings/AI.tsx'])
    // And nothing sends it by its number.
    for (const path of files) {
      if (path === 'app/ai/agents-client.ts') continue
      assert.doesNotMatch(await read(path), /call(?:Backend|Rpc)?\(\s*108\b/, path)
    }
  })

  test('no page, link, share or intent path knows of agents', async () => {
    for (const path of [
      'app/ai/llm-page-host.ts', 'app/llm-bridge.mjs', 'app/hyper-bridge-host.mjs', 'app/hyper-bridge.mjs', 'app/ai/p2pmd-ai.ts',
      'app/ai/ai-page-chats.ts', 'app/incoming-links.ts', 'app/incoming-url-queue.mjs', 'app/+native-intent.ts', 'app/share.ts',
      'backend/p2pmd/server.mjs', 'backend/hyper/fetch.mjs', 'backend/hyper/page-access.mjs'
    ]) {
      const source = await read(path)
      assert.doesNotMatch(source, /RPC_AI_AGENT|RPC_APP_AI_AGENT|agents-client|agent-host|runAIAgent|aiagent1/, path)
    }
    // The backend reaches the handler from its RPC router alone.
    const router = await read('backend/rpc/router.mjs')
    assert.match(router, /if \(req\.command === RPC_AI_AGENT\) \{\s+replyJson\(req, await runAIAgent\(parseJsonMessage\(req\.data\)\)\)/)
    // An invite is only ever pasted or typed into the sheet: the screen
    // takes none from a link it was opened with.
    const screen = await read('app/ai/AIChatScreen.tsx')
    assert.doesNotMatch(screen, /read-invite|add-invite/)
    const list = await read('app/ai/AgentList.tsx')
    assert.match(list, /agentCall\(call, 'add-invite', \{ text \}\)/)
    assert.doesNotMatch(list, /Linking|useURL|getInitialURL/)
  })

  test('the app opens a tab for an agent only for an address a tab may have', async () => {
    const host = await read('app/ai/agent-host.ts')
    assert.match(host, /if \(payload\.op !== 'open-tab' \|\| !isAgentTabUrl\(payload\.url\) \|\| !opener\) return \{ ok: false, code: 'ERR_BAD_REQUEST' \}/)
    // And reads a PDF for one only by the name the backend gave the file.
    assert.match(host, /const PDF_NAME = \/\^\[0-9a-f\]\{32\}\\\.pdf\$\//)
    assert.match(host, /if \(typeof file !== 'string' \|\| !PDF_NAME\.test\(file\) \|\| !voiceNative\) return \{ ok: false, code: 'ERR_BAD_REQUEST' \}/)
    const pattern = /\/\^\(https\?\|hyper\):\\\/\\\/\[\^\\s\/\?#\]\+\/i/
    assert.match(host, pattern)
    const allowed = /^(https?|hyper):\/\/[^\s/?#]+/i
    for (const url of ['https://example.com/a', 'http://example.org', 'hyper://abc/def']) assert.equal(allowed.test(url), true, url)
    for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'peersky://settings', 'data:text/html,x', ' https://example.com', 'about:blank', 'intent://x']) assert.equal(allowed.test(url), false, url)
    // Behind the chat, so the agent goes on.
    const index = await read('app/index.tsx')
    const open = index.slice(index.indexOf('function openAgentTab'), index.indexOf('const openAgentTabRef'))
    assert.match(open, /if \(!isAgentTabUrl\(targetUrl\)\) return false/)
    assert.match(open, /addBackgroundBrowserTabState\(/)
  })
})

describe('the agent\'s chat screen', () => {
  test('only its two buttons answer an ask, and only Allow says yes', async () => {
    const parts = await read('app/ai/AgentParts.tsx')
    const sheet = parts.slice(parts.indexOf('export function AgentAskSheet'))
    // The back button is Don't allow, and nothing else closes it.
    assert.match(sheet, /onRequestClose=\{\(\) => onAnswer\(false\)\}/)
    assert.equal((sheet.match(/onAnswer\(true\)/g) || []).length, 1)
    assert.match(sheet, /onPress=\{\(\) => onAnswer\(true\)\}\s+>\s+<Text style=\{\[styles\.askButtonText, styles\.askAllowText\]\}>\{t\('Allow'\)\}<\/Text>/)
    assert.match(sheet, /onPress=\{\(\) => onAnswer\(false\)\}\s+>\s+<Text style=\{\[styles\.askButtonText, \{ color: colors\.text \}\]\}>\{t\('Don\\'t allow'\)\}<\/Text>/)
    // A tap outside the sheet does nothing: the backdrop is no button.
    assert.match(sheet, /<View style=\{styles\.askBackdrop\} \/>/)
    // All of the text, to scroll through and select.
    assert.match(sheet, /<ScrollView style=\{\[styles\.askBox,[^\n]+\n[^\n]+\n\s+<Text selectable=\{Platform\.OS === 'ios'\} [^\n]+\{said\.body\}<\/Text>/)
    const chat = await read('app/ai/AgentChat.tsx')
    assert.match(chat, /void agentCall\(call, 'answer', \{ runId: run\.runId, askId: pending\.id, allow \}\)/)
    assert.equal((chat.match(/agentCall\([^)]*'answer'/g) || []).length, 1)
  })

  test('the list of chats: agents above Past chats, and a search shows past chats alone', async () => {
    const screen = await read('app/ai/AIChatScreen.tsx')
    const list = screen.slice(screen.indexOf('const chatList = ('), screen.indexOf('const agentSheets = ('))
    // One sheet, in this order: the agents, the Past chats heading, its
    // search box, then the chats.
    const order = ['<AgentsSection', "{t('Past chats')}", "placeholder={t('Search chats')}", 'history.map((chat) =>'].map((part) => list.indexOf(part))
    assert.ok(order.every((at) => at !== -1), String(order))
    assert.deepEqual(order, order.slice().sort((a, b) => a - b))
    // While the box has the focus or a search is typed, the agents and New
    // chat step aside: the box and what it finds stay above the keyboard.
    assert.match(screen, /const searchingChats = searchFocused \|\| historyQuery\.trim\(\) !== ''/)
    assert.match(list, /\{!searchingChats && \(\s+<AgentsSection/)
    assert.match(list, /\{!searchingChats && \(agentShown \|\| messages\.length > 0\) && \(/)
    assert.match(list, /onBlur=\{\(\) => setSearchFocused\(false\)\}/)
    assert.match(list, /onFocus=\{\(\) => setSearchFocused\(true\)\}/)
    // The sheet rides above the keyboard.
    assert.match(list, /<KeyboardAvoidingView accessibilityViewIsModal behavior='padding' style=\{styles\.sheetRoot\}>/)
  })

  test('the list of an agent chat rests, so the buttons in it can be tapped', async () => {
    const chat = await read('app/ai/AgentChat.tsx')
    const list = chat.slice(chat.indexOf('<FlatList'), chat.indexOf('renderItem='))
    // A scroll made in code ends with onMomentumScrollEnd. Answered with
    // another scroll to the end it never stopped, and a list that is still
    // moving takes every tap: Go on could not be pressed on a real iPhone.
    assert.match(list, /onMomentumScrollEnd=\{\(\) => \{ if \(touchingRef\.current\) releaseList\(\) \}\}/)
    assert.doesNotMatch(list, /onMomentumScrollEnd=\{\(\) => \{\s+touchingRef\.current = false\s+keepAtEnd\(\)/)
    assert.doesNotMatch(list, /onMomentumScrollEnd=\{keepAtEnd\}/)
    assert.match(list, /onScrollEndDrag=\{\(\) => \{\s+if \(releaseRef\.current\) clearTimeout\(releaseRef\.current\)\s+releaseRef\.current = setTimeout\(releaseList, 120\)/)
    assert.match(list, /onScrollBeginDrag=\{\(\) => \{[^}]*touchingRef\.current = true/)
    assert.match(list, /onMomentumScrollBegin=\{\(\) => \{[^}]*touchingRef\.current = true/)
    assert.match(chat, /function keepAtEnd \(\) \{\n\s+if \(mayScrollToEnd\(\{ follow: followRef\.current, touching: touchingRef\.current \}\)\) scrollToEnd\(\)/)
    // The timer does not outlive the screen.
    assert.match(chat, /mountedRef\.current = false\n\s+if \(releaseRef\.current\) clearTimeout\(releaseRef\.current\)/)
  })

  test('words arriving draw the answer on its way alone, about once a frame', async () => {
    const chat = await read('app/ai/AgentChat.tsx')
    // Rows are drawn again only when what they are given changed, and what a
    // kept answer is given is the same from one read of the run to the next.
    assert.match(chat, /const QuestionRow = memo\(function QuestionRow \(/)
    assert.match(chat, /const AnswerRow = memo\(function AnswerRow \(\{/)
    assert.match(chat, /const markdownColors = useMemo\(\(\) => \(\{ text: colors\.text,[^\n]+\}\), \[colors\]\)/)
    assert.match(chat, /rowActionsRef\.current = \{ start, onOpenUrl \}/)
    assert.match(chat, /const openUrlFromRow = useCallback\(\(url: string\) => rowActionsRef\.current\.onOpenUrl\(url\), \[\]\)/)
    assert.match(chat, /message=\{item\.kind === 'answer' \? item\.message : null\}\s+onGoOn=\{goOnFromRow\}\s+onOpenUrl=\{openUrlFromRow\}/)
    // No function made anew at each draw goes to a row.
    const rows = chat.slice(chat.indexOf('renderItem='), chat.indexOf('{away && ('))
    assert.doesNotMatch(rows, /=\{\(\) =>/)
    // A new language still draws every answer again.
    assert.match(chat, /\/\/ A new language draws it again, though nothing it was given changed\.\n\s+useT\(\)\n/)
    // The run is read at the plain chat's pace, not as fast as the phone can.
    assert.match(chat, /const early = AI_READ_PACE_MS - \(Date\.now\(\) - readAt\)\n\s+if \(early > 0\) await delay\(early\)/)
    // Each text of an answer has room under it (text-room.mjs).
    for (const style of ['messageText', 'note', 'where']) assert.match(chat, new RegExp(`\\n  ${style}: \\{[^\\n]*paddingBottom: AI_TEXT_ROOM`), style)
    const parts = await read('app/ai/AgentParts.tsx')
    for (const style of ['stepText', 'askText', 'askAddress']) assert.match(parts, new RegExp(`\\n  ${style}: \\{[^\\n]*paddingBottom: AI_TEXT_ROOM`), style)
  })

  test('a starter fills the message box and keeps what was typed', async () => {
    const chat = await read('app/ai/AgentChat.tsx')
    const starters = chat.slice(chat.indexOf('agent.starters.map('), chat.indexOf('styles.privacyLine'))
    // Never a bare setComposer(starter): typed words would be gone.
    assert.doesNotMatch(starters, /setComposer\(starter\)/)
    assert.match(starters, /setComposer\(\(typed\) => \{\s+const kept = typed\.trim\(\)\s+if \(!kept\) return starter\s+return kept\.startsWith\(starter\) \? typed : `\$\{starter\} \$\{kept\}`/)
    // And it does not send.
    assert.doesNotMatch(starters, /start\('send'|send\(\)/)
  })

  test('a send that is refused leaves what was typed in the message box', async () => {
    const chat = await read('app/ai/AgentChat.tsx')
    const send = chat.slice(chat.indexOf('async function send ()'), chat.indexOf('function stop ()'))
    // Emptied only after the send was taken, never before it.
    assert.match(send, /if \(!\(await start\('send', text\)\) \|\| !mountedRef\.current\) return\n\s+setComposer\(''\)\n\s+composerRef\.current\?\.clear\(\)/)
    assert.equal((send.match(/setComposer\(/g) || []).length, 1)
    assert.ok(send.indexOf("await start('send', text)") < send.indexOf("setComposer('')"))
    // One send at a time while the first is on its way.
    assert.match(send, /if \(!text \|\| running \|\| sendingRef\.current\) return/)
  })

  test('leaving the chat stops the run, so an open ask is a no', async () => {
    const chat = await read('app/ai/AgentChat.tsx')
    const leave = chat.slice(chat.indexOf('return () => {\n      mountedRef.current = false'), chat.indexOf('// The model it would run on now'))
    assert.match(leave, /run\.stopped = true\s+void agentCall\(callRef\.current, 'stop', \{ runId: run\.runId \}\)/)
    // A stopped or failed answer goes on from where it stopped.
    assert.match(chat, /onPress=\{onGoOn\}>\s+<Text style=\{\[styles\.retry, \{ color: colors\.accent \}\]\}>\{t\('Go on'\)\}<\/Text>/)
    assert.match(chat, /const goOnFromRow = useCallback\(\(\) => \{ void rowActionsRef\.current\.start\('resume'\) \}, \[\]\)/)
    assert.match(chat, /message\.cut \? t\('It stopped before it finished\.'\) : t\('Stopped'\)/)
    // An answer after a no says the change was not made, whatever the model wrote.
    assert.match(chat, /steps\.some\(\(step\) => step\.status === 'denied'\) && \([\s\S]{0,300}t\('What you did not allow was not done\.'\)/)
  })

  test('Clear AI memory clears what agents remember too', async () => {
    const settings = await read('app/settings/AI.tsx')
    const clear = settings.slice(settings.indexOf('function confirmClearMemory'), settings.indexOf('function confirmLeave'))
    assert.match(clear, /void getAIMemory\(\)\.clear\(\)\s+void getAIChatHistory\(\)\.clear\(\)[\s\S]+void agentCall\(call, 'clear'\)/)
  })
})
