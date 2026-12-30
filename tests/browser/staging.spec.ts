import { fixturePinPath } from './card-fixture.js'
import { expect, test } from '@playwright/test'
import { addStagingSessionCookie, stagingOrigin } from './staging-fixture.js'

test.skip(process.env.UNIVERSE_TEST_STAGING !== '1', 'Needs the staging Worker')

test('Staging serves anonymized static assets with CSP and bypasses API caches', async ({
  page,
  request
}) => {
  await addStagingSessionCookie(
    page.context(),
    'universe-browser-fixture-session'
  )
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })

  const redirect = await request.get('/flashcards', { maxRedirects: 0 })
  expect(redirect.status()).toBe(308)
  expect(redirect.headers().location).toBe('/flashcards/')
  const html = await page.goto('/')
  expect(html?.headers()['content-security-policy']).toContain("'sha256-")
  expect(html?.headers()['x-robots-tag']).toContain('noindex')
  expect(html?.headers()['cache-control']).toContain('no-store')
  expect(await html?.text()).not.toContain('Маркер Альфа')
  await expect(
    page.locator('[data-content-view] [data-fold]').first()
  ).toBeAttached()
  expect(errors).toEqual([])

  const script = (await html?.text())?.match(/\/_astro\/[\w.-]+\.js/)?.[0]
  expect(script).toBeDefined()
  const asset = await request.get(script!)
  expect(asset.ok()).toBe(true)
  expect(asset.headers()['cache-control']).toContain('immutable')
  expect((await request.get('/_astro/missing.js')).status()).toBe(404)
  expect((await request.get('/internal/v1/content/document')).status()).toBe(
    404
  )
  const stopped = await request.get('http://127.0.0.1:18491/api/health')
  expect(stopped.status()).toBe(403)
  const fakeOriginToken = await request.get(
    'http://127.0.0.1:18491/api/health',
    { headers: { 'X-Universe-Origin-Token': 'forged' } }
  )
  expect(fakeOriginToken.status()).toBe(403)
  const denied = await request.get('/api/v1/content/medicine')
  expect(denied.status()).toBe(401)
  expect(denied.headers()['cache-control']).toContain('no-store')
  const session = await page.request.get('/api/login/session')
  expect(session.status()).toBe(200)
  const { context: sessionContext } = await session.json()
  const headers = { 'X-Universe-Session': sessionContext }
  const summary = await page.request.get('/api/v1/content-summary', { headers })
  expect(summary.status()).toBe(200)
  const { version } = await summary.json()
  expect(typeof version).toBe('string')
  const unchanged = await page.request.get('/api/v1/content-summary', {
    headers,
    params: { since: version }
  })
  expect(unchanged.status()).toBe(200)
  expect(unchanged.headers()['cache-control']).toContain('no-store')
  const payload = await unchanged.json()
  expect(payload).toMatchObject({ version, unchanged: true })
  expect(payload).not.toHaveProperty('kinds')
  const csrf = await page.request.patch('/api/state', {
    headers: { Origin: 'https://external.example.invalid' },
    data: { test: true }
  })
  expect(csrf.status()).toBe(403)
  expect(csrf.headers()['access-control-allow-origin']).toBeUndefined()
  expect(
    (
      await page.request.put(fixturePinPath, { data: Buffer.alloc(513 * 1024) })
    ).status()
  ).toBe(413)
})

test('Staging MCP uses Bearer, preserves stream headers and forwards each event', async ({
  request,
  page
}) => {
  expect((await request.get('/mcp')).status()).toBe(401)
  const originProbe = await request.get('/mcp', {
    headers: { Authorization: 'Bearer universe-smoke-invalid' }
  })
  expect(originProbe.status()).toBe(401)
  expect(await originProbe.text()).toBe('MCP bearer required\n')
  const modern = await request.post('/mcp', {
    headers: {
      Authorization: 'Bearer synthetic-mcp-fixture',
      'Mcp-Protocol-Version': '2026-07-28',
      'Mcp-Method': 'tools/call',
      'Mcp-Name': 'test_tool'
    },
    data: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'test_tool', arguments: {} }
    }
  })
  expect(modern.status()).toBe(200)
  const headers = {
    Authorization: 'Bearer synthetic-mcp-fixture',
    Accept: 'text/event-stream',
    'Mcp-Protocol-Version': '2025-06-18',
    'Mcp-Session-Id': 'fixture-session',
    'Last-Event-ID': 'previous',
    Cookie: 'universe=should-not-reach-mcp'
  }
  expect(
    (
      await request.get('/mcp', {
        headers: { ...headers, Origin: 'https://external.example.invalid' }
      })
    ).status()
  ).toBe(403)
  expect(
    (
      await request.get('/mcp', {
        headers: { ...headers, 'Sec-Fetch-Site': 'cross-site' }
      })
    ).status()
  ).toBe(403)
  expect(
    (
      await request.get('/mcp', {
        headers: { ...headers, Authorization: 'Bearer wrong' }
      })
    ).status()
  ).toBe(401)

  // Chromium exposes the fetch stream before the origin closes its SSE response.
  await page.goto(stagingOrigin + '/')
  const stream = await page.evaluate(async (headers) => {
    const response = await fetch('/mcp', { headers })
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    const first = decoder.decode((await reader.read()).value)
    let rest = ''
    for (
      let chunk = await reader.read();
      !chunk.done;
      chunk = await reader.read()
    )
      rest += decoder.decode(chunk.value)
    return {
      status: response.status,
      cache: response.headers.get('cache-control'),
      session: response.headers.get('mcp-session-id'),
      first,
      rest
    }
  }, headers)
  expect(stream.status).toBe(200)
  expect(stream.cache).toContain('no-store')
  expect(stream.session).toBe('fixture-session')
  expect(stream.first).toContain('data: first')
  expect(stream.first).not.toContain('data: second')
  expect(stream.rest).toContain('data: second')
  expect(await page.context().cookies()).toEqual([])
})
