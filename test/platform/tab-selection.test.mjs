import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

// Several tabs can be picked at once, from the tab list's menu or by pressing
// and holding a tab, to copy all their links, share them or close them.

const screen = await readFile(new URL('../../app/tabs/BrowserTabsScreen.tsx', import.meta.url), 'utf8')
const shell = await readFile(new URL('../../app/index.tsx', import.meta.url), 'utf8')

test('the menu and a long press both start picking tabs, and a tap then picks', () => {
  assert.match(screen, /\{t\('Select tabs'\)\}<\/Text>/)
  // A long press picks the tab up; let go without dragging, and it is picked.
  assert.match(screen, /setDragArmedId\(null\)\s+setSelected\(new Set\(\[item\.id\]\)\)/)
  assert.match(screen, /onPress=\{\(\) => selecting \? toggleSelected\(item\.id\) : onSwitchTab\(item\.id\)\}/)
  // A sideways drag is not a close while picking.
  assert.match(screen, /disabled=\{selecting\}/)
})

test('the picked tabs copy, share or close together, and closing them can be undone', () => {
  assert.match(screen, /label=\{t\('Copy links'\)\}/)
  assert.match(screen, /label=\{t\('Share'\)\}/)
  assert.match(screen, /onAction: \(\) => onReopenClosedTabs\(keys\)/)
  assert.match(shell, /const urls = getBrowserTabUrls\(browserTabsStateRef\.current, tabIds\) as string\[\]\s+if \(urls\.length > 0\) Clipboard\.setString\(urls\.join\('\\n'\)\)/)
  assert.match(shell, /const nextState = closeBrowserTabsState\(currentTabsState, ids\) as BrowserTabsState/)
})

test('the picking header is drawn on its own, and each of its buttons says what it does', () => {
  // Android keeps a label that a reused view stops setting, so All and Done
  // were read out with the other header's labels.
  assert.match(screen, /<View key='select-header'/)
  assert.match(screen, /<View key='tabs-header'/)
  assert.match(screen, /accessibilityLabel=\{allSelected \? t\('Deselect all tabs'\) : t\('Select all tabs'\)\}/)
  assert.match(screen, /accessibilityLabel=\{t\('Done selecting tabs'\)\}/)
  // The same goes for a tab's own action, so picking clears it outright.
  assert.match(screen, /accessibilityActions=\{selecting \? \[\] : \[\{ name: 'longpress'/)
})

test('a screen reader reaches every item of the tab list menu', () => {
  // VoiceOver skips what is inside a button, and the menu sat inside the
  // backdrop that closes it.
  assert.match(screen, /<Pressable accessibilityLabel=\{t\('Close menu'\)\} style=\{StyleSheet\.absoluteFill\} onPress=\{onClose\} \/>\s+<View\s+accessibilityRole='menu'/)
})
