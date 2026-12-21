import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import vm from 'node:vm'
import {
  MAX_SITE_BYTES, PREVIEW_CSP, SITE_MAX_TOKENS, SITE_RULES, STORAGE_SHIM, asksForSite, cleanSite, publishSiteToHyper, siteDocument, siteFolder, siteHasScripts, siteOf,
  sitePageTitle, siteRecord, siteStaysInPreview, siteUploads, stillDocument
} from '../../app/ai/site.mjs'
import { RPC_HYPER_LIBRARY_UPLOAD } from '../../backend/rpc/commands.mjs'
import { AI_MAX_REQUEST_TOKENS, AI_PRINCIPLES, AI_SUGGESTIONS, aiSystemText, buildAIChatMessages } from '../../app/ai/ai-chat.mjs'
import { restoreAIMessages, savedAIMessage } from '../../app/ai/ai-chats.mjs'
import { textTokens } from '../../app/ai/attachments.mjs'
import { LANGUAGES } from '../../app/i18n/languages.mjs'

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const fence = (lang, text) => '```' + lang + '\n' + text + '\n```'
const page = (body, head = '') => `<!DOCTYPE html>\n<html lang="mr">\n<head><meta charset="UTF-8"><title>दैनिक सुविचार</title>${head}</head>\n<body>${body}</body>\n</html>`
const ANSWER = 'Here is a simple site.\n\n' + fence('html', page('<h1>सुविचार</h1><script>localStorage.setItem("seen", "1")</script>')) + '\n\nSave it as index.html.'

