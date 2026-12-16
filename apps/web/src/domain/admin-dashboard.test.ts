import { describe, expect, it } from 'vitest'
import webSource from './admin-dashboard.ts?raw'
import denoSource from '../../../../supabase/functions/_shared/admin-dashboard.ts?raw'
import dashboardFn from '../../../../supabase/functions/admin-dashboard/index.ts?raw'
import directAdmin from '../../../../supabase/functions/_shared/direct-admin.ts?raw'
import realWalletFn from '../../../../supabase/functions/real-wallet/index.ts?raw'
import withdrawServer from '../../../../supabase/functions/_shared/payments/withdraw-server.ts?raw'
import { nairobiDateKey } from '@/domain/admin-earnings'
import {
  DASHBOARD_STAFF_ROLES,
  collectedTotals,
  isCreditedDeposit,
  isDashboardStaffRole,
  mergeJoinedUsers,
  splitMpesaDeposits,
  toDashboardDeposit,
  type DepositSource,
} from '@/domain/admin-dashboard'

function deposit(overrides: Partial<DepositSource> = {}): DepositSource {
  return {
    id: 'd1',
    user_id: 'u1',
    amount: '3.85',
    currency: 'USD',
    status: 'COMPLETED',
    provider: 'megapay',
    method: 'mpesa',
    mpesa_receipt: null,
    callback_amount_kes: null,
    details: { amount_kes: '500', mpesa_receipt: 'RECEIPT10', completed_at: '2026-10-03T09:36:17.466Z' },
    created_at: '2026-10-03T09:30:00.000Z',
    updated_at: '2026-10-03T09:36:17.466Z',
    is_simulated: false,
    account_mode: 'real',
    ...overrides,
  }
}

describe('shared module', () => {
  it('web and edge copies are byte-identical', () => {
    expect(denoSource).toBe(webSource)
  })

  it('uses the same staff roles as admin-withdrawals', () => {
    const match = withdrawServer.match(/WITHDRAWAL_ADMIN_ROLES = new Set\(\[([^\]]+)\]\)/)
    expect(match).toBeTruthy()
    const roles = [...match![1].matchAll(/['"]([^'"]+)['"]/g)].map((part) => part[1])
    expect([...DASHBOARD_STAFF_ROLES]).toEqual(roles)
  })
})

describe('isDashboardStaffRole', () => {
  it('allows admin, superadmin, and finance only', () => {
    expect(isDashboardStaffRole('admin')).toBe(true)
    expect(isDashboardStaffRole(' superadmin ')).toBe(true)
    expect(isDashboardStaffRole('finance')).toBe(true)
    expect(isDashboardStaffRole('trader')).toBe(false)
    expect(isDashboardStaffRole('support')).toBe(false)
    expect(isDashboardStaffRole('compliance')).toBe(false)
    expect(isDashboardStaffRole('')).toBe(false)
    expect(isDashboardStaffRole(null)).toBe(false)
  })
})

describe('collected money', () => {
  const rows = [
    deposit(),
    deposit({ id: 'pending', status: 'PENDING', amount: '0.77', details: { amount_kes: '100' } }),
    deposit({ id: 'failed', status: 'FAILED', amount: '0.77', details: { amount_kes: '100' } }),
    deposit({ id: 'cancelled', status: 'CANCELLED', amount: '12.31', details: { amount_kes: '1600' } }),
    deposit({ id: 'sim', is_simulated: true, amount: '99', details: { amount_kes: '9999' } }),
    deposit({ id: 'demo', account_mode: 'demo', amount: '50', details: { amount_kes: '5000' } }),
    deposit({ id: 'card', method: 'card', status: 'COMPLETED', amount: '20', details: { amount_kes: '2000' } }),
  ]

  it('counts only completed real M-Pesa deposits', () => {
    const { collected, other } = splitMpesaDeposits(rows)
    expect(collected.map((row) => row.id)).toEqual(['d1'])
    expect(other.map((row) => row.id)).toEqual(['pending', 'failed', 'cancelled'])
    expect(isCreditedDeposit(rows[0])).toBe(true)
    expect(isCreditedDeposit(rows[1])).toBe(false)
    const totals = collectedTotals(collected)
    expect(totals).toEqual({ usd: 3.85, kes: 500, count: 1 })
    expect(collectedTotals(other).usd).not.toBe(3.85)
    expect(collectedTotals([])).toEqual({ usd: 0, kes: 0, count: 0 })
  })

  it('keeps a completed service payment on the collected deposits list', () => {
    const { collected } = splitMpesaDeposits([
      deposit({
        id: 'scan',
        amount: '50',
        details: {
          type: 'service_charge',
          amount_kes: '6700',
          kind: 'scanner',
          payment: 'AI scanner',
          completed_at: '2026-10-03T09:36:17.466Z',
        },
      }),
    ])
    expect(collected.map((row) => row.id)).toEqual(['scan'])
    expect(collected[0]?.payment).toBe('AI scanner')
    expect(collectedTotals(collected)).toEqual({ usd: 50, kes: 6700, count: 1 })
  })

  it('reads KES and the receipt without copying raw provider details', () => {
    const view = toDashboardDeposit(
      deposit({
        mpesa_receipt: null,
        details: {
          amount_kes: '500',
          mpesa_receipt: 'RECEIPT10',
          phone_masked: '07****123',
          failure_raw: { secret: true },
          completed_at: '2026-10-03T09:36:17.466Z',
        },
      }),
    )
    expect(view.amount_usd).toBe(3.85)
    expect(view.amount_kes).toBe(500)
    expect(view.receipt).toBe('RECEIPT10')
    expect(view.credited_at).toBe('2026-10-03T09:36:17.466Z')
    expect(view).not.toHaveProperty('details')
    expect(JSON.stringify(view)).not.toContain('phone_masked')
    expect(JSON.stringify(view)).not.toContain('failure_raw')
    expect(JSON.stringify(view)).not.toContain('07****123')
  })

  it('prefers the receipt column and callback KES when both are stored', () => {
    const view = toDashboardDeposit(
      deposit({
        mpesa_receipt: 'COLUMNRC',
        callback_amount_kes: '480',
        details: { amount_kes: '500', mpesa_receipt: 'DETAILSRC' },
      }),
    )
    expect(view.receipt).toBe('COLUMNRC')
    expect(view.amount_kes).toBe(480)
  })
})

