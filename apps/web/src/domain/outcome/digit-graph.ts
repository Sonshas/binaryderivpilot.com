import { DEFAULT_WIN_RATE_PERCENT } from './win-rate.ts'
import { digitWinsContract } from './settle.ts'
import type { ContractOption, ContractType } from '@/types'

export function settlementSampleWinRate(sampleSize: number, winCount: number): number | null {
  if (sampleSize <= 0) return null
  return Math.round((winCount / sampleSize) * 10_000) / 100
}

/** Winning digits mirror settlement: every digit contract wins strictly by its own terms on the exit digit. */
export function contractDigitWins(
  digit: number,
  input: {
    contractType: ContractType
    contractOption: ContractOption
    selectedDigit: number
    barrier: number
  },
  winRatePercent: number = DEFAULT_WIN_RATE_PERCENT,
): boolean {
  if (!Number.isInteger(digit) || digit < 0 || digit > 9) return false
  void winRatePercent
  return (
    digitWinsContract(
      digit,
      input.contractOption,
      input.contractType === 'MATCH_DIFFER' ? input.selectedDigit : null,
      input.contractType === 'OVER_UNDER' ? input.barrier : null,
    ) === true
  )
}

export function digitSettlesWin(
  digit: number,
  input: {
    contractType: ContractType
    contractOption: ContractOption
    selectedDigit: number
    barrier: number
  },
  winRatePercent: number = DEFAULT_WIN_RATE_PERCENT,
): boolean {
  return contractDigitWins(digit, input, winRatePercent)
}

export function contractSettlementHeadline(
  input: {
    contractType: ContractType
    contractOption: ContractOption
    selectedDigit: number
    barrier: number
  },
  winRatePercent: number = DEFAULT_WIN_RATE_PERCENT,
): string {
  const winning = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((digit) => contractDigitWins(digit, input, winRatePercent))
  const side = input.contractOption.toUpperCase()
  const target =
    input.contractType === 'MATCH_DIFFER'
      ? input.selectedDigit
      : input.contractType === 'OVER_UNDER'
        ? input.barrier
        : ''
  const list = winning.length > 0 ? winning.join(', ') : 'none'
  return `${side}${target === '' ? '' : ` ${target}`} · wins on ${list}`
}

export function winRateNudge(sampleWinPct: number | null, expectedPct = DEFAULT_WIN_RATE_PERCENT): string | null {
  if (sampleWinPct == null) return null
  const target = Math.round(expectedPct * 10) / 10
  const delta = Math.round((sampleWinPct - target) * 10) / 10
  if (Math.abs(delta) < 0.5) return `Sample ${sampleWinPct}% matches ${target}% admin win rate`
  if (delta > 0) return `Sample ${sampleWinPct}% · above ${target}% admin win rate`
  return `Sample ${sampleWinPct}% · below ${target}% admin win rate`
}
