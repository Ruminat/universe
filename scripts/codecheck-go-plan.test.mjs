import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { planFor } from './codecheck-plan.mjs'

for (const tags of [[], ['-tags=phrasebook_prepare']]) {
  test(`Go package selection matches go list ${tags[0] ?? '(default)'}`, () => {
    const format =
      '{{.ImportPath}}{{range .Imports}} {{.}}{{end}}' +
      '{{range .TestImports}} {{.}}{{end}}{{range .XTestImports}} {{.}}{{end}}'
    const listing = execFileSync(
      'go',
      ['list', ...tags, '-f', format, './...'],
      {
        cwd: new URL('../apps/api/', import.meta.url),
        encoding: 'utf8'
      }
    )
    const imports = new Map(
      listing
        .trim()
        .split('\n')
        .map((line) => {
          const [name, ...dependencies] = line.split(' ')
          return [name, dependencies]
        })
    )
    const packageDirectory = (name) => name.slice('universe-api'.length)
    for (const changed of imports.keys()) {
      const consumers = new Set([changed])
      for (const dependency of consumers) {
        for (const [name, dependencies] of imports)
          if (dependencies.includes(dependency)) consumers.add(name)
      }
      const plan = planFor([`apps/api${packageDirectory(changed)}/changed.go`])
      assert.deepEqual(
        plan.goPackages,
        new Set([...consumers].map((name) => `.${packageDirectory(name)}`)),
        changed
      )
    }
  })
}
