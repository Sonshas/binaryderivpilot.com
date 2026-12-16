import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const ps = fs.readFileSync(new URL('./_project-status.mjs', import.meta.url), 'utf8').match(
  /const ps = `([\s\S]*?)`/,
)[1]

const tok = execFileSync('powershell', ['-NoProfile', '-Command', ps], {
  encoding: 'utf8',
}).trim()

async function sql(query) {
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
  if (!response.ok) throw new Error(JSON.stringify(body).slice(0, 400))
  return body
}

const open = await sql(`
select area, operation, code, left(message, 100) as message, occurrences, last_seen
from public.system_issues
where resolved_at is null
order by occurrences desc
limit 40;
`)
console.log(JSON.stringify(open, null, 2))
