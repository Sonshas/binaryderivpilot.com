import { describe, expect, it } from 'vitest'
import {
  DIGIT_CONTRACT_KINDS,
  calculateTradeResult,
  contractCanWin,
  digitPayoutRate,
  payoutFor,
  selectionForKind,
  settleDigitContract as settleViaContracts,
  winningDigitCount,
  type DigitContractKind,
} from '@/domain/digit-contracts'
import {
  calculateAccountTradeResult,
  settleDigitContract as settleViaOutcome,
} from '@/domain/outcome'
import { contractDigitWins } from '@/domain/outcome/digit-graph'
import { settledResult } from '@/domain/trade-result'
import { STANDARD_PAYOUT_RATE } from '@/domain/digit-contracts'

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const

/** Every contract wins strictly by its own terms on the exit digit. */
function expectedForKind(kind: DigitContractKind, digit: number, target: number | null = null): 'WIN' | 'LOSS' {
  const t = target ?? 0
  const win =
    kind === 'EVEN'
      ? digit % 2 === 0
      : kind === 'ODD'
        ? digit % 2 === 1
        : kind === 'MATCH'
          ? digit === t
          : kind === 'DIFFER'
            ? digit !== t
            : kind === 'OVER'
              ? digit > t
              : digit < t
  return win ? 'WIN' : 'LOSS'
}

function settleInput(kind: DigitContractKind, target: number | null, exitDigit: number) {
  const selection = selectionForKind(kind, target)
  return {
    ...selection,
    exitPrice: 0,
    exitDigit,
  }
}

