import { execFileSync } from 'node:child_process'
import fs from 'node:fs'

const ps = `
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices; using System.Text;
public class CredS {
  [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  public static extern bool CredRead(string target, int type, int reservedFlag, out IntPtr credentialPtr);
  [DllImport("advapi32.dll", SetLastError=true)] public static extern bool CredFree(IntPtr cred);
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct CREDENTIAL {
    public int Flags; public int Type; public string TargetName; public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten; public int CredentialBlobSize;
    public IntPtr CredentialBlob; public int Persist; public int AttributeCount; public IntPtr Attributes;
    public string TargetAlias; public string UserName;
  }
  public static string ReadUtf8(string target) {
    IntPtr p; if (!CredRead(target, 1, 0, out p)) return "";
    var c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
    byte[] bytes = new byte[c.CredentialBlobSize]; Marshal.Copy(c.CredentialBlob, bytes, 0, c.CredentialBlobSize); CredFree(p);
    return Encoding.UTF8.GetString(bytes);
  }
}
"@
[CredS]::ReadUtf8('Supabase CLI:supabase')
`

const tok = execFileSync(
  'powershell',
  ['-NoProfile', '-Command', ps],
  { encoding: 'utf8' },
).trim()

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
      signal: AbortSignal.timeout(90_000),
    },
  )
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(`SQL ${response.status}: ${JSON.stringify(body).slice(0, 400)}`)
  }
  return body
}

for (const file of [
  'scripts/_kill-megapay-inserts.sql',
  'scripts/_kill-authenticator-idle.sql',
]) {
  const result = await sql(fs.readFileSync(file, 'utf8'))
  console.log(file, JSON.stringify(result).slice(0, 600))
}

// Soft hard-recover without altering reserved roles.
const softHard = await sql(`
select pg_terminate_backend(pid) as killed,
       usename,
       state
  from pg_stat_activity
 where backend_type = 'client backend'
   and pid <> pg_backend_pid()
   and usename in ('postgres', 'authenticator')
   and (
     state in ('idle in transaction', 'idle in transaction (aborted)')
     or (state = 'idle' and state_change < now() - interval '15 seconds')
     or (state = 'active' and query_start < now() - interval '30 seconds'
         and query ~* 'set_config|megapay_webhook|begin')
   );
`)
console.log('SOFT_HARD', JSON.stringify(softHard).slice(0, 600))

// idle_in_transaction only — idle_session_timeout on authenticator kills Auth /
// PostgREST pooled sessions (signup/login 57P05 "Database error finding user").
await sql(`alter database postgres set idle_session_timeout = '0'`)
await sql(`alter role authenticator set idle_session_timeout = '0'`)
await sql(`alter role authenticator set idle_in_transaction_session_timeout = '20s'`)
await sql(`alter role postgres set idle_in_transaction_session_timeout = '20s'`)
console.log('TIMEOUTS_SET')

const forceDaraja = await sql(`
insert into public.payment_settings (key, value, description)
values (
  'DEPOSIT_PROVIDER',
  'daraja',
  'Active Real deposit rail: daraja only.'
)
on conflict (key) do update
set value = excluded.value,
    description = excluded.description,
    updated_at = now()
returning key, value;
`)
console.log('DEPOSIT_PROVIDER', JSON.stringify(forceDaraja))

const resolveNoise = await sql(`
update public.system_issues
set resolved_at = now()
where resolved_at is null
  and (
    operation ilike '%megapay%'
    or message ilike '%Data API paused%'
    or message ilike '%Wallet read timed out%'
    or message ilike '%webhook insert failed%'
    or message ilike '%Database error finding user%'
    or message ilike '%error sending request%megapay%'
  );
`)
console.log('RESOLVED', JSON.stringify(resolveNoise).slice(0, 200))
const openLeft = await sql(`select count(*)::int as open_left from public.system_issues where resolved_at is null`)
console.log('OPEN_LEFT', JSON.stringify(openLeft))
