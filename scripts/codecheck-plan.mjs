import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { posix } from 'node:path'

export const parts = ['web', 'api', 'ui', 'browser', 'worker', 'android']

// Dependencies come before their consumers so a single pass can select both.
const modules = Object.entries({
  shared: { dependencies: [] },
  common: { dependencies: [] },
  login: { dependencies: [] },
  'api-runtime': { dependencies: [] },
  'vault-format': { dependencies: [] },
  'android-inputs': { dependencies: [] },
  staging: { dependencies: [] },
  'playwright-inputs': { dependencies: [] },
  'ui-stand': { dependencies: [] },
  api: { dependencies: ['shared', 'login', 'api-runtime'], part: 'api' },
  web: {
    dependencies: ['shared', 'login', 'vault-format', 'android-inputs']
  },
  // The web typecheck and lint also cover the UI stand.
  'web-checks': {
    dependencies: ['web', 'ui-stand', 'api-runtime'],
    part: 'web'
  },
  android: {
    dependencies: ['shared', 'vault-format', 'android-inputs', 'api-runtime'],
    part: 'android'
  },
  ui: { dependencies: ['web', 'ui-stand', 'playwright-inputs'], part: 'ui' },
  browser: {
    dependencies: ['web', 'api', 'staging', 'playwright-inputs'],
    part: 'browser'
  },
  worker: { dependencies: ['web', 'staging'], part: 'worker' }
})

// Include imports from tests. In particular, the root tests import MCP.
const goPackages = new Map(
  Object.entries({
    './internal/contentfields': [],
    './internal/reader': [],
    './internal/statekey': [],
    './internal/vaultenvelope': [],
    './internal/storage': [
      './internal/contentfields',
      './internal/statekey',
      './internal/vaultenvelope'
    ],
    './internal/mcpserver': [
      './internal/contentfields',
      './internal/reader',
      './internal/storage'
    ],
    './cmd/import-universe': ['./internal/storage'],
    './cmd/migrate-storage': ['./internal/storage'],
    './cmd/universe-mcp': ['./internal/mcpserver', './internal/storage'],
    '.': [
      './internal/contentfields',
      './internal/mcpserver',
      './internal/reader',
      './internal/statekey',
      './internal/storage',
      './internal/vaultenvelope'
    ]
  })
)

const apiPrefix = 'apps/api/'
const loginResources =
  /^apps\/api\/login\/(?:[^/]+\.(?:html|css|js)|account\.d\.ts|login-orbit\.webp)$/
const allGoPackages = './...'

function goPackageFor(file) {
  if (file.endsWith('.go')) {
    const directory = posix.dirname(file)
    return directory === '.' ? '.' : `./${directory}`
  }
  if (file === 'email/login.html' || loginResources.test(apiPrefix + file))
    return '.'
  if (/^internal\/storage\/migrations\/[^/]+\/[^/]+\.sql$/.test(file))
    return './internal/storage'
}

function selectGoPackages(files) {
  const selected = new Set()
  for (const file of files) {
    const target = goPackageFor(file)
    if (!goPackages.has(target)) return new Set([allGoPackages])
    selected.add(target)
  }
  if (!selected.size) return new Set([allGoPackages])

  for (const [target, dependencies] of goPackages) {
    if (dependencies.some((dependency) => selected.has(dependency)))
      selected.add(target)
  }
  return selected
}

