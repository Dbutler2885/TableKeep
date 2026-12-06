import { lubecSlamRow, lubecSlamRowId } from '../../../ruleSets/lubec/woundTables/slam'
import { armorAtPart, closeAttack } from './attackFlow'
import { combatantOf } from './attackParty'
import { readTableRow } from './attackTableRow'
import type { CombatLog } from './combatFeedback'
import type { CombatEntropy } from './commandEntropy'
import { combatPairs, partnerIn, pairOf } from './pairs'
import type { CombatAttack, CombatFight, CombatSlam, CombatState } from './types'

// A takedown's landing (R4.3): once Way A's Impact is 1 or more, the target's Blunt armor comes off it once, at the
// head from raw Impact 7 and at the torso below that, never below 1. That one adjusted number picks the Slam row,
// with no hit location; only S4 rolls a d10 for the side it lands on. Every row takes the target down. A Trip / Throw
// leaves the thrower standing and nobody holding anybody: a Clinch between the two ends there.

/** Raw Impact 7 and up lands on the head; below that, on the torso. */
export const slamZone = (impact: number): 'head' | 'torso' => (impact >= 7 ? 'head' : 'torso')

/** The armor deduction and the row it reaches, for a raw Impact against these armor zones. */
export function combatSlam(impact: number, armor: CombatState['combatants'][number]['armor']): Omit<CombatSlam, 'side'> {
  const zone = slamZone(impact)
  const worn = armorAtPart(armor, zone, 'blunt')
  const adjusted = Math.max(1, impact - worn)
  return { impact, zone, armor: worn, adjusted, row: lubecSlamRowId(lubecSlamRow(adjusted)) }
}

/** "Impact 8 − 2 head Blunt armor = 6: S6 Bruised ribs", "Impact 3, no torso armor: S3 Winded", and S4's landing hand. */
export function slamWords(slam: CombatSlam): string {
  const name = lubecSlamRow(slam.adjusted).name
  const side = slam.side === null ? '' : `, on the ${slam.side % 2 ? 'left' : 'right'} hand (d10 ${slam.side})`
  if (!slam.armor) return `Impact ${slam.impact}, no ${slam.zone} armor: ${slam.row} ${name}${side}`
  const floor = slam.impact - slam.armor < 1 ? ' (never below 1)' : ''
  return `Impact ${slam.impact} − ${slam.armor} ${slam.zone} Blunt armor = ${slam.adjusted}${floor}: ${slam.row} ${name}${side}`
}

/** A hold between exactly these two ends with the takedown; a hold either is in with someone else stays for now. */
function withoutTheirPair(state: CombatState, attackerKey: string, targetKey: string): CombatState {
  const pair = pairOf(state, attackerKey)
  if (!pair || partnerIn(pair, attackerKey) !== targetKey) return state
  return { ...state, pairs: combatPairs(state).filter((entry) => entry.id !== pair.id) }
}

type Settled = { fight: CombatFight; logs: CombatLog[] }

/** Trip / Throw at its Impact: below 1 the target keeps their feet; otherwise one Slam row lands on them, unheld. */
export function settleTripThrow(fight: CombatFight, attack: CombatAttack, impact: number, entropy: CombatEntropy): Settled {
  const { state } = fight
  const target = combatantOf(state, attack.aim!.targetKey)
  if (impact < 1) {
    const result = `${target.name} keeps their feet.`
    return { fight: { ...fight, state: closeAttack(state, { ...attack, maneuver: { ...attack.maneuver, impact, result } }, 'failed') }, logs: [{ event: result, actor: attack.attackerKey }] }
  }
  const measured = combatSlam(impact, target.armor)
  // S4 alone rolls where the fall lands: d10, odd left and even right. No row rolls a hit location.
  const side = measured.row === 'S4' ? entropy.die('slam-side', 10) : null
  const slam: CombatSlam = { ...measured, side }
  const part = side === null ? slam.zone : `hand-${side % 2 ? 'L' : 'R'}`
  const result = `${combatantOf(state, attack.attackerKey).name} stays standing; ${target.name} is taken down. ${slamWords(slam)}.`
  const landed: CombatAttack = {
    ...attack,
    maneuver: { ...attack.maneuver, impact, result, slam },
    landing: { table: 'slam', startRoll: 0, sideRoll: side, start: slam.zone, part, moved: 0 },
    impact: { quality: attack.net!, base: 0, strength: null, moved: 0, armor: slam.armor, total: slam.adjusted, table: 'slam' },
    outcome: 'pending-wound',
  }
  const read = readTableRow({ ...fight, state: withoutTheirPair(state, attack.attackerKey, target.key) }, landed, entropy)
  return { fight: read, logs: [{ event: `Taken down: ${slamWords(slam)}.`, actor: attack.attackerKey }] }
}
