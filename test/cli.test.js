import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { Nylon } from '../dist/index.js'

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url))

const stubApi = async (status, json) => {
  const calls = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : undefined })
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(json))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { calls, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }
}

const cli = (args, env) => new Promise((resolve) => {
  const child = spawn(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH, ...env } })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => { stdout += chunk })
  child.stderr.on('data', (chunk) => { stderr += chunk })
  child.on('close', (code) => resolve({ code, stdout, stderr }))
})

test('the base URL defaults to api.nylon.dev and drops a trailing /v1', () => {
  assert.equal(new Nylon({ apiKey: 'k' }).baseUrl, 'https://api.nylon.dev')
  assert.equal(new Nylon({ apiKey: 'k', baseUrl: 'https://www.app.nylon.dev/api/v1/' }).baseUrl, 'https://www.app.nylon.dev/api')
})

test('cli: post sends the body to /v1/posts with the key', async () => {
  const api = await stubApi(201, { data: { id: 'post_1', status: 'published', targets: [] } })
  try {
    const result = await cli(['post', '--profile', 'p1,p2', '--text', 'Hello', '--media', 'https://example.com/a.jpg'], {
      NYLON_API_KEY: 'nylon_live_test',
      NYLON_API_URL: `${api.url}/v1`,
    })
    assert.equal(result.code, 0, result.stderr)
    assert.equal(JSON.parse(result.stdout).id, 'post_1')
    assert.equal(api.calls[0].url, '/v1/posts')
    assert.equal(api.calls[0].auth, 'Bearer nylon_live_test')
    assert.deepEqual(api.calls[0].body.profile_ids, ['p1', 'p2'])
    assert.deepEqual(api.calls[0].body.media, ['https://example.com/a.jpg'])
  }
  finally {
    api.close()
  }
})

test('cli: an API error goes to stderr as JSON and exits 1', async () => {
  const api = await stubApi(401, { error: { code: 'unauthorized', message: 'A valid Nylon API key is required.' } })
  try {
    const result = await cli(['profiles', '--network', 'x'], { NYLON_API_KEY: 'bad', NYLON_API_URL: api.url })
    assert.equal(result.code, 1)
    assert.equal(JSON.parse(result.stderr).error.code, 'unauthorized')
    assert.equal(api.calls[0].url, '/v1/profiles?network=x')
  }
  finally {
    api.close()
  }
})

test('cli: no key is a clear error before any request', async () => {
  const result = await cli(['profiles'], {})
  assert.equal(result.code, 1)
  assert.match(JSON.parse(result.stderr).error.message, /NYLON_API_KEY/)
})
