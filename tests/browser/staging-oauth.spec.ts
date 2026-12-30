import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { addStagingSessionCookie, stagingOrigin } from './staging-fixture.js'

test.skip(process.env.UNIVERSE_TEST_STAGING !== '1', 'Needs the staging Worker')

test('Codex consent opens in the browser, binds the callback and can be revoked in settings', async ({
  page,
  request
}) => {
  const challenge = await request.get('/mcp')
  expect(challenge.headers()['www-authenticate']).toContain(
    stagingOrigin + '/.well-known/oauth-protected-resource/mcp'
  )
  const resource = await (
    await request.get('/.well-known/oauth-protected-resource/mcp')
  ).json()
  expect(resource.resource).toBe(stagingOrigin + '/mcp')
  expect(resource.scopes_supported).toEqual([
    'manage:universe',
    'read:universe',
    'read:travel'
  ])
  const metadata = await (
    await request.get('/.well-known/oauth-authorization-server')
  ).json()
  expect(metadata.issuer).toBe(stagingOrigin)
  const verifier = 'a'.repeat(48)
  const pkce = createHash('sha256').update(verifier).digest('base64url')
  const callbackId = createHash('sha256')
    .update(resource.resource)
    .digest()
    .subarray(0, 9)
    .toString('base64url')
  const callback = 'http://127.0.0.1:32345/callback/' + callbackId
  const params = new URLSearchParams({
    client_id: 'codex',
    state: 'synthetic-browser-state',
    response_type: 'code',
    resource: resource.resource,
    redirect_uri: callback,
    code_challenge: pkce,
    code_challenge_method: 'S256'
  })
  const authorize = metadata.authorization_endpoint + '?' + params.toString()
  let probes = 0
  let unavailable = true
  await page.route('**/api/login/session', (route) => {
    probes++
    return unavailable ? route.abort() : route.continue()
  })
  await page.goto(authorize)
  const retry = page.getByRole('button', { name: 'Повторить' })
  await expect(retry).toBeVisible()
  await retry.click()
  await expect.poll(() => probes).toBeGreaterThanOrEqual(2)
  await expect(retry).toBeVisible()
  unavailable = false
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page.getByRole('button', { name: 'Получить код' })).toBeVisible()
  await expect(retry).toBeHidden()
  await expect(
    page.getByRole('button', { name: 'Разрешить доступ' })
  ).toBeHidden()
  await page.route('**/api/login/request', (route) =>
    route.fulfill({ json: { challenge: 'codex-login' } })
  )
  let consentUnavailable = true
  await page.route('**/api/v1/oauth/consent?*', (route) =>
    consentUnavailable && route.request().method() === 'GET'
      ? route.fulfill({ status: 503 })
      : route.continue()
  )
  let verified = 0
  await page.route('**/api/login/verify', async (route) => {
    verified++
    await addStagingSessionCookie(
      page.context(),
      'universe-browser-other-session'
    )
    await route.fulfill({ json: { ok: true } })
  })
  await page.locator('#email').fill('second@example.invalid')
  await page.getByRole('button', { name: 'Получить код' }).click()
  await page.locator('#code').fill('012345')
  await expect(page.locator('#status')).toContainText('Вход выполнен')
  await expect(page.locator('#code')).toBeHidden()
  expect(
    await page.evaluate(() => localStorage.getItem('universe:logout'))
  ).toMatch(/^login\./)
  consentUnavailable = false
  await retry.click()
  await expect(
    page.getByText('Аккаунт Universe · second@example.invalid')
  ).toBeVisible()
  await expect(
    page.getByRole('heading', { name: 'Доступ к разделам Universe' })
  ).toBeVisible()
  expect(verified).toBe(1)
  await page.route(callback + '?*', (route) =>
    route.fulfill({ body: 'Local Codex client' })
  )
  await page.getByRole('button', { name: 'Отмена' }).click()
  await page.waitForURL(callback + '?*')
  expect(new URL(page.url()).searchParams.get('error')).toBe('access_denied')
  await page.goto(authorize)
  await page.getByRole('button', { name: 'Разрешить доступ' }).click()
  await page.waitForURL(callback + '?*')
  const result = new URL(page.url()).searchParams
  expect(result.get('iss')).toBe(stagingOrigin)
  expect(result.get('state')).toBe(params.get('state'))
  const tokenResponse = await request.post(metadata.token_endpoint, {
    form: {
      client_id: 'codex',
      grant_type: 'authorization_code',
      code_verifier: verifier,
      code: result.get('code')!,
      redirect_uri: callback,
      resource: resource.resource
    }
  })
  expect(tokenResponse.ok()).toBeTruthy()
  expect(tokenResponse.headers()['cache-control']).toContain('no-store')
  const tokens = await tokenResponse.json()
  expect(tokens.scope).toBe('manage:universe')
  expect(tokens.refresh_token).toBeTruthy()
  const refresh = (token: string) =>
    request.post(metadata.token_endpoint, {
      form: {
        client_id: 'codex',
        grant_type: 'refresh_token',
        refresh_token: token
      }
    })
  const renewed = await refresh(tokens.refresh_token)
  expect(renewed.ok()).toBeTruthy()
  const next = await renewed.json()
  expect(next.refresh_token).not.toBe(tokens.refresh_token)
  await page.goto('/login')
  await page
    .getByRole('button', { name: 'Отключить доступ ко всем разделам' })
    .first()
    .click()
  await expect(page.locator('#status')).toHaveText('Доступ отключён.')
  expect((await refresh(next.refresh_token)).status()).toBe(400)
})

