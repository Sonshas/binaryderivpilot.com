import { Card, PageHeader } from '@/components/ui'

/** Deposits are Daraja-only after MegaPay removal. */
export function AdminPayMode({ embedded = false }: { embedded?: boolean }) {
  const body = (
    <div className="space-y-2" data-testid="admin-pay-mode">
      <p className="font-semibold text-paper">Deposit pay mode</p>
      <p className="text-sm text-mist">
        Real deposits use Safaricom Daraja (M-Pesa STK) only. MegaPay has been removed.
      </p>
      <p className="text-sm text-paper">
        Active method: <span className="font-semibold text-signal">Daraja / M-Pesa</span>
      </p>
    </div>
  )

  if (embedded) return <Card className="space-y-2">{body}</Card>

  return (
    <div>
      <PageHeader title="Pay mode" subtitle="Real deposits use Daraja M-Pesa only." />
      <Card className="space-y-2">{body}</Card>
    </div>
  )
}
