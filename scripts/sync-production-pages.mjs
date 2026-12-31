import { pathToFileURL } from 'node:url'

const project = 'git-hatarakibachi'
const secretNames = [
  'SANITY_PREVIEW_READ_TOKEN', 'IMG_KEY', 'SUPABASE_SERVICE_ROLE_KEY',
  'SQUARE_ACCESS_TOKEN', 'SQUARE_WEBHOOK_SIGNATURE_KEY',
]

function required(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('PAGES_INPUT')
  return value
}

export async function syncProduction(env, request = fetch) {
  if (env.CLOUDFLARE_PAGES_PROJECT !== project || env.CLOUDFLARE_PAGES_BRANCH !== 'main' ||
      env.GITHUB_REF !== 'refs/heads/main' || env.DEPLOY_ENV !== 'production' ||
      !/^[a-f0-9]{32}$/.test(env.CLOUDFLARE_ACCOUNT_ID)) throw new Error('PAGES_TARGET')

  const vars = {
    SUPABASE_URL: env.VITE_SUPABASE_URL,
    SUPABASE_ANON_KEY: env.VITE_SUPABASE_ANON_KEY,
    SANITY_DATASET: 'production',
    SQUARE_ENVIRONMENT: 'production',
    IMG_ORIGIN: env.IMG_ORIGIN,
  }
  if (required(vars.SUPABASE_URL) !== 'https://' + required(env.SUPABASE_PROJECT_REF) + '.supabase.co') {
    throw new Error('PAGES_TARGET')
  }
  const env_vars = {}
  for (const [name, value] of Object.entries(vars)) env_vars[name] = { type: 'plain_text', value: required(value) }
  for (const name of secretNames) env_vars[name] = { type: 'secret_text', value: required(env[name]) }

  const url = 'https://api.cloudflare.com/client/v4/accounts/' + env.CLOUDFLARE_ACCOUNT_ID + '/pages/projects/' + project
  const headers = { Authorization: 'Bearer ' + required(env.CLOUDFLARE_API_TOKEN), 'Content-Type': 'application/json' }
  async function call(method, body) {
    try {
      const response = await request(url, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(30000) })
      if (response.ok) {
        const data = await response.json()
        if (data.success === true && data.result?.name === project && data.result.production_branch === 'main' &&
            data.result.source?.config?.production_deployments_enabled === false) return
      }
    } catch {
      // Never log API payloads, headers or transport errors.
    }
    throw new Error(method === 'GET' ? 'PAGES_PREFLIGHT' : 'PAGES_SYNC')
  }
  await call('GET')
  // PATCH only managed keys. A null entry would delete the key.
  await call('PATCH', JSON.stringify({ deployment_configs: { production: { env_vars } } }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  syncProduction(process.env).catch(error => {
    const code = ['PAGES_INPUT', 'PAGES_TARGET', 'PAGES_PREFLIGHT', 'PAGES_SYNC'].includes(error?.message)
      ? error.message : 'PAGES_SYNC'
    console.error('::error::' + code + ' 本番Pagesの設定同期を中止しました。運用手順を確認してください。')
    process.exitCode = 1
  })
}
