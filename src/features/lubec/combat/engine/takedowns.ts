import { closeAttack } from './attackFlow'
import { combatantOf } from './attackParty'
import type { CombatLog } from './combatFeedback'
import type { CombatEntropy } from './commandEntropy'
import { downByFight } from './grounded'
import { tackleGripStep } from './holds'
import { combatPairs, pairOf, withoutPairBetween } from './pairs'
import { landSlam, measuredSlam, slamWords } from './slam'
import type { CombatAttack, CombatFight, CombatState } from './types'

// The takedowns (R4.3). Trip / Throw lands one Slam row and leaves the thrower standing and nobody holding anybody.
// A Tackle follows the target down: the tackler's grip at the Slam's adjusted number comes first, then the same Slam
// row lands. A failed Tackle at Impact -2 or less, or on a missed double, wipes the tackler out: down, unheld.

/** A tackler wiped out: down by the fight, out of any hold they were in, which cannot stay standing under them (R4.3). */
export function wipedOut(state: CombatState, key: string): { state: CombatState; logs: CombatLog[] } {
  const pair = pairOf(state, key)
  const name = combatantOf(state, key).name
  const unpaired = pair ? { ...state, pairs: combatPairs(state).filter((entry) => entry.id !== pair.id) } : state
  const ended: CombatLog[] = pair ? [{ event: `${combatantOf(state, pair.holderKey).name}'s hold on ${combatantOf(state, pair.heldKey).name} ends: ${name} is down.`, actor: null }] : []
  return { state: downByFight(unpaired, key), logs: ended }
}

/** "Roy wipes out: down, unheld." */
export const wipeoutWords = (name: string): string => `${name} wipes out: down, unheld.`

/** A missed double on a Tackle's kept Handle die: the miss, and a wipeout (R4.3). */
export const isWipeoutMiss = (attack: CombatAttack, roll: { hit: boolean; roll: number }): boolean =>
  attack.frozen?.choice.maneuver === 'tackle' && !roll.hit && roll.roll % 11 === 0

type Settled = { fight: CombatFight; logs: CombatLog[] }

/** Trip / Throw at its Impact: below 1 the target keeps their feet; otherwise one Slam row lands on them, unheld. */
export function settleTripThrow(fight: CombatFight, attack: CombatAttack, impact: number, entropy: CombatEntropy): Settled {
  const { state } = fight
  const target = combatantOf(state, attack.aim!.targetKey)
  if (impact < 1) {
    const result = `${target.name} keeps their feet.`
    return { fight: { ...fight, state: closeAttack(state, { ...attack, maneuver: { ...attack.maneuver, impact, result } }, 'failed') }, logs: [{ event: result, actor: attack.attackerKey }] }
  }
  const slam = measuredSlam(impact, target.armor, entropy)
  const result = `${combatantOf(state, attack.attackerKey).name} stays standing; ${target.name} is taken down. ${slamWords(slam)}.`
  const read = landSlam({ ...fight, state: withoutPairBetween(state, attack.attackerKey, target.key) }, attack, slam, result, entropy)
  return { fight: read, logs: [{ event: `Taken down: ${slamWords(slam)}.`, actor: attack.attackerKey }] }
}

/**
 * Tackle at its Impact: below 1 the target keeps their feet, and at -2 or less the tackler wipes out. Otherwise the
 * Slam is measured now and the tackler's grip at its adjusted number comes next; the row lands once the grip is taken.
 */
export function settleTackle(fight: CombatFight, attack: CombatAttack, impact: number, entropy: CombatEntropy): Settled {
  const { state } = fight
  const target = combatantOf(state, attack.aim!.targetKey)
  if (impact < 1) {
    const wipe = impact <= -2
    const attacker = combatantOf(state, attack.attackerKey).name
    const result = `${target.name} keeps their feet.${wipe ? ` ${wipeoutWords(attacker)}` : ''}`
    const down = wipe ? wipedOut(state, attack.attackerKey) : { state, logs: [] }
    const closed = closeAttack(down.state, { ...attack, maneuver: { ...attack.maneuver, impact, result, ...(wipe ? { wipeout: true as const } : {}) } }, 'failed')
    return { fight: { ...fight, state: closed }, logs: [{ event: result, actor: attack.attackerKey }, ...down.logs] }
  }
  const slam = measuredSlam(impact, target.armor, entropy)
  return { fight: { ...fight, state: tackleGripStep(state, attack, impact, slam) }, logs: [] }
}
