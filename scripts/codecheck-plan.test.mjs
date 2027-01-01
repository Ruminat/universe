import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import {
  fullPlan,
  planFor,
  planGitHub,
  planPush,
  planRange
} from './codecheck-plan.mjs'

const partsOf = (files) => [...planFor(files).parts].sort()
const everything = ['android', 'api', 'browser', 'ui', 'web', 'worker']
const apiRuntimeParts = ['android', 'api', 'browser', 'web']
const allGoPackages = new Set(['./...'])

describe('path map', () => {
  test('web runs its own checks, UI, browser and Worker', () => {
    for (const file of [
      'apps/web/src/widgets/Billing.tsx',
      'apps/web/src/widgets/Trip.tsx',
      'apps/web/src/layouts/Base.astro'
    ])
      assert.deepEqual(
        partsOf([file]),
        ['browser', 'ui', 'web', 'worker'],
        file
      )
  })

  test('the Prettier config is included in the web typecheck', () => {
    assert.deepEqual(partsOf(['prettier.config.mjs']), ['web'])
  })

  test('root API sources and embedded resources select their clients and root Go tests', () => {
    for (const file of ['apps/api/vault.go', 'apps/api/email/login.html']) {
      assert.deepEqual(partsOf([file]), apiRuntimeParts, file)
      assert.deepEqual(planFor([file]).goPackages, new Set(['.']), file)
    }
  })

  test('API documentation runs common checks and leaves a Go selection unchanged', () => {
    const docs = 'docs/api.md'
    const plan = planFor([docs])
    assert.equal(plan.forced, false)
    assert.equal(plan.parts.size, 0)
    assert.equal(plan.goPackages.size, 0)
    for (const file of [
      'apps/api/vault.go',
      'apps/api/internal/storage/migrate.go'
    ]) {
      assert.deepEqual(planFor([docs, file]), planFor([file]), file)
    }
  })

  test('the state key definition checks its Go package and its consumers', () => {
    const expected = new Set([
      './internal/statekey',
      './internal/storage',
      './internal/mcpserver',
      './cmd/import-universe',
      './cmd/migrate-storage',
      './cmd/universe-mcp',
      '.'
    ])
    for (const file of [
      'apps/api/internal/statekey/key.go',
      'apps/api/internal/statekey/validate.go'
    ]) {
      assert.deepEqual(partsOf([file]), apiRuntimeParts, file)
      assert.deepEqual(planFor([file]).goPackages, expected, file)
    }
  })

  test('the Go planner test runs API and browser checks', () => {
    const file = 'scripts/codecheck-go-plan.test.mjs'
    assert.deepEqual(partsOf([file]), ['api', 'browser'])
    assert.deepEqual(planFor([file]).goPackages, allGoPackages)
    assert.deepEqual(
      planFor([file, 'apps/api/vault.go']).goPackages,
      new Set(['.'])
    )
  })

  test('Go test sources and the linter config select API and browser', () => {
    for (const file of [
      'apps/api/vault_test.go',
      'apps/api/internal/storage/migrate_test.go',
      'apps/api/login/main_test.go',
      'apps/api/.golangci.yml'
    ])
      assert.deepEqual(partsOf([file]), ['api', 'browser'], file)
    assert.deepEqual(
      planFor(['apps/api/vault_test.go']).goPackages,
      new Set(['.'])
    )
  })

  test('storage sources and embedded migrations run storage and its consumers', () => {
    const expected = new Set([
      './internal/storage',
      './internal/mcpserver',
      './cmd/import-universe',
      './cmd/migrate-storage',
      './cmd/universe-mcp',
      '.'
    ])
    for (const file of [
      'apps/api/internal/storage/migrate.go',
      'apps/api/internal/storage/migrations/universe/010.sql'
    ]) {
      assert.deepEqual(partsOf([file]), apiRuntimeParts, file)
      assert.deepEqual(planFor([file]).goPackages, expected, file)
    }
  })

  test('changes to MCP select the root tests that import MCP', () => {
    assert.deepEqual(
      planFor(['apps/api/internal/mcpserver/server.go']).goPackages,
      new Set(['./internal/mcpserver', './cmd/universe-mcp', '.'])
    )
  })

  test('shared runtime files and unknown API paths check clients and every Go package', () => {
    for (const file of [
      'apps/api/go.mod',
      'apps/api/go.sum',
      'apps/api/internal/new-package/main.go',
      'apps/api/internal/storage/nested/main.go',
      'apps/api/README.md',
      'apps/api/runtime/new-input.txt',
      'apps/api/login/main.go',
      'apps/api/login/nested/settings.js',
      'apps/api/login/new-input.json'
    ]) {
      const plan = planFor([file])
      assert.deepEqual([...plan.parts].sort(), apiRuntimeParts, file)
      assert.equal(plan.forced, false, file)
      assert.deepEqual(plan.goPackages, allGoPackages, file)
      assert.deepEqual(
        planFor(['apps/api/vault.go', file]).goPackages,
        allGoPackages,
        file
      )
    }
    assert.deepEqual(fullPlan('manual').goPackages, allGoPackages)
    assert.equal(
      planFor(['apps/web/src/widgets/Billing.tsx']).goPackages.size,
      0
    )
  })

  test('shared login resources select consumers of API and web transitively', () => {
    for (const file of [
      'apps/api/login/account.js',
      'apps/api/login/account.d.ts',
      'apps/api/login/account.css',
      'apps/api/login/email.html',
      'apps/api/login/settings.html',
      'apps/api/login/login-orbit.webp'
    ]) {
      assert.deepEqual(
        partsOf([file]),
        ['api', 'browser', 'ui', 'web', 'worker'],
        file
      )
      assert.deepEqual(planFor([file]).goPackages, new Set(['.']), file)
    }
  })

  test('Android runs only Android', () => {
    assert.deepEqual(partsOf(['apps/android/app/build.gradle.kts']), [
      'android'
    ])
    assert.deepEqual(partsOf(['scripts/check-vault-interop.mjs']), ['android'])
  })

  test('web sources read by Android also run Android', () => {
    for (const file of [
      'apps/web/package.json',
      'apps/web/src/layouts/palette.css',
      'apps/web/src/lib/vault.ts'
    ])
      assert.deepEqual(
        partsOf([file]),
        ['android', 'browser', 'ui', 'web', 'worker'],
        file
      )
  })

  test('UI tests run only UI', () => {
    for (const file of ['tests/ui/billing.spec.ts', 'playwright.ui.config.ts'])
      assert.deepEqual(partsOf([file]), ['ui'], file)
  })

  test('stand sources run UI and web checks', () => {
    for (const file of [
      'apps/web/astro.ui.config.ts',
      'apps/web/src/ui-stand/billing.astro'
    ])
      assert.deepEqual(partsOf([file]), ['ui', 'web'], file)
  })

  test('the web asset audit runs only Worker', () => {
    assert.deepEqual(partsOf(['deploy/audit-web-assets.py']), ['worker'])
  })

  test('shared Playwright inputs run UI and browser', () => {
    for (const file of ['tests/tsconfig.json', 'scripts/playwright.sh'])
      assert.deepEqual(partsOf([file]), ['browser', 'ui'], file)
  })

  test('browser and staging infrastructure', () => {
    for (const file of [
      'tests/browser/login.spec.ts',
      'tests/staging/edge.sh',
      'playwright.config.ts',
      'scripts/visual-api.sh',
      'scripts/preview-flashcards.mjs'
    ])
      assert.deepEqual(partsOf([file]), ['browser'])
    assert.deepEqual(partsOf(['deploy/staging/worker.mjs']), [
      'browser',
      'worker'
    ])
    assert.deepEqual(partsOf(['deploy/staging/README.md']), [])
  })

  test('the validated module graph selects all parts from shared inputs', () => {
    for (const file of [
      'package-lock.json',
      'package.json',
      'mise.toml',
      '.gitignore',
      '.github/workflows/codecheck.yml',
      '.github/actions/setup/action.yml',
      '.husky/pre-push',
      'scripts/codecheck.mjs',
      'scripts/codecheck-plan.mjs'
    ]) {
      const plan = planFor([file])
      assert.equal(plan.full, true, file)
      assert.equal(plan.forced, false, file)
      assert.deepEqual([...plan.parts].sort(), everything, file)
      assert.deepEqual(plan.goPackages, allGoPackages, file)
    }
  })

  test('unknown paths force a full run', () => {
    for (const file of [
      'scripts/new-tool.sh',
      'apps/new-app/main.c',
      'tests/new/x.py',
      'tests/browser.md',
      'deploy/nginx.conf.validate.sh'
    ]) {
      const plan = planFor(['apps/api/vault.go', file])
      assert.equal(plan.full, true, file)
      assert.equal(plan.forced, true, file)
      assert.deepEqual(plan.unmatched, [file])
      assert.deepEqual([...plan.parts].sort(), everything, file)
      assert.deepEqual(plan.goPackages, allGoPackages, file)
    }
  })

  test('documentation and deploy-only files run only the common checks', () => {
    assert.deepEqual(
      partsOf([
        'README.md',
        'ci/README.md',
        'tasks/faster-checks-and-release.md',
        'docs/storage.md',
        'deploy/wrangler.production.jsonc',
        'deploy/production/build-backend.sh',
        'tests/production/test_release.py',
        'deploy/security-headers.conf',
        'deploy/origin/install.sh',
        '.github/workflows/deploy-api-staging.yml',
        '.github/workflows/deploy-web-staging.yml',
        '.github/workflows/deploy-production.yml'
      ]),
      []
    )
  })

  test('formatting helpers and planner tests run only the common checks', () => {
    for (const file of [
      'scripts/prettier-cached.mjs',
      'scripts/prettier-cached.test.mjs',
      'scripts/codecheck-plan.test.mjs'
    ])
      assert.deepEqual(partsOf([file]), [], file)
  })
})