// The first matching rule wins. A path that matches nothing runs every part.
const rules = [
  [
    /^\.github\/workflows\/deploy-(api-staging|web-staging|production)\.yml$/,
    'common'
  ],
  [/^(\.github|\.husky)\//, 'shared'],
  [/^(package\.json|package-lock\.json|mise\.toml|\.gitignore)$/, 'shared'],
  [/^scripts\/(codecheck-plan\.test|prettier-cached(\.test)?)\.mjs$/, 'common'],
  [/^scripts\/codecheck-go-plan\.test\.mjs$/, 'api'],
  [/^scripts\/codecheck[\w.-]*\.mjs$/, 'shared'],
  [/^(?!apps\/|tests\/)[^/].*\.md$/, 'common'],
  [/^(\.agents|ci|docs|tasks)\//, 'common'],
  [loginResources, 'login'],
  [/^apps\/api\/(?:.*_test\.go|\.golangci\.yml)$/, 'api'],
  [/^apps\/api\//, 'api-runtime'],
  [/^apps\/web\/src\/lib\/vault\.ts$/, 'vault-format'],
  [/^apps\/web\/(package\.json|src\/layouts\/palette\.css)$/, 'android-inputs'],
  [/^apps\/web\/(astro\.ui\.config\.ts$|src\/ui-stand\/)/, 'ui-stand'],
  [/^apps\/web\//, 'web'],
  [/^apps\/android\//, 'android'],
  [/^scripts\/(android[\w-]*\.(sh|mjs)|check-vault-interop\.mjs)$/, 'android'],
  [/^(tests\/tsconfig\.json|scripts\/playwright\.sh)$/, 'playwright-inputs'],
  [/^(tests\/ui\/|playwright\.ui\.config\.ts$)/, 'ui'],
  [/^(tests\/(browser|staging)\/|playwright\.config\.ts$)/, 'browser'],
  [/^scripts\/(visual-api\.sh|preview-flashcards\.mjs)$/, 'browser'],
  [/^deploy\/staging\//, 'staging'],
  [/^deploy\/audit-web-assets\.py$/, 'worker'],
  [
    /^(tests\/production\/|deploy\/production\/|deploy\/deploy-web-production\.sh$)/,
    'common'
  ],
  [/^prettier\.config\.mjs$/, 'web-checks'],
  [/^\.prettierignore$/, 'common'],
  [
    /^deploy\/(nginx\.conf|Caddyfile|cloudflare-only\.conf|security-headers\.conf|universe-api\.service|wrangler\.production\.jsonc)$/,
    'common'
  ],
  [/^deploy\/origin\//, 'common'],
  [
    /^scripts\/(dev-local\.mjs|compare-screenshots\.mjs|guard-local-check\.py|rehearse-phrasebook\.sh|stage-universe-import\.sh)$/,
    'common'
  ]
]

function validateMap() {
  const knownModules = new Set()
  const usedParts = new Set()
  for (const [name, { dependencies, part }] of modules) {
    for (const dependency of dependencies) {
      if (!knownModules.has(dependency))
        throw new Error(
          `Codecheck dependency ${dependency} must precede ${name}`
        )
    }
    if (part) {
      if (!parts.includes(part))
        throw new Error(`Unknown Codecheck part ${part} for ${name}`)
      usedParts.add(part)
    }
    knownModules.add(name)
  }
  if (usedParts.size !== parts.length)
    throw new Error('Each Codecheck part must belong to a module')
  for (const [pattern, name] of rules) {
    if (!knownModules.has(name))
      throw new Error(`Unknown Codecheck module ${name} for ${pattern}`)
  }
  const knownGoPackages = new Set()
  for (const [name, dependencies] of goPackages) {
    for (const dependency of dependencies) {
      if (!knownGoPackages.has(dependency))
        throw new Error(
          `Go package dependency ${dependency} must precede ${name}`
        )
    }
    knownGoPackages.add(name)
  }
}

validateMap()

export function fullPlan(reason, unmatched = []) {
  return {
    full: true,
    forced: true,
    reason,
    parts: new Set(parts),
    goPackages: new Set([allGoPackages]),
    unmatched
  }
}

export function planFor(files, reason) {
  const affected = new Set()
  const apiFiles = []
  const unmatched = []
  for (const file of files) {
    const rule = rules.find(([pattern]) => pattern.test(file))
    if (rule) affected.add(rule[1])
    else unmatched.push(file)
    if (file.startsWith(apiPrefix)) apiFiles.push(file.slice(apiPrefix.length))
  }
  if (unmatched.length)
    return fullPlan(`unclassified paths: ${unmatched.join(', ')}`, unmatched)

  const selected = new Set()
  for (const [name, { dependencies, part }] of modules) {
    if (dependencies.some((dependency) => affected.has(dependency)))
      affected.add(name)
    if (part && affected.has(name)) selected.add(part)
  }
  let packages = new Set()
  if (affected.has('shared')) packages = new Set([allGoPackages])
  else if (selected.has('api')) packages = selectGoPackages(apiFiles)
  return {
    full: selected.size === parts.length,
    forced: false,
    reason,
    parts: selected,
    goPackages: packages,
    unmatched
  }
}

const zero = /^0{40}$/

export function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim()
}

function isAncestor(base, head) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', base, head], {
      stdio: 'ignore'
    })
    return true
  } catch {
    return false
  }
}

function resolve(rev) {
  try {
    return git('rev-parse', '--verify', '--quiet', `${rev}^{commit}`)
  } catch {
    return null
  }
}

export function changedFiles(base, head) {
  const output = git('diff', '--name-only', '--no-renames', '-z', base, head)
  return output.split('\0').filter(Boolean)
}

// Plans the range base..head. Anything except a plain fast-forward runs every part.
export function planRange(base, head, label) {
  const from = base && resolve(base)
  const to = resolve(head)
  if (!from || !to)
    return fullPlan(`${label}: base or head is not available locally`)
  if (!isAncestor(from, to))
    return fullPlan(
      `${label}: ${from.slice(0, 7)} is not an ancestor of ${to.slice(0, 7)}`
    )
  return planFor(
    changedFiles(from, to),
    `${label}: ${from.slice(0, 7)}..${to.slice(0, 7)}`
  )
}

// Git passes "<local ref> <local sha> <remote ref> <remote sha>" lines to pre-push.
function pushUpdates(lines) {
  return lines
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(/\s+/))
}

// A full run in the wrong checkout cannot verify the commits being pushed.
// Inspect every ref, even if the first one already requires a full run.
export function assertPushCheckout(lines) {
  const updates = pushUpdates(lines)
  const revisions = new Set()
  for (const update of updates) {
    const [, local] = update
    if (update.length !== 4 || !/^[0-9a-f]{40}$/.test(local))
      throw new Error('Cannot identify the commits on pre-push stdin.')
    if (!zero.test(local)) revisions.add(local)
  }
  if (!revisions.size) return

  const head = resolve('HEAD')
  for (const revision of revisions) {
    // Peel annotated tags so a branch and a tag at HEAD can travel together.
    if (!head || resolve(revision) !== head)
      throw new Error(
        `Pushed revision ${revision.slice(0, 12)} does not match HEAD. Push each commit separately from a clean worktree checked out at that commit.`
      )
  }
  if (
    git(
      'status',
      '--porcelain=v1',
      '--untracked-files=normal',
      '--ignore-submodules=none'
    )
  )
    throw new Error(
      'Pre-push needs a clean worktree. Check git status and commit or stash your changes, including untracked files, before pushing.'
    )
}

export function planPush(lines) {
  const updates = pushUpdates(lines)
  if (!updates.length) return fullPlan('pre-push: no refs on stdin')
  const plans = []
  for (const update of updates) {
    const [localRef, local, remoteRef, remote] = update
    if (update.length !== 4 || !local || !remote)
      return fullPlan('pre-push: unexpected stdin')
    if (zero.test(local)) continue
    if (zero.test(remote))
      return fullPlan(`pre-push: new remote ref ${remoteRef}`)
    plans.push(planRange(remote, local, `push ${localRef}`))
  }
  if (!plans.length) return planFor([], 'pre-push: only deletions')
  return merge(plans)
}

export function merge(plans) {
  const forced = plans.find((plan) => plan.forced)
  if (forced) return forced
  const selected = new Set(plans.flatMap((plan) => [...plan.parts]))
  const packages = new Set(plans.flatMap((plan) => [...plan.goPackages]))
  return {
    full: selected.size === parts.length,
    forced: false,
    reason: plans.map((plan) => plan.reason).join('; '),
    parts: selected,
    goPackages: packages.has(allGoPackages)
      ? new Set([allGoPackages])
      : packages,
    unmatched: []
  }
}

const candidate = 'refs/tags/universe-production-candidate'

// Codecheck on main compares with the last main commit that passed Codecheck,
// so a cancelled or failed run never leaves its changes unchecked.
export function planGitHub(env) {
  const event = env.GITHUB_EVENT_NAME
  if (event === 'pull_request') {
    const base = env.PR_BASE_SHA && resolve(env.PR_BASE_SHA)
    if (!base) return fullPlan('pull request base is not available')
    return planRange(git('merge-base', base, 'HEAD'), 'HEAD', 'pull request')
  }
  if (event !== 'push')
    return fullPlan(`event ${event ?? 'unknown'} always runs every part`)
  let push
  try {
    push = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'))
  } catch {
    return fullPlan('push event payload is not available')
  }
  if (push?.created === true || push?.forced === true)
    return fullPlan('new or force-pushed ref')
  const head = resolve('HEAD')
  if (
    push?.created !== false ||
    push.forced !== false ||
    !/^[0-9a-f]{40}$/.test(push.before) ||
    !head ||
    push.after !== head ||
    !isAncestor(push.before, head)
  )
    return fullPlan('push event does not establish a fast-forward to HEAD')
  if (env.GITHUB_REF === 'refs/heads/main')
    return planRange(candidate, head, 'main since the production candidate')
  const main = resolve('refs/remotes/origin/main')
  if (!main) return fullPlan('origin/main is not available')
  return planRange(
    git('merge-base', main, head),
    head,
    `${env.GITHUB_REF} since main`
  )
}
