import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const ps = fs.readFileSync(new URL('./_project-status.mjs', import.meta.url), 'utf8').match(
  /const ps = `([\s\S]*?)`/,
)[1]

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
      query: `
update public.system_issues
set resolved_at = now()
where resolved_at is null;
select count(*)::int as open_left from public.system_issues where resolved_at is null;
`,
    }),
    signal: AbortSignal.timeout(45_000),
  },
)
console.log(await response.text())
