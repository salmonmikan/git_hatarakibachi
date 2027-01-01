import { pathToFileURL } from 'node:url'

const project = 'git-hatarakibachi'
const secretNames = [
  'SANITY_PREVIEW_READ_TOKEN', 'IMG_KEY', 'SUPABASE_SERVICE_ROLE_KEY',
  'SQUARE_ACCESS_TOKEN', 'SQUARE_WEBHOOK_SIGNATURE_KEY',
]

const targetMessages = {
  PAGES_TARGET_PROJECT: 'CLOUDFLARE_PAGES_PROJECT が本番Pagesの対象と一致しません。',
  PAGES_TARGET_BRANCH: 'CLOUDFLARE_PAGES_BRANCH が本番ブランチと一致しません。',
  PAGES_TARGET_REF: 'GITHUB_REF が本番公開用の実行ブランチと一致しません。',
  PAGES_TARGET_ENV: 'DEPLOY_ENV が本番環境と一致しません。',
  PAGES_TARGET_ACCOUNT: 'Cloudflareの配備先アカウントの検証に失敗しました。',
  PAGES_TARGET_SUPABASE_URL: 'VITE_SUPABASE_URL の検証に失敗しました。',
  PAGES_TARGET_SUPABASE_REF: 'SUPABASE_PROJECT_REF の検証に失敗しました。',
  PAGES_TARGET_SUPABASE_MATCH: 'VITE_SUPABASE_URL と SUPABASE_PROJECT_REF の対応が正しくありません。',
}

class TargetError extends Error {
  constructor(codes) {
    super(codes.join(', '))
    this.codes = codes
  }
}

function validInput(value) {
  return typeof value === 'string' && Boolean(value.trim())
}

class InputError extends Error {
  constructor(fields) {
    super('PAGES_INPUT')
    this.fields = fields
  }
}

export async function syncProduction(env, request = fetch) {
  const errors = []
  if (env.CLOUDFLARE_PAGES_PROJECT !== project) errors.push('PAGES_TARGET_PROJECT')
  if (env.CLOUDFLARE_PAGES_BRANCH !== 'main') errors.push('PAGES_TARGET_BRANCH')
  if (env.GITHUB_REF !== 'refs/heads/main') errors.push('PAGES_TARGET_REF')
  if (env.DEPLOY_ENV !== 'production') errors.push('PAGES_TARGET_ENV')
  if (!/^[a-f0-9]{32}$/.test(env.CLOUDFLARE_ACCOUNT_ID)) errors.push('PAGES_TARGET_ACCOUNT')

  const urlValid = validInput(env.VITE_SUPABASE_URL)
  const refValid = validInput(env.SUPABASE_PROJECT_REF)
  if (!urlValid) errors.push('PAGES_TARGET_SUPABASE_URL')
  if (!refValid) errors.push('PAGES_TARGET_SUPABASE_REF')
  if (urlValid && refValid && env.VITE_SUPABASE_URL !== 'https://' + env.SUPABASE_PROJECT_REF + '.supabase.co') {
    errors.push('PAGES_TARGET_SUPABASE_MATCH')
  }
  if (errors.length) throw new TargetError(errors)

  const invalid = []
  for (const name of ['VITE_SUPABASE_ANON_KEY', 'IMG_ORIGIN']) {
    if (!validInput(env[name])) invalid.push('Variables / ' + name)
  }
  for (const name of [...secretNames, 'CLOUDFLARE_API_TOKEN']) {
    if (!validInput(env[name])) invalid.push('Secrets / ' + name)
  }
  if (invalid.length) throw new InputError(invalid)

  const vars = {
    SUPABASE_URL: env.VITE_SUPABASE_URL,
    SUPABASE_ANON_KEY: env.VITE_SUPABASE_ANON_KEY,
    SANITY_DATASET: 'production',
    SQUARE_ENVIRONMENT: 'production',
    IMG_ORIGIN: env.IMG_ORIGIN,
  }
  const env_vars = {}
  for (const [name, value] of Object.entries(vars)) env_vars[name] = { type: 'plain_text', value }
  for (const name of secretNames) env_vars[name] = { type: 'secret_text', value: env[name] }

  const url = 'https://api.cloudflare.com/client/v4/accounts/' + env.CLOUDFLARE_ACCOUNT_ID + '/pages/projects/' + project
  const headers = { Authorization: 'Bearer ' + env.CLOUDFLARE_API_TOKEN, 'Content-Type': 'application/json' }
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
    process.exitCode = 1
    if (error instanceof TargetError) {
      for (const code of error.codes) console.error('::error::' + code + ' ' + targetMessages[code])
      return
    }
    if (error instanceof InputError) {
      for (const field of error.fields) console.error('::error::PAGES_INPUT GitHub ' + field + ' の検証に失敗しました。')
      return
    }
    const code = ['PAGES_PREFLIGHT', 'PAGES_SYNC'].includes(error?.message)
      ? error.message : 'PAGES_SYNC'
    console.error('::error::' + code + ' 本番Pagesの設定同期を中止しました。運用手順を確認してください。')
  })
}
