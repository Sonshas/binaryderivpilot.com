import { edgeErrorMessage } from '@/services/system-issues'

/** Shared deposit result helpers (legacy filename; MegaPay rail removed). */
export interface MegapayDepositConfig {
  enabled: boolean
  kesPerUsd: number
  minKes: number
  maxKes: number
  quickAmounts?: number[]
  message: string | null
}

export interface MegapayDepositState {
  depositId: string
  reference: string | null
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED'
  amountUsd: number
  amountKes: number
  receipt: string | null
  failureReason: string | null
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: string }

export const UNAVAILABLE = 'Deposits temporarily unavailable'

export async function errorMessage(error: unknown): Promise<string> {
  return edgeErrorMessage(error, UNAVAILABLE, { area: 'deposits', operation: 'edge.deposit' })
}

export function mapState(raw: Record<string, unknown>): MegapayDepositState {
  return {
    depositId: String(raw.deposit_id),
    reference: (raw.reference as string | null) ?? null,
    status: String(raw.status) as MegapayDepositState['status'],
    amountUsd: Number(raw.amount_usd),
    amountKes: Number(raw.amount_kes),
    receipt: (raw.receipt as string | null) ?? null,
    failureReason: (raw.failure_reason as string | null) ?? null,
  }
}
