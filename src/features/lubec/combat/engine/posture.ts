import type { LubecCharacterSheet } from '../../../ruleSets/lubec/characterRecord'
import type { LubecAttackChoice } from '../../../ruleSets/lubec/gear/weaponAttacks'
import { downCards } from './down'
import { isDown } from './grounded'
import type { CombatInputRound } from './inputModifiers'
import { combatantOf, combatSheetOf } from './attackParty'
import { combatFightingTraining } from './attackMath'
import type { Combatant, CombatRecords, CombatState } from './types'

/** How a fighter is placed: on their feet, or on the ground (knocked down, until they Stand). */
export type CombatPosture = 'standing' | 'prone'

export const combatPosture = (sheet: LubecCharacterSheet, context: CombatInputRound | null, fighter?: Pick<Combatant, 'grounded'> | null): CombatPosture =>
  (fighter?.grounded || downCards(sheet, context).length ? 'prone' : 'standing')

/** The kind of attack posture asks about: only whether it reaches from a distance. */
export type CombatPostureAttack = Pick<LubecAttackChoice, 'ranged'>

type Placed = { name: string; posture: CombatPosture }

/**
 * Why this attack cannot be made from where the two fighters are, or null when it can.
 * Someone on the ground reaches a standing target only with a ranged attack (a firearm or a throw);
 * standing fighters attack anyone, and two fighters on the ground may fight each other with no position bonus.
 */
export function postureRefusal(attacker: Placed, target: Placed, attack: CombatPostureAttack): string | null {
  if (attacker.posture !== 'prone' || target.posture !== 'standing' || attack.ranged) return null
  return `${attacker.name} is on the ground: only a ranged attack reaches ${target.name}, who is standing.`
}

/** Whether any of these attacks reaches this target from these postures. */
export const postureAllowsAny = (attacker: CombatPosture, target: CombatPosture, attacks: readonly CombatPostureAttack[]): boolean =>
  attacks.some((attack) => postureRefusal({ name: '', posture: attacker }, { name: '', posture: target }, attack) === null)

/**
 * A fighter's posture as this caller can read it: from the sheet when the transaction read it,
 * otherwise from what the fight publishes, which a player reads for an NPC whose sheet stays private.
 */
export function combatantPosture(records: CombatRecords, combatant: Combatant, context: CombatInputRound | null): CombatPosture {
  const sheet = combatSheetOf(records, combatant)
  if (sheet) return combatPosture(sheet.sheet, context, combatant)
  return isDown(combatant) ? 'prone' : 'standing'
}

/** Refuse an attack the two fighters' postures do not allow, read as they are now. */
export function requirePostureAllows(records: CombatRecords, state: CombatState, attacker: Combatant, targetKey: string, attack: CombatPostureAttack, context: CombatInputRound) {
  const target = combatantOf(state, targetKey)
  const refusal = postureRefusal(
    { name: attacker.name, posture: combatantPosture(records, attacker, context) },
    { name: target.name, posture: combatantPosture(records, target, context) },
    attack,
  )
  if (refusal) throw new Error(refusal)
}

/** Kick takes a fighting skill (Scrapping or Boxing), or a target on the ground; a free hand alone never does. */
export function combatMayKick(records: CombatRecords, state: CombatState, attackerSheet: LubecCharacterSheet, targetKey: string | null, context: CombatInputRound): boolean {
  if (combatFightingTraining(attackerSheet)) return true
  const target = targetKey ? state.combatants.find((entry) => entry.key === targetKey) : undefined
  return Boolean(target) && combatantPosture(records, target!, context) === 'prone'
}