describe('mergeJoinedUsers', () => {
  it('lists newest signup first and keeps the auth role', () => {
    const users = mergeJoinedUsers(
      [
        { id: 'old', email: 'old@example.com', created_at: '2026-01-01T00:00:00.000Z', app_role: 'trader' },
        { id: 'new', email: 'new@example.com', created_at: '2026-10-01T00:00:00.000Z', app_role: 'superadmin' },
      ],
      [
        { id: 'new', email: 'other@example.com', role: 'trader' },
        { id: 'old', email: null, role: 'admin' },
      ],
    )
    expect(users.map((user) => user.id)).toEqual(['new', 'old'])
    expect(users[0]).toMatchObject({ email: 'new@example.com', role: 'superadmin' })
    expect(users[1]).toMatchObject({ email: 'old@example.com', role: 'trader' })
  })
})

describe('deposit reads are not replaced with an empty list', () => {
  it('does not let the auth user directory win the overview with no deposits', () => {
    expect(dashboardFn).not.toContain('loadDashboardViaAuthAdmin')
    expect(dashboardFn).not.toContain('deposits: []')
  })

  it('does not treat a failed deposit query as zero money', () => {
    expect(directAdmin).not.toContain('depositRows = []')
  })

  it('returns wallet activity instead of hardcoded empty deposits', () => {
    expect(realWalletFn).toContain('readActivity')
    expect(realWalletFn).toContain('readActivityViaRest')
    expect(realWalletFn).not.toContain('deposits: []')
  })

  it('loads the admin overview from pooler selects before Data API', () => {
    const fn = directAdmin.slice(directAdmin.indexOf('export async function loadAdminDashboardSources'))
    expect(fn).toContain('loadAdminDashboardSourcesSql')
    expect(fn).toContain('loadAdminDashboardSourcesRest')
    expect(fn.indexOf('loadAdminDashboardSourcesSql')).toBeLessThan(fn.indexOf('loadAdminDashboardSourcesRest'))
    expect(fn).not.toContain('Promise.any')
    expect(directAdmin).toContain('limit ${DEPOSIT_CAP}')
    expect(directAdmin).toContain('count(*)::int as lifetime')
    expect(directAdmin).not.toContain('OVERVIEW_DEPOSIT_CAP')
    expect(directAdmin).toContain("jsonb_build_object(")
    expect(directAdmin).toContain('deposits?select=')
    expect(directAdmin).toContain('deposit_reporting_splits(gross_kes,fee_kes,net_kes)&account_mode')
  })

  it('aggregates earned KES by Nairobi credit day, not STK created_at', () => {
    expect(directAdmin).toContain("nullif(d.details->>'completed_at', '')::timestamptz")
    expect(directAdmin).toContain('earnedKesByDayFromRows')
    expect(directAdmin).toContain('order by coalesce(')
    expect(dashboardFn).toContain('sqlEarnedKesByDay')
    expect(dashboardFn).toContain("admin.rpc('admin_earned_kes_by_day')")
    expect(dashboardFn).toContain('row.credited_at ?? row.created_at')
  })
})

describe('late-settled deposits', () => {
  it('attributes KES to the Nairobi completion day, not the STK created day', () => {
    const late = toDashboardDeposit(
      deposit({
        id: 'late-nov',
        created_at: '2026-11-13T17:11:41.291Z',
        updated_at: '2026-12-15T17:57:04.862Z',
        callback_amount_kes: 24300,
        details: {
          amount_kes: '24300',
          completed_at: '2026-12-15T17:57:04.862Z',
        },
      }),
    )
    expect(nairobiDateKey(late.created_at)).toBe('2026-11-13')
    expect(nairobiDateKey(late.credited_at)).toBe('2026-12-15')
    expect(late.amount_kes).toBe(24300)
    // created-day sum 300700 + these late credits 24300 = 325000 (live Dec 15 gap)
    expect(300700 + (late.amount_kes ?? 0)).toBe(325000)
  })
})
