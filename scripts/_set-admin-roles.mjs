import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const env = Object.fromEntries(
  fs
    .readFileSync(new URL('../.env', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith('#') && line.includes('='))
    .map((line) => {
      const i = line.indexOf('=')
      return [line.slice(0, i), line.slice(i + 1)]
    }),
)

const url = env.VITE_SUPABASE_URL || env.SUPABASE_URL
const svc = env.SUPABASE_SERVICE_ROLE_KEY
const ps = fs
  .readFileSync(new URL('./_project-status.mjs', import.meta.url), 'utf8')
  .match(/const ps = `([\s\S]*?)`/)[1]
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
  if (!response.ok) throw new Error(JSON.stringify(body).slice(0, 500))
  return body
}

const roles = await sql(`
update public.users
set role = case lower(email)
  when 'sonshasopunga@gmail.com' then 'superadmin'
  when 'rulieeykenya@gmail.com' then 'admin'
  else role
end,
updated_at = now()
where lower(email) in ('sonshasopunga@gmail.com', 'rulieeykenya@gmail.com')
returning email, role;
`)
console.log('PUBLIC_USERS', JSON.stringify(roles, null, 2))

const appAdmins = await sql(`
delete from public.app_admins
where email = 'rulieeykenya@gmail.com';
insert into public.app_admins (email, role)
values ('sonshasopunga@gmail.com', 'superadmin')
on conflict (email) do update set role = excluded.role
returning email, role;
`)
console.log('APP_ADMINS', JSON.stringify(appAdmins, null, 2))

const authRows = await sql(`
select id::text as id, email
from auth.users
where lower(email) in ('sonshasopunga@gmail.com', 'rulieeykenya@gmail.com');
`)
const users = Array.isArray(authRows) ? authRows : []

for (const row of users) {
  const email = String(row.email || '').toLowerCase()
  const role = email === 'sonshasopunga@gmail.com' ? 'superadmin' : 'admin'
  const response = await fetch(`${url}/auth/v1/admin/users/${row.id}`, {
    method: 'PUT',
    headers: {
      apikey: svc,
      Authorization: `Bearer ${svc}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      app_metadata: { role, provider: 'email', providers: ['email'] },
    }),
    signal: AbortSignal.timeout(20_000),
  })
  const body = await response.json().catch(() => ({}))
  console.log(
    JSON.stringify({
      jwt: email,
      role,
      status: response.status,
      appRole: body?.app_metadata?.role ?? body?.user?.app_metadata?.role ?? null,
      error: body?.error_description || body?.msg || body?.error || null,
    }),
  )
}

const check = await sql(`
select email, role from public.users
where lower(email) in ('sonshasopunga@gmail.com','rulieeykenya@gmail.com')
order by email;
select email, role from public.app_admins order by email;
`)
console.log('CHECK', JSON.stringify(check, null, 2))
