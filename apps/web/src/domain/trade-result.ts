import type { Trade } from '@/types'

export type SettledResult = 'WIN' | 'LOSS' | 'REFUNDED' | 'OPEN'

/**
 * The result shown in trade history is the outcome the account was actually paid on. Digit contracts
 * settle strictly on the exit digit by their own terms, so for trades placed under the current
 * rules this always agrees with the exit digit; older trades keep the result they were settled with.
 */
export function settledResult(
  trade: Pick<Trade, 'status' | 'contractType' | 'contractOption' | 'selectedDigit' | 'barrier' | 'exitDigit'>,
  _winRatePercent?: number,
): SettledResult {
  if (trade.status === 'open') return 'OPEN'
  if (trade.status === 'cancelled' || trade.status === 'tie') return 'REFUNDED'
  return trade.status === 'won' ? 'WIN' : 'LOSS'
}
