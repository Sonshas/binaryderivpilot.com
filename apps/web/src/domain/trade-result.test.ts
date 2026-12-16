import { describe, expect, it } from 'vitest'
import hostSchema from '../../../../migrations/20260920111952_smartbasebinary_host_schema.sql?raw'
import { hostSchemaSection } from './host-schema-section'
import {
  DIGIT_CONTRACT_KINDS,
  calculateTradeResult,
  selectionForKind,
  settleDigitContract,
  type DigitContractKind,
} from '@/domain/digit-contracts'
import { settledResult } from '@/domain/trade-result'

const settleMigration = hostSchemaSection(hostSchema, '20261008140000_admin_win_rate_settlement.sql')

function expectedAccount(kind: DigitContractKind, target: number, digit: number): 'WIN' | 'LOSS' {
  const win =
    kind === 'EVEN'
      ? digit % 2 === 0
      : kind === 'ODD'
        ? digit % 2 === 1
        : kind === 'MATCH'
          ? digit === target
          : kind === 'DIFFER'
            ? digit !== target
            : kind === 'OVER'
              ? digit > target
              : digit < target
  return win ? 'WIN' : 'LOSS'
}

describe('calculateTradeResult (every contract settles on the exit digit by its own terms)', () => {
  it('EVEN/ODD by parity, MATCH ==, DIFFER !=, OVER >, UNDER < the target', () => {
    for (const kind of DIGIT_CONTRACT_KINDS) {
      for (let target = 0; target <= 9; target += 1) {
        for (let digit = 0; digit <= 9; digit += 1) {
          expect(calculateTradeResult(kind, target, digit)).toBe(expectedAccount(kind, target, digit))
        }
      }
    }
  })
})

describe('settleDigitContract (settles on the exit digit)', () => {
  it('settles every trade type by its own terms', () => {
    for (const kind of DIGIT_CONTRACT_KINDS) {
      for (let target = 0; target <= 9; target += 1) {
        const selection = selectionForKind(kind, target)
        for (let digit = 0; digit <= 9; digit += 1) {
          const outcome = settleDigitContract({ ...selection, exitPrice: 0, exitDigit: digit })
          expect(outcome).toBe(expectedAccount(kind, target, digit) === 'WIN' ? 'won' : 'lost')
        }
      }
    }
  })
})

describe('settledResult', () => {
  it('shows the outcome the account was paid on, which matches the exit digit for current rules', () => {
    for (const kind of DIGIT_CONTRACT_KINDS) {
      for (let target = 0; target <= 9; target += 1) {
        const selection = selectionForKind(kind, target)
        for (let digit = 0; digit <= 9; digit += 1) {
          const outcome = settleDigitContract({ ...selection, exitPrice: 0, exitDigit: digit })
          expect(settledResult({ status: outcome, ...selection, exitDigit: digit })).toBe(
            expectedAccount(kind, target, digit),
          )
        }
      }
    }
  })

  it('keeps the stored result of older trades and maps open / refunded states', () => {
    const base = {
      contractType: 'EVEN_ODD' as const,
      contractOption: 'even' as const,
      selectedDigit: null,
      barrier: null,
      exitDigit: 7,
    }
    expect(settledResult({ ...base, status: 'won' })).toBe('WIN')
    expect(settledResult({ ...base, status: 'lost' })).toBe('LOSS')
    expect(settledResult({ ...base, status: 'open' })).toBe('OPEN')
    expect(settledResult({ ...base, status: 'cancelled' })).toBe('REFUNDED')
    expect(settledResult({ ...base, status: 'tie' })).toBe('REFUNDED')
  })
})
describe('SQL settle_real_trade rule', () => {
  it('uses admin REAL_WIN_RATE_PERCENT (no natural contract branches)', () => {
    const sql = settleMigration.replace(/\s+/g, ' ')
    expect(sql).toContain("key = 'REAL_WIN_RATE_PERCENT'")
    expect(sql).toContain('v_digit < v_win_digits')
    expect(sql).not.toContain("t.contract_option = 'even'")
  })
})
