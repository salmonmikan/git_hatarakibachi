import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { syncProduction } from './sync-production-pages.mjs'

const secrets = ['SANITY_PREVIEW_READ_TOKEN', 'IMG_KEY', 'SUPABASE_SERVICE_ROLE_KEY',
  'SQUARE_ACCESS_TOKEN', 'SQUARE_WEBHOOK_SIGNATURE_KEY']
const env = {
  CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_API_TOKEN: 'fake-api',
  CLOUDFLARE_PAGES_PROJECT: 'git-hatarakibachi', CLOUDFLARE_PAGES_BRANCH: 'main',
  DEPLOY_ENV: 'production', GITHUB_REF: 'refs/heads/main',
  SUPABASE_PROJECT_REF: 'dummy', VITE_SUPABASE_URL: 'https://dummy.supabase.co',
  VITE_SUPABASE_ANON_KEY: 'public-test', IMG_ORIGIN: 'https://images.invalid',
  ...Object.fromEntries(secrets.map(name => [name, 'fake-' + name])),
}
const project = {
  name: 'git-hatarakibachi', production_branch: 'main',
  source: { config: { production_deployments_enabled: false } },
}
const ok = (result = project) => ({ ok: true, json: async () => ({ success: true, result }) })

test('patch only the ten production keys, keeping secrets encrypted', async () => {
  const calls = []
  await syncProduction({ ...env, UNMANAGED: 'skip', SQUARE_ENVIRONMENT: 'sandbox' }, async (url, options) => {
    assert.equal(url, 'https://api.cloudflare.com/client/v4/accounts/' + 'a'.repeat(32) + '/pages/projects/git-hatarakibachi')
    assert.equal(options.redirect, 'error')
    calls.push(options)
    return ok()
  })
  assert.deepEqual(calls.map(x => x.method), ['GET', 'PATCH'])
  const expected = {
    SUPABASE_URL: env.VITE_SUPABASE_URL, SUPABASE_ANON_KEY: env.VITE_SUPABASE_ANON_KEY,
    SANITY_DATASET: 'production', SQUARE_ENVIRONMENT: 'production', IMG_ORIGIN: env.IMG_ORIGIN,
  }
  const env_vars = Object.fromEntries(Object.entries(expected).map(([k, value]) => [k, { type: 'plain_text', value }]))
  for (const k of secrets) env_vars[k] = { type: 'secret_text', value: env[k] }
  assert.deepEqual(JSON.parse(calls[1].body), { deployment_configs: { production: { env_vars } } })
})

test('missing inputs and wrong targets never call the API', async () => {
  let calls = 0
  for (const change of [...Object.keys(env).map(k => ({ [k]: ' ' })),
    { CLOUDFLARE_PAGES_PROJECT: 'other' }, { GITHUB_REF: 'refs/heads/staging' },
    { SUPABASE_PROJECT_REF: 'wrong' }, { DEPLOY_ENV: 'staging' }, { CLOUDFLARE_PAGES_BRANCH: 'preview' }]) {
    await assert.rejects(syncProduction({ ...env, ...change }, () => { calls++ }), /PAGES_(INPUT|TARGET)/)
  }
  assert.equal(calls, 0)
})

test('each target check reports a fixed code before any API call', async () => {
  let calls = 0
  for (const [change, code] of [
    [{ CLOUDFLARE_PAGES_PROJECT: 'other' }, 'PROJECT'],
    [{ CLOUDFLARE_PAGES_BRANCH: 'preview' }, 'BRANCH'],
    [{ GITHUB_REF: 'refs/heads/staging' }, 'REF'],
    [{ DEPLOY_ENV: 'staging' }, 'ENV'],
    [{ CLOUDFLARE_ACCOUNT_ID: undefined }, 'ACCOUNT'],
    [{ CLOUDFLARE_ACCOUNT_ID: 'A'.repeat(32) }, 'ACCOUNT'],
    [{ VITE_SUPABASE_URL: ' ' }, 'SUPABASE_URL'],
    [{ SUPABASE_PROJECT_REF: undefined }, 'SUPABASE_REF'],
    [{ VITE_SUPABASE_URL: env.VITE_SUPABASE_URL + '/' }, 'SUPABASE_MATCH'],
  ]) {
    await assert.rejects(syncProduction({ ...env, ...change }, () => { calls++ }),
      { message: 'PAGES_TARGET_' + code })
  }
  assert.equal(calls, 0)
})

