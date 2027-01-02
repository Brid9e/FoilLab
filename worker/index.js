/**
 * Cloudflare Worker: proxies missing game assets from ChainSkins with CORS, so the
 * static GitHub Pages build can load the full catalog without bundling ~12 GB.
 *
 * Deploy: npx wrangler deploy  (from the worker/ directory)
 * Then set the repository variable ASSET_PROXY_URL to the worker URL (no trailing slash).
 */
const UPSTREAM = 'https://3dassets.chainskins.net'

function corsHeaders(env) {
  const allowed = env?.ALLOWED_ORIGIN || '*'
  const headers = {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, Content-Type',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Type',
  }
  if (allowed !== '*') headers['Vary'] = 'Origin'
  return headers
}

function fail(status, message, env) {
  return new Response(message, { status, headers: corsHeaders(env) })
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env) })
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'Method Not Allowed', env)
    if (!url.pathname.startsWith('/extracted/')) return fail(404, 'Not Found', env)

    let pathname
    try {
      pathname = decodeURIComponent(url.pathname)
    } catch {
      return fail(400, 'Bad Request', env)
    }
    if (pathname.includes('..') || pathname.includes('\\') || pathname.includes('\0')) {
      return fail(400, 'Bad Request', env)
    }

    const upstreamUrl = UPSTREAM + url.pathname + url.search
    const headers = { 'User-Agent': 'FoilLab-Asset-Proxy/1.0', Accept: '*/*' }
    const range = request.headers.get('Range')
    if (range) headers.Range = range
    let upstream
    try {
      // Workers fetch does not support redirect: 'error'; let it follow normally.
      upstream = await fetch(upstreamUrl, { method: request.method, headers })
    } catch (err) {
      return fail(502, 'Upstream unavailable: ' + (err instanceof Error ? err.message : String(err)), env)
    }

    const responseHeaders = new Headers(upstream.headers)
    for (const [key, value] of Object.entries(corsHeaders(env))) responseHeaders.set(key, value)
    responseHeaders.delete('set-cookie')
    responseHeaders.set('X-Proxy', 'foillab-assets')
    return new Response(request.method === 'HEAD' ? null : upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    })
  },
}
