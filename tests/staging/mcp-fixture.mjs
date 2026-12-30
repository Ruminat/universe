import { createServer } from 'node:http'

createServer((request, response) => {
  if (request.headers.authorization !== 'Bearer synthetic-mcp-fixture') {
    response
      .writeHead(401, { 'WWW-Authenticate': 'Bearer' })
      .end('MCP bearer required\n')
    return
  }
  if (request.headers['mcp-protocol-version'] === '2026-07-28') {
    if (
      request.url !== '/mcp' ||
      request.method !== 'POST' ||
      request.headers.cookie ||
      request.headers['x-universe-origin-token'] ||
      request.headers['mcp-method'] !== 'tools/call' ||
      request.headers['mcp-name'] !== 'test_tool'
    ) {
      response.writeHead(400).end()
      return
    }
    request.resume()
    response.writeHead(200).end()
    return
  }
  if (
    request.url !== '/mcp' ||
    request.headers.cookie ||
    request.headers['x-universe-origin-token'] ||
    request.headers['mcp-protocol-version'] !== '2025-06-18' ||
    request.headers['mcp-session-id'] !== 'fixture-session' ||
    request.headers['last-event-id'] !== 'previous' ||
    request.headers.accept !== 'text/event-stream'
  ) {
    response.writeHead(400).end()
    return
  }
  response.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Mcp-Session-Id': 'fixture-session',
    'Cache-Control': 'public, max-age=3600',
    'Set-Cookie': 'fixture=forbidden'
  })
  response.write('event: message\ndata: first\n\n')
  setTimeout(() => response.end('event: message\ndata: second\n\n'), 1_000)
}).listen(18493, '127.0.0.1')
