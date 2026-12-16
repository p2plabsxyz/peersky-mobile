import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))

function sourceFiles (dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return entry.name.endsWith('.tsx') ? [path] : []
  })
}

// Each scroll view's opening tag, up to the > that closes it.
function scrollViewTags (source) {
  const tags = []
  for (const match of source.matchAll(/<(ScrollView|FlatList|SectionList)\s/g)) {
    let depth = 0
    let end = match.index + match[0].length
    for (; end < source.length; end += 1) {
      const char = source[end]
      if (char === '{') depth += 1
      else if (char === '}') depth -= 1
      else if (char === '>' && depth === 0 && source[end - 1] !== '=') break
    }
    tags.push({ line: source.slice(0, match.index).split('\n').length, tag: source.slice(match.index, end + 1) })
  }
  return tags
}

// With the keyboard up, a scroll view takes the first tap to put it away,
// unless it says otherwise: the home page's AI bar needed two taps to send.
describe('a tap with the keyboard up', () => {
  test('every scroll view on a screen with a text field says what a tap does', () => {
    const missing = []
    for (const file of sourceFiles(join(root, 'app'))) {
      const source = readFileSync(file, 'utf8')
      if (!source.includes('<TextInput')) continue
      for (const { line, tag } of scrollViewTags(source)) {
        if (!/keyboardShouldPersistTaps=/.test(tag)) missing.push(`${relative(root, file)}:${line}`)
      }
    }
    assert.deepEqual(missing, [])
  })

  test('reaches the home page\'s send button, shortcuts and favourites', () => {
    const app = readFileSync(join(root, 'app/index.tsx'), 'utf8')
    const home = scrollViewTags(app).find(({ tag }) => tag.includes('styles.browserHome,'))
    assert.ok(home)
    assert.match(home.tag, /keyboardShouldPersistTaps='handled'/)
    // The home page stays mounted under what opens, so the keyboard goes.
    assert.match(app, /function openFromHome \(targetUrl: string\) \{\s+Keyboard\.dismiss\(\)\s+void loadBrowserUrl\(targetUrl\)/)
    assert.match(app, /onPress=\{\(\) => openFromHome\(app\.url\)\}/)
    assert.match(app, /onOpen=\{openFromHome\}/)
  })

  test('reaches a link or a source in an answer, nested in the chat\'s list', () => {
    for (const path of ['app/ai/AIMarkdown.tsx', 'app/ai/AISources.tsx']) {
      const tags = scrollViewTags(readFileSync(join(root, path), 'utf8'))
      assert.ok(tags.length > 0, path)
      for (const { line, tag } of tags) assert.match(tag, /keyboardShouldPersistTaps='handled'/, `${path}:${line}`)
    }
  })
})
