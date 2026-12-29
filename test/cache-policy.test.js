import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import Fastify from 'fastify'
import { config } from '../src/config.js'
import {
  cacheControlForbidsStore,
  clearCache,
  getCached,
  isEmptyCachePayload,
  shouldCacheProxyResponse
} from '../src/plugins/cache.js'
import { proxyRoutes } from '../src/routes/proxy.js'

function serviceByPrefix(prefix) {
  return config.services.find(s => s.prefix === prefix)
}

function startMockConnector(handler) {
  const requests = []
  const server = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, headers: req.headers })
    handler(req, res, requests.length)
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({
        server,
        requests,
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise((done, fail) => server.close(err => err ? fail(err) : done()))
      })
    })
  })
}

async function withProxy(prefix, mock, fn) {
  const svc = serviceByPrefix(prefix)
  const previous = svc.target
  svc.target = mock.url
  const app = Fastify({ logger: false })
  clearCache()
  try {
    await app.register(proxyRoutes, { prefix: '/v1' })
    await fn(app)
  } finally {
    await app.close()
    svc.target = previous
    clearCache()
  }
}

test('cacheControlForbidsStore matches no-store, no-cache, and private', () => {
  assert.equal(cacheControlForbidsStore('no-store'), true)
  assert.equal(cacheControlForbidsStore('No-Cache'), true)
  assert.equal(cacheControlForbidsStore('private, max-age=60'), true)
  assert.equal(cacheControlForbidsStore('public, max-age=60'), false)
  assert.equal(cacheControlForbidsStore('max-age=3600'), false)
  assert.equal(cacheControlForbidsStore(''), false)
  assert.equal(cacheControlForbidsStore(null), false)
})

test('isEmptyCachePayload flags empty data, null ultima_atualizacao, and total 0', () => {
  assert.equal(isEmptyCachePayload(JSON.stringify({ data: [], ultima_atualizacao: null }), 'application/json'), true)
  assert.equal(isEmptyCachePayload(JSON.stringify({ data: [] }), 'application/json'), true)
  assert.equal(isEmptyCachePayload(JSON.stringify({ data: [{ id: 1 }], ultima_atualizacao: null }), 'application/json'), true)
  assert.equal(isEmptyCachePayload(JSON.stringify({ total: 0, data: [{ id: 1 }] }), 'application/json'), true)
  assert.equal(isEmptyCachePayload(JSON.stringify({ data: [{ id: 1 }], meta: { total: 0 } }), 'application/json'), true)
  assert.equal(isEmptyCachePayload(JSON.stringify({ count: 0, data: [] }), 'application/json'), true)

  assert.equal(isEmptyCachePayload(JSON.stringify({
    data: [{ fonte: 'prr' }],
    ultima_atualizacao: '2026-12-29T21:52:00.000Z'
  }), 'application/json'), false)
  assert.equal(isEmptyCachePayload(JSON.stringify({ data: { nif: '512058407' } }), 'application/json'), false)
  assert.equal(isEmptyCachePayload(JSON.stringify({ status: 'ok' }), 'application/json'), false)
  assert.equal(isEmptyCachePayload(JSON.stringify({ total: 3, data: [{ id: 1 }] }), 'application/json'), false)
  assert.equal(isEmptyCachePayload('not-json', 'text/plain'), false)
  assert.equal(isEmptyCachePayload('[]', 'application/json'), false)
})

test('shouldCacheProxyResponse requires GET 2xx, cacheable headers, and a non-empty body', () => {
  const ok = {
    method: 'GET',
    status: 200,
    cacheControl: null,
    body: JSON.stringify({ data: [{ id: 1 }], ultima_atualizacao: '2026-12-29T21:52:00.000Z' }),
    contentType: 'application/json'
  }
  assert.equal(shouldCacheProxyResponse(ok), true)
  assert.equal(shouldCacheProxyResponse({ ...ok, method: 'POST' }), false)
  assert.equal(shouldCacheProxyResponse({ ...ok, status: 404 }), false)
  assert.equal(shouldCacheProxyResponse({ ...ok, status: 500 }), false)
  assert.equal(shouldCacheProxyResponse({ ...ok, status: 304 }), false)
  assert.equal(shouldCacheProxyResponse({ ...ok, cacheControl: 'no-store' }), false)
  assert.equal(shouldCacheProxyResponse({ ...ok, cacheControl: 'no-cache' }), false)
  assert.equal(shouldCacheProxyResponse({ ...ok, cacheControl: 'private' }), false)
  assert.equal(shouldCacheProxyResponse({
    ...ok,
    body: JSON.stringify({ data: [], ultima_atualizacao: null })
  }), false)
})

test('proxy caches a populated 2xx GET and serves the second request from cache', async () => {
  const payload = {
    data: [{ fonte: 'prr', projetos: 12 }],
    ultima_atualizacao: '2026-12-29T21:52:00.000Z'
  }
  const mock = await startMockConnector((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(payload))
  })

  try {
    await withProxy('/fundos-eu', mock, async (app) => {
      const first = await app.inject({ method: 'GET', url: '/v1/fundos-eu/agregados/resumo' })
      assert.equal(first.statusCode, 200)
      assert.equal(first.headers['x-cache'], 'MISS')
      assert.deepEqual(JSON.parse(first.body), payload)

      const second = await app.inject({ method: 'GET', url: '/v1/fundos-eu/agregados/resumo' })
      assert.equal(second.statusCode, 200)
      assert.equal(second.headers['x-cache'], 'HIT')
      assert.deepEqual(JSON.parse(second.body), payload)
      assert.equal(mock.requests.length, 1)
      assert.ok(getCached('GET:/v1/fundos-eu/agregados/resumo'))
    })
  } finally {
    await mock.close()
  }
})

