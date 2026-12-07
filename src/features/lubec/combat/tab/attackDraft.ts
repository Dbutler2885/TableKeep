import { sheetPayload } from '../../../character/characterStore/sheetIntentionEdits'
import type { LubecCharacterSheet } from '../../../ruleSets/lubec/characterRecord'
import { lubecHeld, lubecHeldUnusable } from '../../../ruleSets/lubec/gear/held'
import { lubecHandLimits } from '../../../ruleSets/lubec/handLimits'
import { LUBEC_FISTICUFFS_ID, LUBEC_MANEUVER_ID } from '../../fight/lubecFightRequest'
import { lubecFightAttacks, lubecFightFists } from '../../fight/lubecFightWeapons'
import { combatFightingTraining, clampHandle, type CombatAttackSkill } from '../engine/attackMath'
import type { CombatAim, CombatAttack, CombatAttackRange, CombatAttackRoll, CombatState } from '../engine/types'

/** What the attacker has picked so far; the window sends it as the aim once it is complete. */
export type AttackDraft = { targetKey: string | null; weaponItemId: string | null; attackId: string | null; defense: CombatAim['defense']; /** What a Disarm knocks loose. */ targetItemId?: string | null }

/** The first held weapon, else Fisticuffs while it is offered, else nothing. */
export function defaultWeapon(sheet: LubecCharacterSheet): string | null {
  const hands = lubecHandLimits(sheet.effects)
  const weapon = lubecHeld(sheet.gear).find((held) => held.weapon && !lubecHeldUnusable(held, hands))
  if (weapon) return weapon.itemId
  const fists = lubecFightFists(sheet.gear, { strength: null, handle: null }, combatFightingTraining(sheet), hands)
  return fists.offered ? LUBEC_FISTICUFFS_ID : null
}

/** The only use a weapon has is chosen for you; with more than one, nothing is. */
export function defaultAttack(sheet: LubecCharacterSheet, weaponItemId: string | null): string | null {
  const attacks = lubecFightAttacks(sheet.gear, weaponItemId, combatFightingTraining(sheet), lubecHandLimits(sheet.effects))
  return attacks.length === 1 ? attacks[0].id : null
}

/** The persisted aim, or the window's first guess: the first opponent, the first weapon and its only use. */
export function initialDraft(attack: CombatAttack, sheet: LubecCharacterSheet | null, opponents: readonly string[]): AttackDraft {
  if (attack.aim) return attack.aim
  const weaponItemId = sheet ? defaultWeapon(sheet) : null
  return { targetKey: opponents[0] ?? null, weaponItemId, attackId: sheet ? defaultAttack(sheet, weaponItemId) : null, defense: null }
}

/** A Disarm names what it knocks loose; no other use names an item. */
const namesItem = (draft: Pick<AttackDraft, 'weaponItemId' | 'attackId'>): boolean => draft.weaponItemId === LUBEC_MANEUVER_ID && draft.attackId === 'disarm'

/** The aim the window sends: a Disarm names what it takes, and nothing else names an item. */
export function completeAim(draft: AttackDraft): CombatAim | null {
  const { targetKey, weaponItemId, attackId, defense, targetItemId } = draft
  if (!targetKey || !weaponItemId || !attackId) return null
  if (!namesItem(draft)) return { targetKey, weaponItemId, attackId, defense }
  return targetItemId ? { targetKey, weaponItemId, attackId, defense, targetItemId } : null
}

/** A Disarm keeps its named item while the target still holds it, else takes the first thing they hold; anything else names none. */
export function withHeldItem(draft: AttackDraft, state: CombatState): AttackDraft {
  if (!namesItem(draft)) return withoutItem(draft)
  const held = heldBy(state, draft.targetKey)
  const kept = held.some((entry) => entry.itemId === draft.targetItemId)
  return kept ? draft : { ...draft, targetItemId: held[0]?.itemId ?? null }
}

/** Anything but a Disarm names no item. */
const withoutItem = (draft: AttackDraft): AttackDraft => (draft.targetItemId == null ? draft : { ...draft, targetItemId: null })

