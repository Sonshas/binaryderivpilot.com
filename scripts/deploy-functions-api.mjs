// Deploy Supabase Edge Functions through the Management API (no Supabase CLI binary needed).
// Usage: SUPABASE_ACCESS_TOKEN=sbp_... node scripts/deploy-functions-api.mjs <project-ref> [fn1 fn2 ...]
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const fnDir = join(root, 'supabase', 'functions')
const token = process.env.SUPABASE_ACCESS_TOKEN
const [ref, ...only] = process.argv.slice(2)
if (!token || !ref) throw new Error('Need SUPABASE_ACCESS_TOKEN and a project ref')

// Same split as deploy/vultr/deploy-supabase-functions.ps1: only these keep the gateway JWT check.
const verifyJwt = new Set(['megapay-status', 'mpesa-deposit', 'mpesa-withdraw', 'mpesa-withdraw-dispatch', 'scanner-stk'])

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}
const posix = (p) => relative(fnDir, p).split(sep).join('/')

const shared = walk(join(fnDir, '_shared')).filter((f) => f.endsWith('.ts'))
const slugs = readdirSync(fnDir).filter((n) => n !== '_shared' && statSync(join(fnDir, n)).isDirectory())
const targets = only.length ? only : slugs

let failed = 0
for (const slug of targets) {
  const files = [...walk(join(fnDir, slug)).filter((f) => f.endsWith('.ts')), ...shared]
  const form = new FormData()
  form.set('metadata', JSON.stringify({
    entrypoint_path: `functions/${slug}/index.ts`,
    name: slug,
    verify_jwt: verifyJwt.has(slug),
  }))
  for (const f of files) {
    form.append('file', new Blob([readFileSync(f)], { type: 'application/typescript' }), `functions/${posix(f)}`)
  }
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/functions/deploy?slug=${slug}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  })
  const text = await res.text()
  if (!res.ok) {
    failed++
    console.log(`FAIL ${slug} ${res.status} ${text.slice(0, 400)}`)
  } else {
    console.log(`OK   ${slug} ${text.slice(0, 120)}`)
  }
}
process.exitCode = failed ? 1 : 0


