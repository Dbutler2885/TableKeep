import { assignCarrySlots, carryRuleFor, type CarryRule, type CarrySlot } from '../../carrierRules'
import type { LubecCarrier, LubecGear } from './gearRecord'
import { lubecBothHandsRefusal, type LubecHandLimits } from '../handLimits'
import { lubecHandsUnavailable } from './placement'

type Change = { ok: true; gear: LubecGear } | { ok: false; msg: string }

function withGrip(gear: LubecGear, id: string, slots: CarrySlot[] | null): LubecGear {
  return { ...gear, carriers: gear.carriers.map((c) => {
    if (c.id !== id) return c
    const { carrySlot: _previous, ...rest } = c
    return { ...rest, carried: slots !== null, ...(slots?.length === 1 ? { carrySlot: slots[0] } : {}) }
  }) }
}

export const putDownCarrier = (gear: LubecGear, id: string) => withGrip(gear, id, null)

function lift(gear: LubecGear, carrier: LubecCarrier, rule: CarryRule, hands: LubecHandLimits): Change {
  const reason = rule.hands === 2 && lubecBothHandsRefusal(hands)
  if (reason) return { ok: false, msg: reason }
  const taken = lubecHandsUnavailable(gear, hands)
  const slots = assignCarrySlots(rule, taken, carrier.carrySlot)
  if (!slots) return { ok: false, msg: rule.hands === 2 ? 'Free both hands first.' : 'Free one hand first.' }
  return { ok: true, gear: withGrip(gear, carrier.id, slots) }
}

/** Check permission and available hands before asking for any dice. */
export function planPickup(gear: LubecGear, carrier: LubecCarrier, hands: LubecHandLimits): Change {
  const rule = carryRuleFor(gear.carryRules, carrier.id)
  if (!rule?.allowed) return { ok: false, msg: rule ? 'Carrying prohibited by the GM.' : 'Ask the GM to allow carrying.' }
  return lift(gear, carrier, rule, hands)
}

/** Apply changes to a live load immediately. A check is for the next pickup. */
export function setCarryRule(gear: LubecGear, carrier: LubecCarrier, rule: CarryRule, hands: LubecHandLimits): Change {
  const next = { ...gear, carryRules: { ...gear.carryRules, [carrier.id]: rule } }
  if (!carrier.carried) return { ok: true, gear: next }
  const released = putDownCarrier(next, carrier.id)
  if (!rule.allowed) return { ok: true, gear: released }
  return lift(released, carrier, rule, hands)
}