test('ChatGPT authorizes only itinerary reads on the staging proxy', async ({
  page,
  context
}) => {
  await addStagingSessionCookie(context, 'universe-browser-other-session')
  const callback = 'https://chatgpt.com/connector_platform_oauth_redirect'
  await page.route(callback + '?*', (route) =>
    route.fulfill({ body: 'Test callback' })
  )
  const params = new URLSearchParams({
    client_id: 'chatgpt',
    response_type: 'code',
    resource: stagingOrigin + '/mcp',
    redirect_uri: callback,
    state: 'travel-state',
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256')
      .update('x'.repeat(48))
      .digest('base64url'),
    scope: 'manage:universe read:travel'
  })
  await page.goto('/api/oauth/authorize?' + params.toString())
  await expect(
    page.getByRole('heading', { name: 'Подключить ChatGPT' })
  ).toBeVisible()
  await expect(
    page.getByRole('heading', { name: 'Чтение поездок' })
  ).toBeVisible()
  await expect(
    page.getByText('Аккаунт Universe · second@example.invalid')
  ).toBeVisible()
  await expect(page.locator('#consent-full')).toBeHidden()
  await expect(page.locator('#consent-sort')).toBeHidden()
  await expect(page.locator('#consent-read')).toBeHidden()
  await page.getByRole('button', { name: 'Отмена' }).click()
  await page.waitForURL(callback + '?*')
  const result = new URL(page.url()).searchParams
  expect(result.get('state')).toBe('travel-state')
  expect(result.get('iss')).toBe(stagingOrigin)
  expect(result.get('error')).toBe('access_denied')
  expect(result.has('code')).toBe(false)
})

test('ChatGPT receives authorization errors through the staging proxy', async ({
  request
}) => {
  const callback = 'https://chatgpt.com/connector_platform_oauth_redirect'
  const state = 'authorization error + original=&state'
  const params = new URLSearchParams({
    client_id: 'chatgpt',
    response_type: 'code',
    resource: stagingOrigin + '/mcp',
    redirect_uri: callback,
    state,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256')
      .update('z'.repeat(48))
      .digest('base64url'),
    scope: 'read:universe'
  })
  for (const [key, value, error] of [
    ['scope', 'manage:universe', 'invalid_scope'],
    ['code_challenge_method', 'plain', 'invalid_request'],
    ['resource', '', 'invalid_target']
  ]) {
    const query = new URLSearchParams(params)
    query.set(key, value)
    const response = await request.get('/api/oauth/authorize?' + query, {
      maxRedirects: 0
    })
    expect(response.status()).toBe(302)
    expect(response.headers().location).toBe(
      callback + '?' + new URLSearchParams({ error, iss: stagingOrigin, state })
    )
  }
})

test('ChatGPT requests read-only access to every section through OAuth discovery', async ({
  page,
  context,
  request
}) => {
  await addStagingSessionCookie(context, 'universe-browser-other-session')
  const resource = await (
    await request.get('/.well-known/oauth-protected-resource/mcp')
  ).json()
  const callback = 'https://chatgpt.com/connector_platform_oauth_redirect'
  await page.route(callback + '?*', (route) =>
    route.fulfill({ body: 'Test callback' })
  )
  const params = new URLSearchParams({
    client_id: 'chatgpt',
    response_type: 'code',
    resource: resource.resource,
    redirect_uri: callback,
    state: 'universe-read-state',
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256')
      .update('y'.repeat(48))
      .digest('base64url'),
    scope: resource.scopes_supported.join(' ')
  })
  await page.goto('/api/oauth/authorize?' + params.toString())
  await expect(
    page.getByRole('heading', { name: 'Чтение всех разделов Universe' })
  ).toBeVisible()
  await expect(
    page.getByText('Аккаунт Universe · second@example.invalid')
  ).toBeVisible()
  await expect(page.locator('#consent-read')).toContainText(
    'платёжные реквизиты'
  )
  await expect(page.locator('#consent-read')).toContainText(
    'медицинские сведения'
  )
  await expect(page.locator('#consent-full')).toBeHidden()
  await expect(page.locator('#consent-sort')).toBeHidden()
  await expect(page.locator('#consent-travel')).toBeHidden()
  await page.getByRole('button', { name: 'Разрешить доступ' }).click()
  await page.waitForURL(callback + '?*')
  const result = new URL(page.url()).searchParams
  expect(result.get('state')).toBe('universe-read-state')
  expect(result.get('iss')).toBe(stagingOrigin)
  expect(result.get('code')).toBeTruthy()
  expect(result.has('error')).toBe(false)
})
