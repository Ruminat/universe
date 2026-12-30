import manifest from './asset-manifest.generated.json'

const pages = new Set(manifest.pages)
const publicFiles = new Set(manifest.publicFiles)
const assets = new Set(manifest.assets)
const dynamicSpacePage = /^\/p\/[a-z0-9][a-z0-9_-]{0,79}\/$/
const dynamicSpacePageNoSlash = /^\/p\/[a-z0-9][a-z0-9_-]{0,79}$/
const noStore = 'private, no-store'
const immutable = 'public, max-age=31536000, immutable'
const chatGPTCallback = 'https://chatgpt.com/connector_platform_oauth_redirect'
const googleAuthPrefix = 'https://accounts.google.com/o/oauth2/v2/auth?'
const chatGPTAuthorizationErrors = new Set([
  'invalid_request',
  'invalid_scope',
  'invalid_target'
])
const apiHeaders = [
  'Accept',
  'Authorization',
  'Content-Type',
  'Cookie',
  'Idempotency-Key',
  'Origin',
  'Sec-Fetch-Site',
  'X-Universe-Session'
]
const mcpHeaders = [
  'Accept',
  'Authorization',
  'Content-Type',
  'Last-Event-ID',
  'Mcp-Method',
  'Mcp-Name',
  'Mcp-Protocol-Version',
  'Mcp-Session-Id',
  'Origin'
]
const csp = [
  "default-src 'none'",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "connect-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "manifest-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  [
    "script-src 'self'",
    ...manifest.hashes.map((hash) => "'sha256-" + hash + "'")
  ].join(' ')
].join('; ')

function withHeaders(
  response,
  cache = noStore,
  html = false,
  status = response.status
) {
  const headers = new Headers(response.headers)
  // Forward individual cookies, including expiration dates containing a comma.
  headers.delete('Set-Cookie')
  for (const cookie of response.headers.getSetCookie())
    headers.append('Set-Cookie', cookie)
  headers.set('Cache-Control', cache)
  if (cache === noStore) {
    headers.set('CDN-Cache-Control', 'no-store')
    headers.set('Cloudflare-CDN-Cache-Control', 'no-store')
  }
  headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive')
  headers.set('Strict-Transport-Security', 'max-age=31536000')
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('X-Frame-Options', 'DENY')
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  if (html) {
    headers.set('Content-Security-Policy', csp)
    if (manifest.release) headers.set('X-Universe-Release', manifest.release)
  }
  return new Response(response.body, { status, headers })
}

function message(status, body, headers) {
  return withHeaders(new Response(body, { status, headers }))
}

function chatGPTAuthorizationErrorLocation(request, url, response) {
  if (
    request.method !== 'GET' ||
    url.pathname !== '/api/oauth/authorize' ||
    response.status !== 302 ||
    new Set(url.searchParams.keys()).size !== url.searchParams.size ||
    url.searchParams.get('client_id') !== 'chatgpt' ||
    url.searchParams.get('redirect_uri') !== chatGPTCallback
  )
    return null

  const location = response.headers.get('Location')
  if (!location?.startsWith(chatGPTCallback + '?')) return null

  const result = new URLSearchParams(location.slice(chatGPTCallback.length + 1))
  const state = url.searchParams.get('state')
  if (
    result.size !== 3 ||
    !chatGPTAuthorizationErrors.has(result.get('error')) ||
    result.get('iss') !== url.origin ||
    !state ||
    result.get('state') !== state
  )
    return null

  return chatGPTCallback + '?' + result.toString()
}

function googleLoginRedirectLocation(request, url, response) {
  if (request.method !== 'GET' || response.status !== 302) return null
  const location = response.headers.get('Location')
  if (!location) return null
  if (url.pathname === '/api/login/google/start') {
    return location.startsWith(googleAuthPrefix) ? location : null
  }
  if (url.pathname === '/api/login/google/callback') {
    if (location.startsWith('/') && !location.startsWith('//')) return location
    try {
      const parsed = new URL(location)
      if (parsed.origin === url.origin)
        return parsed.pathname + parsed.search + parsed.hash
    } catch {}
  }
  return null
}

