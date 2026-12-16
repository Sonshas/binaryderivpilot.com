import { execFileSync } from 'node:child_process'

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

const response = await fetch(
  'https://api.supabase.com/v1/projects/zjxjfqencodctnijvtjz',
  { headers: { Authorization: `Bearer ${tok}` } },
)
const body = await response.json().catch(() => ({}))
console.log(
  JSON.stringify({
    status: response.status,
    projectStatus: body.status ?? null,
    database: body.database ?? null,
    name: body.name ?? null,
  }),
)