test('proxy does not cache empty warmup aggregates and later stores the populated reply', async () => {
  const empty = { data: [], ultima_atualizacao: null, totais: { projetos: 0 } }
  const ready = {
    data: [{ fonte: 'pt2020', projetos: 4 }],
    ultima_atualizacao: '2026-12-29T21:52:00.000Z',
    totais: { projetos: 4 }
  }
  const mock = await startMockConnector((req, res, n) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(n === 1 ? empty : ready))
  })

  try {
    await withProxy('/fundos-eu', mock, async (app) => {
      const first = await app.inject({ method: 'GET', url: '/v1/fundos-eu/agregados/ranking' })
      assert.equal(first.statusCode, 200)
      assert.equal(first.headers['x-cache'], undefined)
      assert.deepEqual(JSON.parse(first.body), empty)
      assert.equal(getCached('GET:/v1/fundos-eu/agregados/ranking'), null)

      const second = await app.inject({ method: 'GET', url: '/v1/fundos-eu/agregados/ranking' })
      assert.equal(second.statusCode, 200)
      assert.equal(second.headers['x-cache'], 'MISS')
      assert.deepEqual(JSON.parse(second.body), ready)

      const third = await app.inject({ method: 'GET', url: '/v1/fundos-eu/agregados/ranking' })
      assert.equal(third.headers['x-cache'], 'HIT')
      assert.deepEqual(JSON.parse(third.body), ready)
      assert.equal(mock.requests.length, 2)
    })
  } finally {
    await mock.close()
  }
})

test('proxy does not cache empty geo parish lists', async () => {
  const mock = await startMockConnector((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ count: 0, data: [] }))
  })

  try {
    await withProxy('/geo', mock, async (app) => {
      const first = await app.inject({ method: 'GET', url: '/v1/geo/parishes' })
      const second = await app.inject({ method: 'GET', url: '/v1/geo/parishes' })
      assert.equal(first.statusCode, 200)
      assert.equal(second.statusCode, 200)
      assert.equal(first.headers['x-cache'], undefined)
      assert.equal(second.headers['x-cache'], undefined)
      assert.equal(mock.requests.length, 2)
      assert.equal(getCached('GET:/v1/geo/parishes'), null)
    })
  } finally {
    await mock.close()
  }
})

test('proxy does not cache non-2xx responses', async () => {
  const mock = await startMockConnector((req, res) => {
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'not found' }))
  })

  try {
    await withProxy('/fundos-eu', mock, async (app) => {
      const first = await app.inject({ method: 'GET', url: '/v1/fundos-eu/projetos/missing' })
      const second = await app.inject({ method: 'GET', url: '/v1/fundos-eu/projetos/missing' })
      assert.equal(first.statusCode, 404)
      assert.equal(second.statusCode, 404)
      assert.equal(mock.requests.length, 2)
      assert.equal(getCached('GET:/v1/fundos-eu/projetos/missing'), null)
    })
  } finally {
    await mock.close()
  }
})

test('proxy does not cache upstream Cache-Control no-store, no-cache, or private', async () => {
  for (const cacheControl of ['no-store', 'no-cache', 'private, max-age=60']) {
    const mock = await startMockConnector((req, res) => {
      res.writeHead(200, {
        'content-type': 'application/json',
        'cache-control': cacheControl
      })
      res.end(JSON.stringify({ data: [{ id: 1 }], total: 1 }))
    })

    try {
      await withProxy('/ipma', mock, async (app) => {
        const url = `/v1/ipma/warnings?cc=${encodeURIComponent(cacheControl)}`
        const first = await app.inject({ method: 'GET', url })
        const second = await app.inject({ method: 'GET', url })
        assert.equal(first.statusCode, 200, cacheControl)
        assert.equal(second.statusCode, 200, cacheControl)
        assert.equal(first.headers['x-cache'], undefined, cacheControl)
        assert.equal(second.headers['x-cache'], undefined, cacheControl)
        assert.equal(mock.requests.length, 2, cacheControl)
      })
    } finally {
      await mock.close()
    }
  }
})

test('proxy still caches 2xx GET replies with public Cache-Control', async () => {
  const mock = await startMockConnector((req, res) => {
    res.writeHead(200, {
      'content-type': 'application/json',
      'cache-control': 'public, max-age=30'
    })
    res.end(JSON.stringify({ data: [{ id: 'aviso' }], total: 1 }))
  })

  try {
    await withProxy('/ipma', mock, async (app) => {
      const first = await app.inject({ method: 'GET', url: '/v1/ipma/warnings' })
      const second = await app.inject({ method: 'GET', url: '/v1/ipma/warnings' })
      assert.equal(first.headers['x-cache'], 'MISS')
      assert.equal(second.headers['x-cache'], 'HIT')
      assert.equal(mock.requests.length, 1)
    })
  } finally {
    await mock.close()
  }
})
