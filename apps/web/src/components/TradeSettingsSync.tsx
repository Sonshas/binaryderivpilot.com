import { useEffect } from 'react'
import { useAuthSession } from '@/hooks/useAuth'
import { syncTradeSettingsFromServer } from '@/services/trade-settings-sync'

const REFRESH_MS = 60_000

/** Keeps this browser's trade settings in step with the admin's saved values while signed in. */
export function TradeSettingsSync() {
  const { user } = useAuthSession()
  const userId = user?.id ?? null

  useEffect(() => {
    if (!userId) return
    void syncTradeSettingsFromServer()
    const timer = setInterval(() => void syncTradeSettingsFromServer(), REFRESH_MS)
    const onFocus = () => void syncTradeSettingsFromServer()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [userId])

  return null
}
