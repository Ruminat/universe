import standard from 'prettier-config-standard' with { type: 'json' }

/** @type {import('prettier').Config} */
export default {
  .../** @type {import('prettier').Config} */ (standard),
  plugins: ['prettier-plugin-astro'],
  overrides: [{ files: '*.astro', options: { parser: 'astro' } }]
}
