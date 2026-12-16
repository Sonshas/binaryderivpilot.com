import type { ReactNode } from 'react'
import { ProgressLoader } from '@/components/ProgressLoader'
import { Alert, PageHeader } from '@/components/ui'
import { isSonshasEmail } from '@/domain/admin-earnings'
import { useAuthSession } from '@/hooks/useAuth'
import { useSuperadmin } from '@/hooks/useSuperadmin'

/** UI gate only; the admin-panel Edge Function and admin_* RPCs enforce the superadmin check. */
export function RequireSuperadmin({ children }: { children: ReactNode }) {
  const { user, loading } = useAuthSession()
  const state = useSuperadmin()
  // Hard deny before unlock UI: Rulli never sees the password gate even if RPC were wrong.
  if (!loading && !isSonshasEmail(user?.email)) {
    return (
      <div data-testid="superadmin-denied">
        <PageHeader title="Forbidden" />
        <Alert tone="danger">This section is limited to the superadmin account.</Alert>
      </div>
    )
  }
  if (loading || state === 'checking') return <ProgressLoader label="Checking access" />
  if (state === 'no') {
    return (
      <div data-testid="superadmin-denied">
        <PageHeader title="Forbidden" />
        <Alert tone="danger">This section is limited to the superadmin account.</Alert>
      </div>
    )
  }
  return children
}