describe('a site in an AI Chat answer', () => {
  test('is a whole page in an html block, read the same as on the desktop', () => {
    const site = siteOf(ANSWER)
    assert.equal(site.entry, 'index.html')
    assert.equal(site.files.length, 1)
    assert.equal(sitePageTitle(site), 'दैनिक सुविचार')
  })

  test('is not there for a snippet, other code, or an answer still coming', () => {
    assert.equal(siteOf(fence('html', '<div class="card">Hi</div>')), null)
    assert.equal(siteOf(fence('js', 'console.log(1)')), null)
    assert.equal(siteOf('```html\n<!DOCTYPE html>\n<html><body>Still wri'), null)
    assert.equal(siteOf('No code here.'), null)
  })

  test('keeps to plain paths of known kinds and a size', () => {
    assert.equal(cleanSite({ entry: 'index.html', files: [{ path: '../index.html', text: 'x' }] }), null)
    assert.equal(cleanSite({ entry: 'index.html', files: [{ path: 'index.html', text: 'x'.repeat(MAX_SITE_BYTES + 1) }] }), null)
  })

  test('previews in one page that loads nothing and goes nowhere', () => {
    const doc = siteDocument(siteOf(ANSWER), { head: `<script>${STORAGE_SHIM}</script>` })
    assert.ok(doc.startsWith(`<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"><script>`))
    assert.match(PREVIEW_CSP, /^default-src 'none';/)
    for (const url of ['about:blank', 'about:blank#top', 'about:srcdoc', 'data:text/html;charset=utf-8,x']) assert.equal(siteStaysInPreview(url), true, url)
    for (const url of ['https://example.com/', 'http://127.0.0.1/', 'hyper://abc/', 'file:///etc/hosts', 'peersky://p2p/', 'about:blankx', 'javascript:alert(1)', 'intent://x', undefined]) {
      assert.equal(siteStaysInPreview(url), false, String(url))
    }
    // A page whose storage throws gets one of its own.
    const window = {}
    for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { get () { throw new Error('SecurityError') }, configurable: true })
    vm.runInNewContext(STORAGE_SHIM, { window, Map, Array, String })
    window.localStorage.setItem('a', 1)
    assert.equal(window.localStorage.getItem('a'), '1')
  })

  test('is published to Hyper as files in a folder of its own, by the Hyperdrive upload', async () => {
    const site = { entry: 'index.html', files: [{ path: 'index.html', text: '<!DOCTYPE html><p>नमस्कार</p>' }, { path: 'css/style.css', text: 'p{}' }, { path: 'empty.js', text: '' }] }
    const uploads = siteUploads(site, 'Daily Suvichar', 1795000000000)
    assert.deepEqual(uploads.map((u) => [u.folder, u.name]), [['daily-suvichar-mwm0nk74', 'index.html'], ['daily-suvichar-mwm0nk74/css', 'style.css']])
    assert.equal(Buffer.from(uploads[0].contentBase64, 'base64').toString('utf8'), '<!DOCTYPE html><p>नमस्कार</p>')
    // Published again, never in the same folder as before.
    assert.notEqual(siteUploads(site, 'Daily Suvichar', 1795000000001)[0].folder, uploads[0].folder)
    assert.match(siteFolder('दैनिक सुविचार'), /^site-[0-9a-f]{8}$/)
    // From AI Chat's own chats and agents' alike: each file public, the
    // folder's link back, and an upload that fails says why.
    const sent = []
    const call = async (command, args) => {
      sent.push([command, args.folder.replace(/-[0-9a-z]+(\/|$)/, '-t$1'), args.name, args.visibility])
      return { ok: true, folderUrl: `hyper://abc/${args.folder.split('/')[0]}/` }
    }
    assert.match(await publishSiteToHyper(call, site, 'Daily Suvichar'), /^hyper:\/\/abc\/daily-suvichar-[0-9a-z]+\/$/)
    assert.deepEqual(sent, [[RPC_HYPER_LIBRARY_UPLOAD, 'daily-suvichar-t', 'index.html', 'public'], [RPC_HYPER_LIBRARY_UPLOAD, 'daily-suvichar-t/css', 'style.css', 'public']])
    // A folder opens its index.html, so a first page by another name is linked.
    const todo = { entry: 'todo.html', files: [{ path: 'todo.html', text: '<!DOCTYPE html><h1>To do</h1>' }] }
    assert.match(await publishSiteToHyper(call, todo, 'To do'), /^hyper:\/\/abc\/to-do-[0-9a-z]+\/todo\.html$/)
    await assert.rejects(publishSiteToHyper(async () => ({ ok: false, error: 'No space left' }), site, 'Daily'), /No space left/)
    await assert.rejects(publishSiteToHyper(async () => ({ ok: true }), site, 'Daily'), /Upload failed/)
    for (const screen of ['app/ai/AIChatScreen.tsx', 'app/ai/AgentChat.tsx']) assert.ok(read(screen).includes('await publishSiteToHyper(call, site, title)'), screen)
  })

  test('shows under an agent\'s answer with the same card, and its links stay with the agent\'s chat', () => {
    const chat = read('app/ai/AgentChat.tsx')
    assert.ok(chat.includes("const site = useMemo(() => message?.status === 'done' && message.finish !== 'length' ? siteOf(message.content) : null, [message])"))
    assert.ok(chat.includes('{site && message && <AISiteCard colors={colors} links={message.site?.links || NO_LINKS} site={site} onOpenUrl={onOpenUrl} onPublish={(title) => onPublishSite(message, title)} />}'))
    assert.ok(chat.includes("void agentCall(call, 'site', { agentId: agent.id, chatId: id, at, site: kept })"))
  })

  test('keeps the links it was published to with the chat, and only hyper:// ones', () => {
    const answer = { role: 'assistant', content: ANSWER, status: 'done', site: { links: [{ url: 'hyper://abc/daily-suvichar-x/', title: 'Daily' }, { url: 'javascript:alert(1)' }] } }
    const saved = savedAIMessage(answer)
    assert.deepEqual(saved.site, { links: [{ url: 'hyper://abc/daily-suvichar-x/', title: 'Daily' }] })
    const [restored] = restoreAIMessages([saved])
    assert.deepEqual(restored.site, saved.site)
    assert.ok(siteOf(restored.content))
    assert.equal(siteRecord({ links: [{ url: 'ipfs://bafy/' }] }), null)
    assert.equal(savedAIMessage({ role: 'assistant', content: 'Hi', status: 'done' }).site, undefined)
  })

  test('tells the model how to write one only when a site is asked for, and gives it room', () => {
    const asked = 'can you create simple daily positive marathi suvichar site here?'
    assert.equal(asksForSite(asked), true)
    assert.equal(asksForSite('what is a good news site?'), false)
    assert.ok(aiSystemText({ question: asked }).includes(SITE_RULES))
    assert.equal(aiSystemText({ question: 'what is a good news site?' }), AI_PRINCIPLES)
    // Never in voice mode, whose answer is read aloud.
    assert.ok(!aiSystemText({ question: asked, voice: true }).includes(SITE_RULES))
    assert.ok(!/\u2014/.test(SITE_RULES))
    const answer = 'x'.repeat(5000)
    const chat = [{ role: 'user', content: 'a' }, { role: 'assistant', content: answer }, { role: 'user', content: 'b' }, { role: 'assistant', content: answer }, { role: 'user', content: asked }]
    const plain = buildAIChatMessages(chat)
    const roomy = buildAIChatMessages(chat, { answerTokens: SITE_MAX_TOKENS })
    assert.ok(roomy.length < plain.length)
    assert.ok(roomy.reduce((sum, m) => sum + textTokens(m.content), 0) <= AI_MAX_REQUEST_TOKENS - (SITE_MAX_TOKENS - 2048))
    assert.ok(read('app/ai/AIChatScreen.tsx').includes('asksForSite(question) ? { maxTokens: SITE_MAX_TOKENS } : {}'))
  })

  // The start card that asks for a site gets the site rules in every
  // language: "Створи сайт", "Crie um site" and "ویب سائٹ بناؤ" did not.
  test('is asked for by a start card, in every language the phone speaks', () => {
    const card = AI_SUGGESTIONS.find((item) => item.title === 'Make a website')
    assert.equal(card.prompt, 'Make a simple one-page website for a neighborhood bake sale.')
    assert.equal(asksForSite(card.prompt), true)
    for (const { code } of LANGUAGES) {
      if (code === 'en') continue
      const catalog = JSON.parse(read(`app/i18n/locales/${code}.json`))
      assert.equal(asksForSite(catalog[card.prompt]), true, code)
    }
    for (const asked of ['Створи сайт для кав\'ярні', 'Crie um site para a minha loja', 'میری دکان کے لیے ویب سائٹ بناؤ', 'আমার দোকানের জন্য একটা ওয়েবসাইট বানাও', 'माझ्या दुकानासाठी वेबसाइट बनव', 'Zrób stronę internetową dla sklepu']) {
      assert.equal(asksForSite(asked), true, asked)
    }
    for (const asked of ['Який сайт новин найкращий?', 'Qual é o melhor site de notícias?', 'Plan a weekend trip for me.']) assert.equal(asksForSite(asked), false, asked)
  })

  test('shows its preview in a WebView with nothing of the app', () => {
    const card = read('app/ai/AISiteCard.tsx')
    const webview = card.slice(card.indexOf('<WebView'), card.indexOf('/>', card.indexOf('<WebView')))
    for (const prop of ['allowFileAccess={false}', 'incognito', "originWhitelist={['*']}", 'setSupportMultipleWindows={false}', 'javaScriptCanOpenWindowsAutomatically={false}', 'onShouldStartLoadWithRequest={(request) => siteStaysInPreview(request.url)}']) {
      assert.ok(webview.includes(prop), prop)
    }
    // No bridge to the app: no onMessage, nothing injected.
    assert.ok(!/onMessage|injectedJavaScript|nativeConfig/.test(webview))
  })

  // Over WebRTC a script reaches any server it names, which no
  // Content-Security-Policy stops: a site a web page talked the model into
  // sent what it held to a TURN server as its answer came in.
  test('runs none of a site\'s scripts in the preview until the person taps Run', () => {
    const card = read('app/ai/AISiteCard.tsx')
    const webview = card.slice(card.indexOf('<WebView'), card.indexOf('/>', card.indexOf('<WebView')))
    for (const prop of ["key={running ? 'run' : 'still'}", 'javaScriptEnabled={running}']) assert.ok(webview.includes(prop), prop)
    assert.ok(card.includes('const running = ran === html'))
    assert.match(card, /\{scripted && !running && \(\s*<Pressable [^>]*onPress=\{\(\) => setRan\(html\)\}>/)
  })

  // No Content-Security-Policy covers a <link rel="preconnect"> or
  // "dns-prefetch", and an address or a name can carry what the page holds.
  // With scripts off and nothing to load, the iPhone still connects to a
  // preconnect address, even from a frame's srcdoc written with entities. A
  // still page has no <link> and no frame; Run shows it as written.
  test('has no <link> and no frame while it is still, so the WebView connects nowhere', () => {
    const tags = '<link rel="preconnect" href="http://a.example"><LINK rel=dns-prefetch href=//b.example><link/rel=preconnect href=//c.example><link\nrel=prefetch href=//d.example><link rel="stylesheet" href="style.css">'
    const frames = '<iframe srcdoc="&lt;link rel=preconnect href=http://e.example&gt;"></iframe><IFRAME/srcdoc="&#60;link rel=dns-prefetch href=//f.example>"></IFRAME>'
    const site = { entry: 'index.html', files: [{ path: 'index.html', text: page(`<h1>सुविचार</h1>${frames}<script>go()</script>`, tags) }, { path: 'style.css', text: 'h1 { color: red }' }] }
    const html = siteDocument(site, { head: `<script>${STORAGE_SHIM}</script>` })
    const still = stillDocument(html)
    // What an HTML parser reads as a link or a frame: "<link" or "<iframe",
    // then a space, / or >.
    assert.doesNotMatch(still, /<(link|iframe)[\s/>]/i)
    for (const tag of ['<link-off rel="preconnect" href="http://a.example">', '<link-off rel=dns-prefetch href=//b.example>', '<link-off/rel=preconnect href=//c.example>', '<link-off\nrel=prefetch href=//d.example>', '<iframe-off srcdoc="&lt;link rel=preconnect', '<iframe-off/srcdoc="&#60;link']) {
      assert.ok(still.includes(tag), tag)
    }
    // The rest of the page is as it was: its own styles, scripts and rules.
    assert.ok(still.includes('<style>h1 { color: red }</style>'))
    assert.ok(still.includes(PREVIEW_CSP) && still.includes('<script>go()</script>'))
    assert.ok(html.includes('<link rel="preconnect" href="http://a.example">') && html.includes('<iframe srcdoc='), 'as written once it runs')
    assert.equal(stillDocument('<linked>a</linked> <link-x></link-x> <iframes></iframes> <p>link iframe</p>'), '<linked>a</linked> <link-x></link-x> <iframes></iframes> <p>link iframe</p>')

    const card = read('app/ai/AISiteCard.tsx')
    const webview = card.slice(card.indexOf('<WebView'), card.indexOf('/>', card.indexOf('<WebView')))
    assert.ok(card.includes('const still = useMemo(() => stillDocument(html), [html])'))
    assert.ok(webview.includes('source={{ html: running ? html : still }}'))
  })

  test('offers Run only for a site with scripts', () => {
    assert.equal(siteHasScripts(siteOf(ANSWER)), true)
    assert.equal(siteHasScripts(siteOf(fence('html', page('<h1>सुविचार</h1><p>Online, every day.</p>', '<style>h1{color:red}</style>')))), false)
    assert.equal(siteHasScripts({ entry: 'index.html', files: [{ path: 'index.html', text: '<!DOCTYPE html><p>Hi</p>' }, { path: 'js/app.js', text: '' }] }), true)
    assert.equal(siteHasScripts({ entry: 'index.html', files: [{ path: 'index.html', text: '<!DOCTYPE html><svg onload = "x()"></svg>' }] }), true)
    assert.equal(siteHasScripts({ entry: 'index.html', files: [{ path: 'index.html', text: '<!DOCTYPE html><a href="JavaScript:x()">a</a>' }] }), true)
  })
})