async function proxy(
  request,
  env,
  url,
  mcp,
  forwardedHeaders = mcp ? mcpHeaders : apiHeaders
) {
  if (!/^[A-Za-z0-9_-]{43,}$/.test(env.ORIGIN_TOKEN ?? '') || !env.ORIGIN_URL)
    return message(503, 'Origin unavailable')

  const origin = new URL(env.ORIGIN_URL)
  const local = url.hostname === 'localhost' && origin.hostname === '127.0.0.1'
  if (
    origin.origin !== env.ORIGIN_URL ||
    origin.hostname === url.hostname ||
    (!local && origin.protocol !== 'https:')
  )
    return message(503, 'Origin unavailable')

  if (mcp) {
    if (!['GET', 'POST', 'DELETE'].includes(request.method))
      return message(405, 'Method not allowed', { Allow: 'GET, POST, DELETE' })
    const browserOrigin = request.headers.get('Origin')
    if (
      (browserOrigin !== null && browserOrigin !== url.origin) ||
      request.headers.get('Sec-Fetch-Site') === 'cross-site'
    )
      return message(403, 'Forbidden origin')
    if (
      !/^Bearer [\x21-\x7e]+$/i.test(request.headers.get('Authorization') ?? '')
    )
      return message(401, 'Bearer required', {
        'WWW-Authenticate':
          'Bearer resource_metadata="' +
          url.origin +
          '/.well-known/oauth-protected-resource/mcp"'
      })
  }

  const sizeLimit = mcp ? 1024 * 1024 : 512 * 1024
  if (Number(request.headers.get('Content-Length')) > sizeLimit)
    return message(413, 'Request too large')

  const headers = new Headers()
  for (const name of forwardedHeaders) {
    const value = request.headers.get(name)
    if (value !== null) headers.set(name, value)
  }
  headers.set('X-Universe-Origin-Token', env.ORIGIN_TOKEN)
  origin.pathname = url.pathname
  origin.search = url.search

  try {
    const response = await fetch(origin, {
      method: request.method,
      headers,
      body: request.body,
      redirect: 'manual',
      cache: 'no-store'
    })
    // Rebuild registered OAuth redirects without forwarding arbitrary origin headers.
    if (response.status >= 300 && response.status < 400) {
      const googleLocation = googleLoginRedirectLocation(request, url, response)
      if (googleLocation) {
        const redirectHeaders = new Headers({ Location: googleLocation })
        for (const cookie of response.headers.getSetCookie())
          redirectHeaders.append('Set-Cookie', cookie)
        await response.body?.cancel()
        return message(302, null, redirectHeaders)
      }
      const location = chatGPTAuthorizationErrorLocation(request, url, response)
      await response.body?.cancel()
      if (location) return message(302, null, { Location: location })
      return message(502, 'Unexpected origin response')
    }
    const output = withHeaders(response)
    for (const header of [...output.headers.keys()]) {
      if (header.startsWith('access-control-')) output.headers.delete(header)
    }
    if (mcp) output.headers.delete('Set-Cookie')
    return output
  } catch {
    return message(502, 'Origin unavailable')
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const path = url.pathname
    if (path.includes('//') || /%2f|%5c|%00/i.test(path))
      return message(404, 'Not found')
    if (
      env.LEGACY_PUBLIC_ORIGIN &&
      'https://' + url.host === env.LEGACY_PUBLIC_ORIGIN
    ) {
      return message(308, null, {
        Location: env.PUBLIC_ORIGIN + path + url.search
      })
    }
    if (url.origin !== env.PUBLIC_ORIGIN) {
      if (
        'https://' + url.host === env.PUBLIC_ORIGIN &&
        url.protocol === 'http:'
      )
        return message(308, null, {
          Location: env.PUBLIC_ORIGIN + path + url.search
        })
      return message(404, 'Not found')
    }
    if (path === '/.well-known/oauth-authorization-server') {
      url.pathname = '/api/oauth/metadata'
      return proxy(request, env, url, false)
    }
    if (
      path === '/.well-known/oauth-protected-resource/mcp' ||
      path === '/.well-known/oauth-protected-resource'
    ) {
      url.pathname = '/api/oauth/resource'
      return proxy(request, env, url, false)
    }
    if (path.startsWith('/api/') || path === '/login.js')
      return proxy(request, env, url, false)
    if (path === '/mcp') return proxy(request, env, url, true)

    if (request.method !== 'GET' && request.method !== 'HEAD')
      return message(405, 'Method not allowed', { Allow: 'GET, HEAD' })
    if (
      path === '/download/android.apk' &&
      env.ANDROID_DOWNLOAD === 'enabled'
    ) {
      url.search = ''
      const response = await proxy(request, env, url, false, [
        'Range',
        'If-Range'
      ])
      response.headers.delete('Set-Cookie')
      if (
        response.ok &&
        response.headers.get('Content-Type')?.split(';')[0].trim() !==
          'application/vnd.android.package-archive'
      ) {
        await response.body?.cancel()
        return message(502, 'Invalid download')
      }
      return response
    }
    if (
      pages.has(path + '/') ||
      dynamicSpacePageNoSlash.test(path) ||
      (path.endsWith('/index.html') && pages.has(path.slice(0, -10)))
    ) {
      const canonical = path.endsWith('/index.html')
        ? path.slice(0, -10)
        : path + '/'
      return message(308, null, { Location: canonical + url.search })
    }
    const dynamicPage = dynamicSpacePage.test(path)
    const html = path === '/login' || pages.has(path) || dynamicPage
    const hashed = assets.has(path)
    if (!html && !hashed && !publicFiles.has(path)) {
      if (path.startsWith('/_astro/')) return message(404, 'Not found')
      const page = await env.ASSETS.fetch(new URL(manifest.notFoundPage, url), {
        method: request.method
      })
      return withHeaders(page, noStore, true, page.ok ? 404 : page.status)
    }
    if (html)
      url.pathname =
        path === '/login' || dynamicPage ? '/index.html' : path + 'index.html'
    const headers = new Headers()
    const etag = request.headers.get('If-None-Match')
    if (!html && etag !== null) headers.set('If-None-Match', etag)
    const response = await env.ASSETS.fetch(
      new Request(url, { method: request.method, headers })
    )
    const cache =
      hashed && (response.ok || response.status === 304) ? immutable : noStore
    return withHeaders(response, cache, html)
  }
}
