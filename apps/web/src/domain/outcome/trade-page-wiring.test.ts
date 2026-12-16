import { describe, expect, it } from 'vitest'
import { settleDigitContract as settleViaContracts } from '@/domain/digit-contracts'
import {
  calculateAccountTradeResult,
  settleDigitContract as settleViaOutcome,
} from '@/domain/outcome'
import { contractDigitWins } from '@/domain/outcome/digit-graph'
import { settledResult } from '@/domain/trade-result'

describe('outcome wired into trade settlement', () => {
  it('digit-contracts settleDigitContract: every contract wins by its own terms on the exit digit', () => {
    const cases = [
      { contractType: 'EVEN_ODD' as const, contractOption: 'even' as const, selectedDigit: null, barrier: null, exitDigit: 4, expect: 'won' as const },
      { contractType: 'EVEN_ODD' as const, contractOption: 'even' as const, selectedDigit: null, barrier: null, exitDigit: 9, expect: 'lost' as const },
      { contractType: 'EVEN_ODD' as const, contractOption: 'even' as const, selectedDigit: null, barrier: null, exitDigit: 1, expect: 'lost' as const },
      { contractType: 'EVEN_ODD' as const, contractOption: 'even' as const, selectedDigit: null, barrier: null, exitDigit: 0, expect: 'won' as const },
      { contractType: 'EVEN_ODD' as const, contractOption: 'odd' as const, selectedDigit: null, barrier: null, exitDigit: 9, expect: 'won' as const },
      { contractType: 'EVEN_ODD' as const, contractOption: 'odd' as const, selectedDigit: null, barrier: null, exitDigit: 0, expect: 'lost' as const },
      { contractType: 'MATCH_DIFFER' as const, contractOption: 'match' as const, selectedDigit: 7, barrier: null, exitDigit: 7, expect: 'won' as const },
      { contractType: 'MATCH_DIFFER' as const, contractOption: 'match' as const, selectedDigit: 7, barrier: null, exitDigit: 6, expect: 'lost' as const },
      { contractType: 'MATCH_DIFFER' as const, contractOption: 'differ' as const, selectedDigit: 7, barrier: null, exitDigit: 9, expect: 'won' as const },
      { contractType: 'MATCH_DIFFER' as const, contractOption: 'differ' as const, selectedDigit: 7, barrier: null, exitDigit: 7, expect: 'lost' as const },
      { contractType: 'OVER_UNDER' as const, contractOption: 'over' as const, selectedDigit: null, barrier: 5, exitDigit: 3, expect: 'lost' as const },
      { contractType: 'OVER_UNDER' as const, contractOption: 'over' as const, selectedDigit: null, barrier: 5, exitDigit: 6, expect: 'won' as const },
      { contractType: 'OVER_UNDER' as const, contractOption: 'under' as const, selectedDigit: null, barrier: 5, exitDigit: 9, expect: 'lost' as const },
      { contractType: 'OVER_UNDER' as const, contractOption: 'under' as const, selectedDigit: null, barrier: 5, exitDigit: 4, expect: 'won' as const },
    ]
    for (const row of cases) {
      const input = {
        contractType: row.contractType,
        contractOption: row.contractOption,
        selectedDigit: row.selectedDigit,
        barrier: row.barrier,
        exitPrice: 0,
        exitDigit: row.exitDigit,
      }
      expect(settleViaContracts(input)).toBe(row.expect)
      expect(settleViaOutcome(input)).toBe(row.expect)
      expect(settleViaContracts(input)).toBe(settleViaOutcome(input))
    }
  })

  it('settledResult uses account WIN/LOSS for trade history on the trade page', () => {
    expect(
      settledResult({
        status: 'won',
        contractType: 'EVEN_ODD',
        contractOption: 'odd',
        selectedDigit: null,
        barrier: null,
        exitDigit: 9,
      }),
    ).toBe('WIN')
    expect(
      settledResult({
        status: 'lost',
        contractType: 'OVER_UNDER',
        contractOption: 'over',
        selectedDigit: null,
        barrier: 0,
        exitDigit: 0,
      }),
    ).toBe('LOSS')
    expect(
      settledResult({
        status: 'won',
        contractType: 'OVER_UNDER',
        contractOption: 'over',
        selectedDigit: null,
        barrier: 0,
        exitDigit: 1,
      }),
    ).toBe('WIN')
    expect(calculateAccountTradeResult(9, 'odd')).toBe('WIN')
    expect(calculateAccountTradeResult(0, 'odd')).toBe('LOSS')
    expect(calculateAccountTradeResult(0, 'over', null, 0)).toBe('LOSS')
    expect(calculateAccountTradeResult(1, 'over', null, 0)).toBe('WIN')
  })

  it('DigitRow win highlighting matches settlement (every contract by its own terms)', () => {
    const ticket = {
      contractType: 'EVEN_ODD' as const,
      contractOption: 'even' as const,
      selectedDigit: 5,
      barrier: 5,
    }
    expect(contractDigitWins(2, ticket)).toBe(true)
    expect(contractDigitWins(9, ticket)).toBe(false)
    expect(contractDigitWins(1, ticket)).toBe(false)
    expect(contractDigitWins(9, { ...ticket, contractOption: 'odd' })).toBe(true)
    expect(contractDigitWins(0, { ...ticket, contractOption: 'odd' })).toBe(false)
    const match3 = { contractType: 'MATCH_DIFFER' as const, contractOption: 'match' as const, selectedDigit: 3, barrier: 5 }
    expect(contractDigitWins(3, match3)).toBe(true)
    expect(contractDigitWins(7, match3)).toBe(false)
    expect(contractDigitWins(7, { ...match3, contractOption: 'differ' })).toBe(true)
    expect(contractDigitWins(3, { ...match3, contractOption: 'differ' })).toBe(false)
    const over5 = { contractType: 'OVER_UNDER' as const, contractOption: 'over' as const, selectedDigit: 3, barrier: 5 }
    expect(contractDigitWins(6, over5)).toBe(true)
    expect(contractDigitWins(5, over5)).toBe(false)
    expect(contractDigitWins(4, { ...over5, contractOption: 'under' })).toBe(true)
    expect(contractDigitWins(5, { ...over5, contractOption: 'under' })).toBe(false)
  })
})