const heldBy = (state: CombatState, key: string | null) => state.combatants.find((entry) => entry.key === key)?.held ?? []

/** Key order is not part of an aim: Firestore hands maps back sorted. */
export const sameAim = (a: CombatAim | null | undefined, b: CombatAim | null): boolean =>
  sheetPayload(a ?? null) === sheetPayload(b)

/** A new weapon takes its only use. */
export function withWeapon(draft: AttackDraft, sheet: LubecCharacterSheet, weaponItemId: string): AttackDraft {
  return { ...draft, weaponItemId, attackId: defaultAttack(sheet, weaponItemId) }
}

/** A Defense line moved to `amount` (in tens); 0 removes the line, and it never takes the whole pool. */
export function withDefense(draft: AttackDraft, amount: number, total: number, against: string | null): AttackDraft {
  const top = Math.floor((total - 1) / 10) * 10
  const tens = Math.max(0, Math.min(top, Math.round(amount / 10) * 10))
  // With nobody a line may name, there is no line to move.
  const named = draft.defense?.against ?? against
  return { ...draft, defense: tens > 0 && named ? { against: named, amount: tens } : null }
}

export type AttackSegments = { defense: number; attackFrom: number; attackWidth: number; edge: number; attackNumber: number }

/** The bar: Defense from 0, the attack after it, the range and a target's Evasive Movement moving only the attack's end, and the unused rest. */
export function attackSegments(total: number, defense: number, range: CombatAttackRange | null | undefined, evasion = 0): AttackSegments {
  const attackNumber = total - defense + (range?.modifier ?? 0) - evasion
  const edge = clampHandle(Math.max(defense, defense + attackNumber))
  return { defense, attackFrom: defense, attackWidth: edge - defense, edge, attackNumber }
}

/** Where a button or label sits over a segment: its middle, kept inside the bar. */
export const segmentMiddle = (from: number, width: number): number => Math.max(8, Math.min(92, from + width / 2))

export type AttackSum = { handle: number; skill: CombatAttackSkill | null; total: number }

/** "Handle 46 + Throwing Arm 10 − Range 20 =": the bar's whole pool, as the mock-up sums it. */
const skillTerm = (skill: CombatAttackSkill | null): string[] => (skill ? [`+ ${skill.name} ${skill.bonus}`] : [])

function rangeTerm(range: CombatAttackRange | null): string[] {
  const modifier = range?.modifier ?? 0
  if (!modifier) return []
  return [`${modifier < 0 ? '−' : '+'} Range ${Math.abs(modifier)}`]
}

const evasionTerm = (evasion: number): string[] => (evasion ? [`− Evasive ${evasion}`] : [])

export function attackSum({ handle, skill }: AttackSum, range: CombatAttackRange | null, evasion = 0): string {
  return `${[`Handle ${handle}`, ...skillTerm(skill), ...rangeTerm(range), ...evasionTerm(evasion)].join(' ')} =`
}

/** Where on the bar, 0 to 100, a pointer at `clientX` sits. */
export const barPercent = (bar: Pick<DOMRect, 'left' | 'width'>, clientX: number): number =>
  ((clientX - bar.left) / bar.width) * 100

/** A label sits over its segment's middle, pinned to the bar's end when the middle is within 5 of it. */
export function labelPlace(from: number, width: number): { left: number; edge: string } {
  const middle = from + width / 2
  if (middle < 5) return { left: 0, edge: 'at-start' }
  if (middle > 95) return { left: 100, edge: 'at-end' }
  return { left: middle, edge: '' }
}

/** The attack segment's colour once rolled: a success or a failure, flashing on a double. */
export function outcomeClass(roll: CombatAttackRoll | null | undefined): string {
  if (!roll) return ''
  return `${roll.critical ? 'double ' : ''}${roll.hit ? 'success' : 'failure'}`
}

/** A d100 roll as the table writes it: two digits. */
export const rollText = (value: number): string => String(value).padStart(2, '0')
