// A ruling belongs to one sheet and one carrier. The game system resolves its
// own Strength check and supplies the hand slots already in use.
const HAND_COUNTS = [0, 1, 2] as const
const CHECK_MODES = ['none', 'normal', 'advantage', 'disadvantage'] as const

export type CarryRule = {
  allowed: boolean
  hands: typeof HAND_COUNTS[number]
  speedLoss: number
  check: typeof CHECK_MODES[number]
}

export type CarryRules = Record<string, CarryRule>

const validLoss = (loss: unknown): boolean =>
  typeof loss === 'number' && Number.isSafeInteger(loss) && loss >= 0

export function isCarryRule(value: unknown): value is CarryRule {
  if (!value || typeof value !== 'object') return false
  const rule = value as Record<string, unknown>
  return typeof rule.allowed === 'boolean'
    && (HAND_COUNTS as readonly unknown[]).includes(rule.hands)
    && validLoss(rule.speedLoss)
    && (CHECK_MODES as readonly unknown[]).includes(rule.check)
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
