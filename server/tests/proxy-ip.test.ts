import test from 'node:test'
import assert from 'node:assert/strict'
import type { IncomingMessage } from 'node:http'
import { clientIp } from '../lib/router.ts'

function fakeRequest(remoteAddress: string, headers: Record<string, string>): IncomingMessage {
  return { socket: { remoteAddress }, headers } as unknown as IncomingMessage
}

test('clientIp: без секрета прокси X-Forwarded-For игнорируется', () => {
  const previous = process.env.API_PROXY_SECRET
  delete process.env.API_PROXY_SECRET
  try {
    const req = fakeRequest('::ffff:203.0.113.7', {
      'x-forwarded-for': '198.51.100.1',
      'x-dequant-proxy-secret': 'wrong',
    })
    assert.equal(clientIp(req), '203.0.113.7')
  } finally {
    if (previous === undefined) delete process.env.API_PROXY_SECRET
    else process.env.API_PROXY_SECRET = previous
  }
})

test('clientIp: с верным секретом берётся первый адрес X-Forwarded-For', () => {
  const previous = process.env.API_PROXY_SECRET
  process.env.API_PROXY_SECRET = 'test-proxy-secret'
  try {
    const trust = fakeRequest('203.0.113.7', {
      'x-forwarded-for': '198.51.100.1, 10.0.0.1',
      'x-dequant-proxy-secret': 'test-proxy-secret',
    })
    assert.equal(clientIp(trust), '198.51.100.1')
    const spoof = fakeRequest('203.0.113.7', {
      'x-forwarded-for': '198.51.100.1',
      'x-dequant-proxy-secret': 'wrong',
    })
    assert.equal(clientIp(spoof), '203.0.113.7')
    const garbage = fakeRequest('203.0.113.7', {
      'x-forwarded-for': 'not-an-ip',
      'x-dequant-proxy-secret': 'test-proxy-secret',
    })
    assert.equal(clientIp(garbage), '203.0.113.7')
  } finally {
    if (previous === undefined) delete process.env.API_PROXY_SECRET
    else process.env.API_PROXY_SECRET = previous
  }
})
