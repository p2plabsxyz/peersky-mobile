// CI's Android jobs run Gradle through scripts/gradle-retry.sh: Maven Central
// answered 429 Too Many Requests while Gradle resolved its plugins, and the
// compile job failed with nothing compiled.
import { execFile } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'
import assert from 'node:assert/strict'

const run = promisify(execFile)
const SCRIPT = new URL('../../scripts/gradle-retry.sh', import.meta.url).pathname

// A gradlew that answers each run with the next line of `answers`: "ok", or
// what it prints before it fails.
async function gradle (t, answers) {
  const dir = await mkdtemp(path.join(tmpdir(), 'peersky-gradle-retry-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(path.join(dir, 'answers'), answers.join('\n') + '\n')
  await writeFile(path.join(dir, 'gradlew'), [
    '#!/bin/bash',
    'n=$(( $(cat runs 2>/dev/null || echo 0) + 1 )); echo $n > runs',
    'echo "args: $*" >> args',
    'line=$(sed -n "$n"p answers)',
    'if [ "$line" = ok ]; then echo "BUILD SUCCESSFUL"; exit 0; fi',
    'echo "$line"; exit 1',
    ''
  ].join('\n'))
  await chmod(path.join(dir, 'gradlew'), 0o755)
  const result = await run('bash', [SCRIPT, ':app:assembleRelease', '--no-daemon'], { cwd: dir, env: { ...process.env, GRADLE_RETRY_PAUSE: '0' } })
    .then(({ stdout }) => ({ code: 0, stdout }), (error) => ({ code: error.code, stdout: error.stdout }))
  const runs = Number(await readFile(path.join(dir, 'runs'), 'utf8'))
  const args = (await readFile(path.join(dir, 'args'), 'utf8')).trim().split('\n')
  return { ...result, runs, args }
}

const TOO_MANY = "> Could not GET 'https://repo.maven.apache.org/maven2/x.pom'. Received status code 429 from server: Too Many Requests"

test('a download Maven Central turns away is tried again, with the same arguments', async (t) => {
  const { code, runs, args } = await gradle(t, [TOO_MANY, TOO_MANY, 'ok'])
  assert.equal(code, 0)
  assert.equal(runs, 3)
  assert.deepEqual(new Set(args), new Set(['args: :app:assembleRelease --no-daemon']))
})

test('a compile error stops at once', async (t) => {
  const { code, runs } = await gradle(t, ['e: file:///app/Foo.kt:3:1 Unresolved reference: bar', 'ok'])
  assert.equal(code, 1)
  assert.equal(runs, 1)
})

test('three downloads turned away fail the job', async (t) => {
  const { code, runs, stdout } = await gradle(t, [TOO_MANY, TOO_MANY, TOO_MANY, 'ok'])
  assert.equal(code, 1)
  assert.equal(runs, 3)
  assert.match(stdout, /try 2 of 3/)
})
