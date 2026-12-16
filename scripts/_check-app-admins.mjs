import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const ps = fs
  .readFileSync(new URL('./_project-status.mjs', import.meta.url), 'utf8')
  .match(/const ps = `([\s\S]*?)`/)[1]
const tok = execFileSync('powershell', ['-NoProfile', '-Command', ps], {
  encoding: 'utf8',
}).trim()

const response = await fetch(
  'https://api.supabase.com/v1/projects/zjxjfqencodctnijvtjz/database/query',
  {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tok}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query: `select email, role from public.app_admins order by email`,
    }),
    signal: AbortSignal.timeout(45_000),
  },
)
console.log(response.status, JSON.stringify(await response.json(), null, 2))