function run(values) {
  const script = fileURLToPath(new URL('./sync-production-pages.mjs', import.meta.url))
  return spawnSync(process.execPath, [
    '--import', 'data:text/javascript,globalThis.fetch=()=>process.exit(99)', script,
  ], { env: { ...env, ...values }, encoding: 'utf8' })
}

test('required inputs report only fixed GitHub names and scopes before any request', async () => {
  const fields = ['VITE_SUPABASE_ANON_KEY', 'IMG_ORIGIN', ...secrets, 'CLOUDFLARE_API_TOKEN']
  const scope = name => secrets.includes(name) || name === 'CLOUDFLARE_API_TOKEN' ? 'Secrets' : 'Variables'
  let calls = 0
  for (const names of [...fields.map(name => [name]), fields]) {
    const change = Object.fromEntries(names.map(name => [name, ' \t ']))
    await assert.rejects(syncProduction({ ...env, ...change }, () => { calls++ }), { message: 'PAGES_INPUT' })
    const result = run({ ...change, UNMANAGED: 'private\n::warning::injected' })
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.deepEqual(result.stderr.trim().split(/\r?\n/), names.map(name =>
      '::error::PAGES_INPUT GitHub ' + scope(name) + ' / ' + name + ' の検証に失敗しました。'))
  }
  assert.equal(calls, 0)
  const missing = run({ IMG_KEY: undefined })
  assert.equal(missing.status, 1)
  assert.equal(missing.stderr, run({ IMG_KEY: ' ' }).stderr)
  assert.equal(run({ IMG_KEY: '', GITHUB_REF: 'other' }).stderr, run({ GITHUB_REF: 'other' }).stderr)
})

test('multiple target errors emit only fixed annotations and never send requests', async () => {
  const change = { CLOUDFLARE_PAGES_BRANCH: 'private\n::warning::injected', VITE_SUPABASE_URL: '' }
  let calls = 0
  await assert.rejects(syncProduction({ ...env, ...change }, () => { calls++ }),
    { message: 'PAGES_TARGET_BRANCH, PAGES_TARGET_SUPABASE_URL' })
  assert.equal(calls, 0)

  const result = run(change)
  assert.equal(result.status, 1)
  assert.equal(result.stdout, '')
  assert.deepEqual(result.stderr.trim().split(/\r?\n/), [
    '::error::PAGES_TARGET_BRANCH CLOUDFLARE_PAGES_BRANCH が本番ブランチと一致しません。',
    '::error::PAGES_TARGET_SUPABASE_URL VITE_SUPABASE_URL の検証に失敗しました。',
  ])
  const invalid = run({ CLOUDFLARE_ACCOUNT_ID: 'private' })
  const missing = run({ CLOUDFLARE_ACCOUNT_ID: '' })
  assert.equal(invalid.status, 1)
  assert.equal(missing.status, 1)
  assert.equal(invalid.stderr, missing.stderr)
  assert.equal(invalid.stderr.trim(), '::error::PAGES_TARGET_ACCOUNT Cloudflareの配備先アカウントの検証に失敗しました。')
})

test('unsafe project or Git auto-publish prevents PATCH', async () => {
  for (const change of [{ name: 'other' }, { production_branch: 'staging' }, { source: null },
    { source: { config: { production_deployments_enabled: true } } }]) {
    let calls = 0
    await assert.rejects(syncProduction(env, () => { calls++; return ok({ ...project, ...change }) }), /PAGES_PREFLIGHT/)
    assert.equal(calls, 1)
  }
})

test('HTTP, API, JSON and transport failures are redacted and stop publication', async () => {
  for (const method of ['GET', 'PATCH']) {
    for (const failure of [() => ({ ok: false }), () => ({ ok: true, json: () => ({ success: false, result: project }) }),
      () => ({ ok: true, json: () => { throw Error('private response') } }), () => { throw Error('private transport') }]) {
      let published = false
      await assert.rejects(async () => {
        await syncProduction(env, (_, o) => o.method === method ? failure() : ok())
        published = true
      }, { message: method === 'GET' ? 'PAGES_PREFLIGHT' : 'PAGES_SYNC' })
      assert.equal(published, false)
    }
  }
})
