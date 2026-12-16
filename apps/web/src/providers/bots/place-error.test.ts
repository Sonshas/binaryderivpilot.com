import { describe, expect, it } from 'vitest'
import { placeErrorCode } from '../../../../../supabase/functions/_shared/place-error'

describe('place error codes', () => {
  it('reads a Postgres exception prefix', () => {
    expect(placeErrorCode('6543:daily_limit_reached')).toBe('daily_limit_reached')
    expect(placeErrorCode('error: insufficient_funds')).toBe('insufficient_funds')
    expect(placeErrorCode('timeout')).toBeNull()
  })
})