describe('exhaustive outcome matrix — all trade types (settled on the exit digit)', () => {
  it('covers every EVEN / ODD × exit digit 0–9 via digit parity', () => {
    for (const kind of ['EVEN', 'ODD'] as const) {
      for (const digit of DIGITS) {
        const want = expectedForKind(kind, digit)
        const selection = selectionForKind(kind, null)
        expect(calculateTradeResult(kind, null, digit)).toBe(want)
        expect(calculateAccountTradeResult(digit, kind.toLowerCase())).toBe(want)
        expect(settleViaContracts(settleInput(kind, null, digit))).toBe(want === 'WIN' ? 'won' : 'lost')
        expect(settleViaOutcome(settleInput(kind, null, digit))).toBe(want === 'WIN' ? 'won' : 'lost')
        expect(
          settledResult({
            status: want === 'WIN' ? 'won' : 'lost',
            ...selection,
            exitDigit: digit,
          }),
        ).toBe(want)
        expect(
          contractDigitWins(digit, {
            contractType: selection.contractType,
            contractOption: selection.contractOption,
            selectedDigit: 0,
            barrier: 0,
          }),
        ).toBe(want === 'WIN')
      }
    }
  })

  it('covers every MATCH / DIFFER × target 0–9 × exit digit 0–9', () => {
    for (const kind of ['MATCH', 'DIFFER'] as const) {
      for (const target of DIGITS) {
        for (const digit of DIGITS) {
          const want = expectedForKind(kind, digit, target)
          const selection = selectionForKind(kind, target)
          expect(calculateTradeResult(kind, target, digit)).toBe(want)
          expect(calculateAccountTradeResult(digit, kind.toLowerCase(), target, null)).toBe(want)
          expect(settleViaContracts(settleInput(kind, target, digit))).toBe(want === 'WIN' ? 'won' : 'lost')
          expect(settleViaOutcome(settleInput(kind, target, digit))).toBe(want === 'WIN' ? 'won' : 'lost')
          expect(
            settledResult({
              status: want === 'WIN' ? 'won' : 'lost',
              ...selection,
              exitDigit: digit,
            }),
          ).toBe(want)
          expect(
            contractDigitWins(digit, {
              contractType: selection.contractType,
              contractOption: selection.contractOption,
              selectedDigit: target,
              barrier: 0,
            }),
          ).toBe(want === 'WIN')
        }
      }
    }
  })

  it('covers every OVER / UNDER × barrier 0–9 × exit digit 0–9', () => {
    for (const kind of ['OVER', 'UNDER'] as const) {
      for (const barrier of DIGITS) {
        for (const digit of DIGITS) {
          const want = expectedForKind(kind, digit, barrier)
          const selection = selectionForKind(kind, barrier)
          expect(calculateTradeResult(kind, barrier, digit)).toBe(want)
          expect(calculateAccountTradeResult(digit, kind.toLowerCase(), null, barrier)).toBe(want)
          expect(settleViaContracts(settleInput(kind, barrier, digit))).toBe(want === 'WIN' ? 'won' : 'lost')
          expect(settleViaOutcome(settleInput(kind, barrier, digit))).toBe(want === 'WIN' ? 'won' : 'lost')
          expect(
            settledResult({
              status: want === 'WIN' ? 'won' : 'lost',
              ...selection,
              exitDigit: digit,
            }),
          ).toBe(want)
          expect(
            contractDigitWins(digit, {
              contractType: selection.contractType,
              contractOption: selection.contractOption,
              selectedDigit: 0,
              barrier,
            }),
          ).toBe(want === 'WIN')
        }
      }
    }
  })

  it('reports the true number of winning digits for every selectable contract', () => {
    expect(winningDigitCount(selectionForKind('EVEN', null))).toBe(5)
    expect(winningDigitCount(selectionForKind('ODD', null))).toBe(5)
    for (const target of DIGITS) {
      expect(winningDigitCount(selectionForKind('MATCH', target))).toBe(1)
      expect(winningDigitCount(selectionForKind('DIFFER', target))).toBe(9)
      if (target < 9) expect(winningDigitCount(selectionForKind('OVER', target))).toBe(9 - target)
      if (target > 0) expect(winningDigitCount(selectionForKind('UNDER', target))).toBe(target)
      for (const kind of DIGIT_CONTRACT_KINDS) {
        const sel = selectionForKind(kind, kind === 'EVEN' || kind === 'ODD' ? null : target)
        if (!contractCanWin(sel)) continue
        const wins = DIGITS.filter((d) => expectedForKind(kind, d, target) === 'WIN').length
        expect(winningDigitCount(sel)).toBe(wins)
      }
    }
    expect(contractCanWin(selectionForKind('OVER', 9))).toBe(false)
    expect(contractCanWin(selectionForKind('UNDER', 0))).toBe(false)
    expect(digitPayoutRate(selectionForKind('OVER', 9))).toBe(0)
    expect(digitPayoutRate(selectionForKind('UNDER', 0))).toBe(0)
    expect(digitPayoutRate(selectionForKind('EVEN', null))).toBe(STANDARD_PAYOUT_RATE)
  })

  it('pays stake×(1+rate) on wins and 0 on losses, with rate = 0.9761/p_win - 1 per contract', () => {
    const stake = 10
    expect(payoutFor(stake, STANDARD_PAYOUT_RATE, 'won')).toBe(19.52)
    for (const kind of DIGIT_CONTRACT_KINDS) {
      const target = kind === 'EVEN' || kind === 'ODD' ? null : 5
      const rate = digitPayoutRate(selectionForKind(kind, target))
      const wonPayout = payoutFor(stake, rate, 'won')
      for (const digit of DIGITS) {
        const want = expectedForKind(kind, digit, target)
        const outcome = settleViaOutcome(settleInput(kind, target, digit))
        expect(outcome).toBe(want === 'WIN' ? 'won' : 'lost')
        expect(payoutFor(stake, rate, outcome)).toBe(want === 'WIN' ? wonPayout : 0)
      }
    }
    // MATCH 5 pays ~9.761x stake, DIFFER 5 pays ~1.0845x, OVER 5 (4 digits) pays 2.4402x
    expect(payoutFor(stake, digitPayoutRate(selectionForKind('MATCH', 5)), 'won')).toBe(97.61)
    expect(payoutFor(stake, digitPayoutRate(selectionForKind('DIFFER', 5)), 'won')).toBe(10.84)
    expect(payoutFor(stake, digitPayoutRate(selectionForKind('OVER', 5)), 'won')).toBe(24.4)
  })

  it('falls back to last digit of exitPrice when exitDigit is missing', () => {
    const price = 1234.57 // last digit 7 → ODD wins, EVEN loses, MATCH 7 wins, DIFFER 7 loses, OVER 6 wins
    expect(
      settleViaOutcome({
        contractType: 'EVEN_ODD',
        contractOption: 'odd',
        selectedDigit: null,
        barrier: null,
        exitPrice: price,
      }),
    ).toBe('won')
    expect(
      settleViaOutcome({
        contractType: 'EVEN_ODD',
        contractOption: 'even',
        selectedDigit: null,
        barrier: null,
        exitPrice: price,
      }),
    ).toBe('lost')
    expect(
      settleViaOutcome({
        contractType: 'MATCH_DIFFER',
        contractOption: 'match',
        selectedDigit: 7,
        barrier: null,
        exitPrice: price,
      }),
    ).toBe('won')
    expect(
      settleViaOutcome({
        contractType: 'OVER_UNDER',
        contractOption: 'over',
        selectedDigit: null,
        barrier: 6,
        exitPrice: price,
      }),
    ).toBe('won')
    expect(
      settleViaContracts({
        contractType: 'MATCH_DIFFER',
        contractOption: 'differ',
        selectedDigit: 7,
        barrier: null,
        exitPrice: price,
      }),
    ).toBe('lost')
    expect(
      settleViaContracts({
        contractType: 'MATCH_DIFFER',
        contractOption: 'differ',
        selectedDigit: 3,
        barrier: null,
        exitPrice: price,
      }),
    ).toBe('won')
  })

  it('rejects impossible OVER 9 / UNDER 0 as cannot-win selections', () => {
    expect(contractCanWin(selectionForKind('OVER', 9))).toBe(false)
    expect(contractCanWin(selectionForKind('UNDER', 0))).toBe(false)
  })
})
