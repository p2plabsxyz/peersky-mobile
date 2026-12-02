import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { describe, test } from 'node:test'

// PeerSky's robot, the mark of Local AI: drawn for PeerSky, kept in one file
// (assets/icons/robot.svg), and the same drawing wherever the app shows it.
// The robot of an icon set it replaced must not come back anywhere.

const root = new URL('../../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const robot = read('assets/icons/robot.svg')
const drawing = robot.match(/<path d="([^"]+)"\/>/)[1]

// Pieces of the old robot's drawing.
const OLD_ROBOT = ['M8.5 1.866a1 1 0 1 0-1 0V3h-2', '5.53 5.886a26.6 26.6 0 0 0 4.94 0', 'bi-robot', 'icons/bootstrap/robot.svg']

function * files (dir) {
  for (const entry of readdirSync(new URL(dir, root), { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue
    const path = `${dir}${entry.name}`
    if (entry.isDirectory()) yield * files(`${path}/`)
    else if (/\.(svg|tsx?|m?js|swift|kt|html|css)$/.test(entry.name) && statSync(new URL(path, root)).size < 4 * 1024 * 1024) yield path
  }
}

describe('PeerSky\'s robot', () => {
  test('is one colour that follows the text, on a 16 by 16 grid', () => {
    assert.match(robot, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="16" height="16" fill="currentColor" viewBox="0 0 16 16">/)
    assert.equal(robot.match(/<path /g).length, 1)
    assert.doesNotMatch(robot, /fill="#|stroke|class=|<style|<image/)
  })

  test('has taken the old robot\'s place everywhere', () => {
    assert.equal(existsSync(new URL('assets/icons/bootstrap/robot.svg', root)), false)
    const found = []
    for (const dir of ['app/', 'backend/', 'assets/', 'targets/', 'plugins/', 'modules/']) {
      for (const path of files(dir)) {
        const text = read(path)
        if (OLD_ROBOT.some((piece) => text.includes(piece))) found.push(path)
      }
    }
    assert.deepEqual(found, [])
  })

  test('is drawn from that one file, or the same drawing where a file cannot go', () => {
    for (const file of ['app/ai/AIHomeSearch.tsx', 'app/ai/AgentList.tsx', 'app/settings/AI.tsx', 'app/settings/AIModels.tsx', 'app/settings/SettingsScreen.tsx']) {
      assert.match(read(file), /^import RobotIcon from '\.\.\/\.\.\/assets\/icons\/robot\.svg'$/m, file)
    }
    // The Local AI widget, a copy in its own asset catalog.
    assert.equal(read('targets/widgets/Assets.xcassets/RobotIcon.imageset/robot.svg'), robot)
    // P2PMD's Local AI button, in the page the backend serves.
    const server = read('backend/p2pmd/server.mjs')
    const button = server.slice(server.indexOf('<button type="button" id="ai-open"'), server.indexOf('</button>', server.indexOf('id="ai-open"')))
    assert.equal(button.match(/<path d="([^"]+)"\/>/g).length, 1)
    assert.ok(button.includes(`<path d="${drawing}"/>`))
  })
})
