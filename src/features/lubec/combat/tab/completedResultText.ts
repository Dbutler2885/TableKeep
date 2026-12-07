import { locName } from '../../../ruleSets/lubec/gear/gearRules'
import { armorAbsorbed } from '../engine/attackFlow'
import { slamWords } from '../engine/slam'
import type { CombatAttack, CombatImpact, CombatManeuver } from '../engine/types'
import { rollText } from './attackDraft'
import { attackVerdict } from './attackWords'
import { contestTitle, isHidden, strengthTitle, tableName, type ResultStep } from './resultSequence'

const movedWords = (moved: number): string => (moved ? `, moved ${moved}` : '')

const absorbedWords = (impact: CombatImpact): string => (armorAbsorbed(impact) > 0 ? ` Armor absorbed ${armorAbsorbed(impact)} damage.` : '')

const attackText = (attack: CombatAttack): string => {
  const text = isHidden(attack.roll) ? `Rolled by the GM · ${attackVerdict(attack.roll!)}` : `${rollText(attack.roll!.roll)} / ${attack.roll!.attackNumber} · ${attackVerdict(attack.roll!)}`
  return attack.shield ? `${text} Human Shield: a hit at Quality 0.` : text
}

function defenseText(attack: CombatAttack): string {
  const defense = attack.defense
  if (!defense) return 'No Defense.'
  const rolled = isHidden(defense) ? 'Rolled by the GM' : `${rollText(defense.roll)} / ${defense.value}`
  return `${rolled} · ${defense.success ? 'Holds' : 'Fails'} · ${defense.removes} off Quality`
}

/** The contest's Impact and what it did, or what the attacker's Strength added so far. */
const contestText = (attack: CombatAttack): string => {
  const maneuver = attack.maneuver
  if (maneuver?.impact == null) return contestTitle('attacker', maneuver?.attacker)
  return impactText(maneuver.impact, maneuver)
}

/** Once a grip or a Slam followed, its own card says what the Impact made. */
function impactText(impact: number, maneuver: CombatManeuver): string {
  const followed = Boolean(maneuver.grip || maneuver.slam)
  return maneuver.result && !followed ? `Impact ${impact}: ${maneuver.result}` : `Impact ${impact}.`
}

/** Compact summaries use only the published outcome; the original detail stays expandable. */
const TEXT: Readonly<Record<ResultStep, (attack: CombatAttack) => string>> = {
  attack: attackText,
  defense: defenseText,
  catch: (attack) => attack.catch ? `${rollText(attack.catch.roll)} / ${attack.catch.chance} · ${attack.catch.success ? 'Caught' : 'Dropped'}` : 'Not rolled.',
  location: (attack) => attack.landing?.part ? `Hits the ${locName(attack.landing.part).toLowerCase()}${movedWords(attack.landing.moved)}.` : 'Not confirmed.',
  wound: (attack) => attack.impact ? `Impact ${attack.impact.total} on ${tableName(attack.impact.table)}${attack.row ? `: ${attack.row.name}` : ''}.${absorbedWords(attack.impact)}` : strengthTitle(attack.strength),
  check: (attack) => attack.check ? `${rollText(attack.check.result)} / ${attack.check.target} · ${attack.check.success ? 'Success' : 'Failure'}` : 'Not rolled.',
  contest: contestText,
  grip: (attack) => attack.maneuver?.result ?? 'Choosing the hold.',
  slam: (attack) => `${slamWords(attack.maneuver!.slam!)}.`,
}

export const completedResultText = (attack: CombatAttack, card: ResultStep): string => TEXT[card](attack)
