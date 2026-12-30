import { spawnSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  assertPushCheckout,
  fullPlan,
  parts,
  planGitHub,
  planPush,
  planRange
} from './codecheck-plan.mjs'

const usage = `Usage: node scripts/codecheck.mjs [--pre-push | --since <rev> | --github] [--plan]

Without a mode every check runs. --pre-push reads the refs git passes to the
hook, --since checks <rev>..HEAD, --github picks the base from the Actions event.
--plan only prints the selected parts. UNIVERSE_CODECHECK_FULL=1 runs everything.`

// Each step runs when any of its parts is selected; null means always.
const steps = [
  ['Production scripts', null, 'codecheck:production'],
  ['Codecheck plan', null, 'test:codecheck'],
  ['Web typecheck', ['web'], 'typecheck'],
  ['Browser test typecheck', ['ui', 'browser'], 'typecheck:browser'],
  ['Web lint', ['web'], 'lint:web'],
  ['Go lint', ['api'], 'lint:go'],
  ['Prettier', null, 'format:check:prettier'],
  ['Go format', ['api'], 'format:check:go'],
  ['Web unit tests', ['web'], 'test:web'],
  ['Go tests', ['api'], 'test:go'],
  ['Web build', ['web', 'browser', 'worker'], 'build:web'],
  ['API build', ['api'], 'build:api'],
  ['UI', ['ui'], 'codecheck:ui'],
  ['Browser', ['browser'], 'codecheck:browser'],
  ['Worker', ['worker'], 'codecheck:worker'],
  ['Android', ['android'], 'codecheck:android']
]

const args = process.argv.slice(2)
const option = (name) => args.includes(name)
const known = ['--pre-push', '--since', '--github', '--plan', '--help']
const since = args[args.indexOf('--since') + 1]
if (
  option('--help') ||
  args.some(
    (arg, index) => !known.includes(arg) && args[index - 1] !== '--since'
  ) ||
  (option('--since') && !since)
) {
  console.log(usage)
  process.exit(option('--help') ? 0 : 2)
}

const root = fileURLToPath(new URL('../', import.meta.url))
const pushLines = option('--pre-push')
  ? (process.stdin.isTTY ? '' : readFileSync(0, 'utf8')).split('\n')
  : null

function verifyCheckout() {
  if (!pushLines || option('--plan')) return
  try {
    process.chdir(root)
    assertPushCheckout(pushLines)
  } catch (error) {
    console.error(`[codecheck] Push blocked. ${error.message}`)
    process.exit(1)
  }
}

function plan() {
  if (process.env.UNIVERSE_CODECHECK_FULL === '1')
    return fullPlan('UNIVERSE_CODECHECK_FULL=1')
  try {
    if (pushLines) return planPush(pushLines)
    if (option('--since')) return planRange(since, 'HEAD', `since ${since}`)
    if (option('--github')) return planGitHub(process.env)
  } catch (error) {
    return fullPlan(`could not read changes: ${error.message}`)
  }
  return fullPlan('no change range given')
}

verifyCheckout()
const selected = plan()
const goPackages = [...selected.goPackages].join(' ')
const skipped = parts.filter((part) => !selected.parts.has(part))
console.log(
  `[codecheck] ${selected.full ? 'Full run' : 'Selective run'}: ${selected.reason}`
)
console.log(`[codecheck] Parts: ${[...selected.parts].join(', ') || 'none'}`)
if (goPackages) console.log(`[codecheck] Go packages: ${goPackages}`)
if (skipped.length)
  console.log(`[codecheck] Skipped, inputs unchanged: ${skipped.join(', ')}`)

if (option('--github')) {
  const output = process.env.GITHUB_OUTPUT
  if (output)
    appendFileSync(
      output,
      parts.map((part) => `${part}=${selected.parts.has(part)}\n`).join('') +
        `go_packages=${goPackages}\n`
    )
  const summary = process.env.GITHUB_STEP_SUMMARY
  if (summary)
    appendFileSync(
      summary,
      `Codecheck plan: ${selected.reason}\n\nParts: ${[...selected.parts].join(', ') || 'none'}\n`
    )
}
if (option('--plan') || option('--github')) process.exit(0)

const timings = []
for (const [name, needs, script] of steps) {
  if (needs && !needs.some((part) => selected.parts.has(part))) continue
  console.log(`\n[codecheck] ${name}: npm run ${script}`)
  const started = Date.now()
  const result = spawnSync('npm', ['run', script], {
    cwd: root,
    env:
      script === 'test:go'
        ? { ...process.env, UNIVERSE_CODECHECK_GO_PACKAGES: goPackages }
        : process.env,
    stdio: ['ignore', 'inherit', 'inherit']
  })
  const seconds = Math.round((Date.now() - started) / 1000)
  timings.push(`${name} ${seconds}s`)
  if (result.status !== 0) {
    console.error(`\n[codecheck] ${name} failed after ${seconds}s.`)
    process.exit(result.status || 1)
  }
}
verifyCheckout()
console.log(`\n[codecheck] Passed: ${timings.join(', ')}`)