describe('change ranges', () => {
  const cwd = process.cwd()
  let repository
  const run = (...args) =>
    execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim()
  const commit = (file) => {
    const path = join(repository, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${file} ${Math.random()}\n`)
    run('add', '.')
    run('commit', '--quiet', '-m', file)
    return run('rev-parse', 'HEAD')
  }
  const zero = '0'.repeat(40)
  let base, web, api
  const hook = (input, env = {}) => {
    const result = spawnSync('sh', ['.husky/pre-push'], {
      cwd: repository,
      input: input + '\n',
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${repository}/.git:${process.env.PATH}`,
        UNIVERSE_CODECHECK_FULL: '0',
        ...env
      }
    })
    assert.ifError(result.error)
    return result
  }
  const githubPush = (overrides = {}, ref = 'refs/heads/main') => {
    const path = join(repository, '.git/push-event.json')
    writeFileSync(
      path,
      JSON.stringify({
        before: web,
        after: api,
        created: false,
        forced: false,
        ...overrides
      })
    )
    return {
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: ref,
      GITHUB_EVENT_PATH: path
    }
  }

  before(() => {
    repository = mkdtempSync(join(tmpdir(), 'codecheck-plan-'))
    run('init', '--quiet', '--initial-branch=main')
    run('config', 'user.email', 'test@example.invalid')
    run('config', 'user.name', 'Test')
    for (const file of [
      '.husky/pre-push',
      'scripts/codecheck.mjs',
      'scripts/codecheck-plan.mjs'
    ]) {
      mkdirSync(join(repository, dirname(file)), { recursive: true })
      copyFileSync(
        new URL('../' + file, import.meta.url),
        join(repository, file)
      )
    }
    // Exercise the real hook and runner without running builds in the fixture.
    writeFileSync(
      join(repository, '.git/npm'),
      '#!/bin/sh\n' +
        'if [ "$2" = "test:go" ]; then echo "Go test selector: $UNIVERSE_CODECHECK_GO_PACKAGES"; fi\n' +
        'if [ "$EDIT_DURING_CHECK" = 1 ]; then echo edit >> README.md; fi\n',
      { mode: 0o755 }
    )
    writeFileSync(join(repository, '.gitignore'), 'build/\n')
    base = commit('README.md')
    web = commit('apps/web/src/a.ts')
    api = commit('apps/api/a.go')
    process.chdir(repository)
  })

  after(() => {
    process.chdir(cwd)
    rmSync(repository, { recursive: true, force: true })
  })

  test('fast-forward push checks only the pushed commits', () => {
    const plan = planPush([`refs/heads/main ${api} refs/heads/main ${web}`])
    assert.equal(plan.forced, false)
    assert.deepEqual([...plan.parts].sort(), apiRuntimeParts)
  })

  test('a push covers every commit since the remote head', () => {
    const plan = planPush([`refs/heads/main ${api} refs/heads/main ${base}`])
    assert.deepEqual([...plan.parts].sort(), everything)
  })

  test('multiple ref updates combine their Go packages and honor the full Go selection', (t) => {
    t.after(() => run('checkout', '--quiet', 'main'))
    run('checkout', '--quiet', '--detach', api)
    const reader = commit('apps/api/internal/reader/reader.go')
    const migrate = commit('apps/api/cmd/migrate-storage/main.go')
    const unknown = commit('apps/api/internal/new-package/main.go')
    const updates = [
      `refs/heads/reader ${reader} refs/heads/reader ${api}`,
      `refs/heads/migrate ${migrate} refs/heads/migrate ${reader}`
    ]
    assert.deepEqual(
      planPush(updates).goPackages,
      new Set([
        './internal/reader',
        './internal/mcpserver',
        './cmd/universe-mcp',
        './cmd/migrate-storage',
        '.'
      ])
    )
    assert.deepEqual(
      planPush([
        ...updates,
        `refs/heads/unknown ${unknown} refs/heads/unknown ${migrate}`
      ]).goPackages,
      allGoPackages
    )
  })

  test('new refs, rewritten history and unknown commits run everything', () => {
    for (const line of [
      `refs/heads/main ${api} refs/heads/feature ${zero}`,
      `refs/heads/main ${web} refs/heads/main ${api}`,
      `refs/heads/main ${api} refs/heads/main ${'1'.repeat(40)}`,
      'garbage'
    ]) {
      const plan = planPush([line])
      assert.ok(plan.forced, line)
      assert.deepEqual(plan.goPackages, allGoPackages, line)
    }
    assert.ok(planPush([]).forced)
    assert.ok(
      planPush([
        `refs/heads/main ${api} refs/heads/main ${web}`,
        `refs/heads/x ${api} refs/heads/x ${zero}`
      ]).forced
    )
  })

  test('deleting a remote ref runs only the common checks', () => {
    const plan = planPush([`(delete) ${zero} refs/heads/old ${api}`])
    assert.equal(plan.forced, false)
    assert.equal(plan.parts.size, 0)
  })

  test('pre-push refuses any other revision, even on new refs and forced full runs', () => {
    const other = `refs/heads/other ${web} refs/heads/other ${base}`
    for (const result of [
      hook(other),
      hook(other, { UNIVERSE_CODECHECK_FULL: '1' }),
      hook(`refs/heads/main ${api} refs/heads/new ${zero}\n${other}`)
    ]) {
      assert.equal(result.status, 1)
      assert.match(result.stderr, /does not match HEAD/)
      assert.doesNotMatch(result.stdout, /npm run|Passed/)
    }
  })

  test('pre-push accepts multiple refs at HEAD and ignored build output', () => {
    mkdirSync('build')
    writeFileSync('build/output', 'ignored')
    run('tag', '-a', 'release', '-m', 'release')
    const tag = run('rev-parse', 'refs/tags/release')
    const result = hook(
      `refs/heads/main ${api} refs/heads/main ${web}\nrefs/tags/release ${tag} refs/tags/release ${zero}`
    )
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /npm run codecheck:android/)
    assert.match(result.stdout, /Go test selector: \.\/\.\.\.\n/)
    assert.match(result.stdout, /Passed/)
  })

  test('pre-push passes the Go selection and checks the API clients', () => {
    const result = hook(`refs/heads/main ${api} refs/heads/main ${web}`, {
      UNIVERSE_CODECHECK_GO_PACKAGES: './...'
    })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /Go test selector: \.\n/)
    assert.match(result.stdout, /npm run codecheck:android/)
    assert.doesNotMatch(result.stdout, /npm run codecheck:(ui|worker)/)
  })

  test('pre-push checks the index and worktree before and after checks, except for deletions', (t) => {
    const update = `refs/heads/main ${api} refs/heads/main ${web}`
    const extra = 'apps/api/extra.go'
    t.after(() => {
      rmSync(extra, { force: true })
      run('restore', '--source=HEAD', '--staged', '--worktree', 'README.md')
    })
    const dirty = (result) => {
      assert.equal(result.status, 1)
      assert.match(result.stderr, /clean worktree/)
      assert.doesNotMatch(result.stdout, /Passed/)
    }
    writeFileSync(extra, 'untracked')
    dirty(hook(update))
    rmSync(extra)
    const changed = hook(update, { EDIT_DURING_CHECK: '1' })
    assert.match(changed.stdout, /npm run test:go/)
    dirty(changed)
    dirty(hook(update))
    run('add', 'README.md')
    dirty(hook(update, { UNIVERSE_CODECHECK_FULL: '1' }))
    const deletion = hook(`(delete) ${zero} refs/heads/old ${api}`)
    assert.equal(deletion.status, 0, deletion.stderr)
    assert.match(deletion.stdout, /only deletions/)
  })

  test('ranges compare commits, not the working tree', () => {
    assert.deepEqual(
      [...planRange(web, api, 'test').parts].sort(),
      apiRuntimeParts
    )
    assert.ok(planRange('missing', api, 'test').forced)
  })

  test('main uses the last tested production candidate', () => {
    const env = githubPush()
    assert.ok(planGitHub(env).forced)
    run('tag', 'universe-production-candidate', base)
    assert.deepEqual([...planGitHub(env).parts].sort(), everything)
    run('tag', '-f', 'universe-production-candidate', web)
    assert.deepEqual([...planGitHub(env).parts].sort(), apiRuntimeParts)
  })

  test('a regular branch push compares with its merge base on main', () => {
    run('update-ref', 'refs/remotes/origin/main', web)
    const plan = planGitHub(githubPush({}, 'refs/heads/topic'))
    assert.equal(plan.forced, false)
    assert.deepEqual([...plan.parts].sort(), apiRuntimeParts)
  })

  test('pre-push and GitHub choose the same parts for the same range', () => {
    const ref = 'refs/heads/topic'
    run('update-ref', 'refs/remotes/origin/main', web)
    const push = planPush([`${ref} ${api} ${ref} ${web}`])
    const env = githubPush({}, ref)
    const github = planGitHub(env)
    assert.equal(push.forced, false)
    assert.equal(github.forced, false)
    assert.deepEqual(github.parts, push.parts)
    assert.deepEqual(github.goPackages, push.goPackages)
    const output = join(repository, '.git/github-output')
    execFileSync(process.execPath, ['scripts/codecheck.mjs', '--github'], {
      env: {
        ...process.env,
        ...env,
        GITHUB_OUTPUT: output,
        UNIVERSE_CODECHECK_FULL: '0'
      }
    })
    const outputs = readFileSync(output, 'utf8').split('\n')
    for (const key of [
      'api=true',
      'browser=true',
      'web=true',
      'ui=false',
      'worker=false',
      'go_packages=.'
    ])
      assert.ok(outputs.includes(key), key)
  })

  test('new branches and forced updates run everything even with a usable base', () => {
    for (const ref of ['refs/heads/main', 'refs/heads/topic']) {
      for (const fields of [
        { created: true, before: zero },
        { forced: true }
      ]) {
        const plan = planGitHub(githubPush(fields, ref))
        assert.ok(plan.forced)
        assert.deepEqual([...plan.parts].sort(), everything)
      }
    }
  })

  test('pushes without a verifiable fast-forward run everything', () => {
    assert.ok(planGitHub({ GITHUB_EVENT_NAME: 'push' }).forced)
    for (const fields of [
      { forced: undefined },
      { before: zero },
      { before: '1'.repeat(40) },
      { after: web }
    ]) {
      const plan = planGitHub(githubPush(fields))
      assert.ok(plan.forced)
      assert.deepEqual([...plan.parts].sort(), everything)
    }
  })

  test('manual, reusable and unknown events run everything', () => {
    for (const event of ['workflow_dispatch', 'schedule', undefined])
      assert.ok(planGitHub({ GITHUB_EVENT_NAME: event }).forced)
  })

  test('pull requests check the whole branch', () => {
    const plan = planGitHub({
      GITHUB_EVENT_NAME: 'pull_request',
      PR_BASE_SHA: base
    })
    assert.deepEqual([...plan.parts].sort(), everything)
  })
})
