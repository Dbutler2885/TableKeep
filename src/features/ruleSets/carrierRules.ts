// A ruling belongs to one sheet and one carrier. The game system resolves its
// own Strength check and supplies the hand slots already in use.
export type CarryRule = {
  allowed: boolean
  hands: 0 | 1 | 2
  speedLoss: number
  check: 'none' | 'normal' | 'advantage' | 'disadvantage'
}

export type CarryRules = Record<string, CarryRule>

export function isCarryRule(value: unknown): value is CarryRule {
  if (!value || typeof value !== 'object') return false
  const rule = value as Partial<CarryRule>
  return typeof rule.allowed === 'boolean' && (rule.hands === 0 || rule.hands === 1 || rule.hands === 2)
    && typeof rule.speedLoss === 'number' && Number.isSafeInteger(rule.speedLoss) && rule.speedLoss >= 0
    && (rule.check === 'none' || rule.check === 'normal' || rule.check === 'advantage' || rule.check === 'disadvantage')
}

export function carryRuleFor(rules: unknown, id: string): CarryRule | null {
  if (!rules || typeof rules !== 'object' || !Object.hasOwn(rules, id)) return null
  const rule = (rules as Record<string, unknown>)[id]
  return isCarryRule(rule) ? rule : null
}

export type CarrySlot = 0 | 1

/** Preserve a one-handed grip even when the other hand later becomes free. */
export function carrySlots(rule: CarryRule | null, first?: CarrySlot): CarrySlot[] {
  if (!rule?.allowed || rule.hands === 0) return []
  return rule.hands === 2 ? [0, 1] : [first ?? 0]
}

export function assignCarrySlots(rule: CarryRule, taken: ReadonlySet<number>, preferred?: CarrySlot): CarrySlot[] | null {
  if (!rule.allowed) return null
  const first = preferred ?? 0
  const slots = carrySlots(rule, taken.has(first) ? (first === 0 ? 1 : 0) : first)
  return slots.some((slot) => taken.has(slot)) ? null : slots
}
