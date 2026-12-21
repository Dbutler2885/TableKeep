import { useState } from 'react'
import type { LubecGearStrength } from './useLubecStrengthAsk'
import type { LubecGear } from '../../ruleSets/lubec/gear/gearRecord'
import type { CarryControls } from './LubecCarryControls'

/** The Gear page's views (B's `show`): On you, the Carriers list, and one carrier's detail. */
export type LubecGearView = { name: 'on-you' | 'carriers' } | { name: 'carrier'; carrierId: string }

/** Which view is showing, and B's `show` and `openCarrier`. */
export function useLubecGearView() {
  const [view, setView] = useState<LubecGearView>({ name: 'on-you' })
  return { view, show: (name: 'on-you' | 'carriers') => setView({ name }), openCarrier: (carrierId: string) => setView({ name: 'carrier', carrierId }) }
}

export type LubecCarrierActsOptions = { gear: LubecGear; change: ((gear: LubecGear) => void) | null; toast: (text: string) => void }

type Options = LubecCarrierActsOptions & { strength: LubecGearStrength; canRuleOnCarriers: boolean }

/** The Carriers view's edits: carrying a carrier, and the add-carrier dialog, open or not. None for a viewer who may only look. */
export function useLubecCarrierActs(options: Options) {
  const [adding, setAdding] = useState(false)
  const carryControls: CarryControls | null = options.change && { ...options, change: options.change }
  return { carryControls, onNewCarrier: options.change && (() => setAdding(true)), adding, close: () => setAdding(false) }
}

export type LubecCarrierActs = ReturnType<typeof useLubecCarrierActs>
