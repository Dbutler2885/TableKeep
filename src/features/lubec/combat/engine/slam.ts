import { lubecSlamRow, lubecSlamRowId } from '../../../ruleSets/lubec/woundTables/slam'
import { armorAtPart } from './attackFlow'
import { readTableRow } from './attackTableRow'
import type { CombatEntropy } from './commandEntropy'
import type { CombatAttack, CombatFight, CombatSlam, CombatState } from './types'

// A takedown's landing (R4.3): once Way A's Impact is 1 or more, the target's Blunt armor comes off it once, at the
// head from raw Impact 7 and at the torso below that, never below 1. That one adjusted number picks the Slam row,
// with no hit location; only S4 rolls a d10 for the side it lands on. Every row takes the target down. A Tackle
// starts its Ground hold at the same adjusted number; a Trip / Throw leaves nobody holding anybody.

/** Raw Impact 7 and up lands on the head; below that, on the torso. */
export const slamZone = (impact: number): 'head' | 'torso' => (impact >= 7 ? 'head' : 'torso')

/** The armor deduction and the row it reaches, for a raw Impact against these armor zones. */
export function combatSlam(impact: number, armor: CombatState['combatants'][number]['armor']): Omit<CombatSlam, 'side'> {
  const zone = slamZone(impact)
  const worn = armorAtPart(armor, zone, 'blunt')
  const adjusted = Math.max(1, impact - worn)
  return { impact, zone, armor: worn, adjusted, row: lubecSlamRowId(lubecSlamRow(adjusted)) }
}

/** The Slam a landed takedown reads, with S4's d10 for the landing hand: odd left, even right. No row rolls a hit location. */
export function measuredSlam(impact: number, armor: CombatState['combatants'][number]['armor'], entropy: CombatEntropy): CombatSlam {
  const measured = combatSlam(impact, armor)
  return { ...measured, side: measured.row === 'S4' ? entropy.die('slam-side', 10) : null }
}

/** "Impact 8 − 2 head Blunt armor = 6: S6 Bruised ribs", "Impact 3, no torso armor: S3 Winded", and S4's landing hand. */
export function slamWords(slam: CombatSlam): string {
  const name = lubecSlamRow(slam.adjusted).name
  const side = slam.side === null ? '' : `, on the ${slam.side % 2 ? 'left' : 'right'} hand (d10 ${slam.side})`
  if (!slam.armor) return `Impact ${slam.impact}, no ${slam.zone} armor: ${slam.row} ${name}${side}`
  const floor = slam.impact - slam.armor < 1 ? ' (never below 1)' : ''
  return `Impact ${slam.impact} − ${slam.armor} ${slam.zone} Blunt armor = ${slam.adjusted}${floor}: ${slam.row} ${name}${side}`
}

/**
 * The Slam row lands on the target through the ordinary wound procedure, as a hit at its adjusted number on the zone
 * it read (S4 on the landing hand), with `result` as the maneuver's words.
 */
export function landSlam(fight: CombatFight, attack: CombatAttack, slam: CombatSlam, result: string, entropy: CombatEntropy): CombatFight {
  const part = slam.side === null ? slam.zone : `hand-${slam.side % 2 ? 'L' : 'R'}`
  const landed: CombatAttack = {
    ...attack,
    maneuver: { ...attack.maneuver, impact: slam.impact, result, slam },
    landing: { table: 'slam', startRoll: 0, sideRoll: slam.side, start: slam.zone, part, moved: 0 },
    impact: { quality: attack.net!, base: 0, strength: null, moved: 0, armor: slam.armor, total: slam.adjusted, table: 'slam' },
    outcome: 'pending-wound',
  }
  return readTableRow(fight, landed, entropy)
}
