import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const ps = fs
  .readFileSync(new URL('./_project-status.mjs', import.meta.url), 'utf8')
  .match(/const ps = `([\s\S]*?)`/)[1]
const tok = execFileSync('powershell', ['-NoProfile', '-Command', ps], {
  encoding: 'utf8',
}).trim()

const migration = fs.readFileSync(
  new URL('../supabase/migrations/20261122040000_superadmin_sonshas_only.sql', import.meta.url),
  'utf8',
)

const query = `${migration}

select email, role from public.app_admins order by email;
select email, role from public.users
where lower(email) in ('sonshasopunga@gmail.com','rulieeykenya@gmail.com')
order by email;
`

const response = await fetch(
  'https://api.supabase.com/v1/projects/zjxjfqencodctnijvtjz/database/query',
  {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tok}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(45_000),
  },
)
const body = await response.json().catch(() => ({}))
console.log(response.status, JSON.stringify(body, null, 2))
if (!response.ok) process.exit(1)
