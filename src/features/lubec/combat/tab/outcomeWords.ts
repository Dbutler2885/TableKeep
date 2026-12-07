import { locName } from '../../../ruleSets/lubec/gear/gearRules'
import { armorAbsorbed } from '../engine/attackFlow'
import type { CombatAttack, CombatManeuver, CombatState } from '../engine/types'
import { isThrow, missWords } from './attackWords'
import { tableName } from './resultSequence'

type Words = { attacker: string; target: string; item: string; thrown: boolean; out: boolean; targetOut: boolean; attack: CombatAttack }
/** `aside` is what the Results card says under its headline when the wound panel already gives the wound's words. */
export type Banner = { tone: string; title: string; text: string; aside?: string }

const lands = (words: Words) => (words.thrown ? ` The ${words.item} lands on the Floor.` : '')

/** The mock-up's endBanner for each way an attack closes: the outcome banner's and the Results card's words. */
const BANNERS: Readonly<Record<string, (words: Words) => Banner>> = {
  miss: (w) => (w.attack.maneuver?.wipeout
    ? { tone: 'out', title: `${w.attacker} wipes out`, text: w.attack.maneuver.result! }
    : { tone: '', title: 'A miss', text: missWords(w.attacker, w.attack.frozen!) }),
  dodged: (w) => ({ tone: 'safe', title: 'Dodged', text: `${w.target} stops it.${lands(w)} ${w.attacker} is not Out.` }),
  dropped: (w) => ({ tone: 'safe', title: 'Dodged', text: `${w.target} could not hold it, but the throw is still a dodge. The ${w.item} lands on the Floor and ${w.attacker} is not Out.` }),
  caught: (w) => (w.out
    ? { tone: 'out', title: `Caught: ${w.attacker} is Out`, text: `The ${w.item} goes to ${w.target}'s hand. Catching it puts the thrower out, so ${w.attacker} is Out.` }
    : { tone: 'safe', title: 'Caught', text: `The ${w.item} goes to ${w.target}'s hand.` }),
  'no-wound': (w) => ({ tone: '', title: 'No effect', text: `${noWoundWords(w.attack)}${lands(w)}` }),
  wounded: (w) => ({ tone: w.targetOut || w.out ? 'out' : 'hit', title: woundedTitle(w), text: `${w.attack.row!.name}: ${w.attack.rowOutcome}${lands(w)}`, aside: lands(w).trim() }),
  'row-caught': (w) => ({ tone: 'out', title: `Caught it: ${w.attacker} is Out`, text: `${w.attack.row!.name}: ${w.target} holds on and stays in, and ${w.attacker} is Out instead.` }),
  interrupted: (w) => (w.attack.frozen?.choice.maneuver
    ? { tone: 'out', title: `Interrupted: ${w.out ? w.attacker : w.target} is Out`, text: 'Out before the result: nothing moves, and the rolls stand as they were.' }
    : { tone: 'out', title: `Stopped: ${w.attacker} is Out`, text: lands(w).trim() }),
  stopped: (w) => ({ tone: 'safe', title: 'Stopped', text: w.attack.maneuver?.result ?? `${w.target}'s Defense stops it before Strength.` }),
  succeeded: (w) => ({ tone: 'hit', title: succeededTitle(w), text: w.attack.maneuver!.result! }),
  failed: (w) => ({ tone: 'safe', title: failedTitle(w), text: w.attack.maneuver!.result! }),
  released: (w) => ({ tone: 'safe', title: `${w.attacker} lets go`, text: w.attack.maneuver!.result! }),
  manual: (w) => ({ tone: '', title: 'The GM records this wound', text: `${tableName(w.attack.impact!.table)} table, ${locName(w.attack.landing!.part!).toLowerCase()}, Impact ${w.attack.impact!.total}.${lands(w)}` }),
}

/** A Break Free's headline: a Reversal, an escape from the ground, a Clinch broken, or a hold only loosened. */
function breakFreeTitle(w: Words): string {
  const maneuver = w.attack.maneuver!
  if (levelLeft(maneuver) > 0) return maneuver.grip?.mode === 'reverse' ? `${w.attacker} reversed` : 'Hold loosened'
  return maneuver.hold?.kind === 'ground' ? `${w.attacker} escaped` : `${w.attacker} broke free`
}

/** The Hold Level a Break Free left, 0 when the hold is over. */
const levelLeft = (maneuver: CombatManeuver): number => maneuver.hold?.level ?? 0

/** A maneuver's headline when it worked, by what it was; anything else is a Disarm. */
const SUCCEEDED: Readonly<Record<string, (w: Words) => string>> = {
  clinch: (w) => `Clinched: ${w.target}`,
  pinMount: (w) => `Pinned: ${w.target}`,
  tighten: () => 'Hold tightened',
  breakFree: breakFreeTitle,
}

const succeededTitle = (w: Words): string => (SUCCEEDED[maneuverOf(w)] ?? disarmedTitle)(w)
const disarmedTitle = (w: Words): string => `Disarmed: ${w.target}`

/** A takedown that came to nothing: the target is still standing. */
const keepsFeet = (w: Words): string => `${w.target} keeps their feet`

/**
 * A maneuver's headline when Impact came to nothing, by what it was; anything else is a Disarm. Break Free reaches
 * Strength only with Quality left, so it always takes something off.
 */
const FAILED: Readonly<Record<string, (w: Words) => string>> = {
  clinch: (w) => `${w.target} slips free`,
  pinMount: (w) => `${w.target} squirms out`,
  tighten: () => 'No tighter',
  tripThrow: keepsFeet,
  tackle: (w) => (w.attack.maneuver?.wipeout ? `${w.attacker} wipes out` : keepsFeet(w)),
}

const failedTitle = (w: Words): string => (FAILED[maneuverOf(w)] ?? keptHold)(w)
const keptHold = (w: Words): string => `${w.target} keeps hold`
const maneuverOf = (w: Words): string => w.attack.frozen!.choice.maneuver ?? ''

/** Impact armor brought to 0 says how much the armor took; a table row with no wound keeps the plain words. */
function noWoundWords(attack: CombatAttack): string {
  const impact = attack.impact
  const absorbed = impact && impact.total <= 0 ? armorAbsorbed(impact) : 0
  return absorbed > 0 ? `Armor absorbed ${absorbed} damage.` : 'The hit did nothing.'
}

/** "Roy Carver is Out", both names when a Headshot puts the thrower out too, or the wound when the target stays in. */
function woundedTitle(w: Words): string {
  if (w.targetOut) return w.out ? `${w.target} and ${w.attacker} are Out` : `${w.target} is Out`
  if (w.attack.maneuver?.slam) return slamTitle(w)
  return `${w.target}: ${w.attack.row!.severity} wound`
}

/** "Tackled: Wayne", "Taken down: Wayne": a Slam's headline when the target stays in. */
const slamTitle = (w: Words): string => `${maneuverOf(w) === 'tackle' ? 'Tackled' : 'Taken down'}: ${w.target}`

function wordsOf(state: CombatState, attack: CombatAttack): Words {
  const attacker = state.combatants.find((entry) => entry.key === attack.attackerKey)!
  const target = state.combatants.find((entry) => entry.key === attack.aim!.targetKey)!
  return {
    attacker: attacker.name, target: target.name, item: attack.frozen!.weaponName.toLowerCase(),
    thrown: isThrow(attack.frozen!), out: attacker.outReason !== null, targetOut: target.outReason !== null, attack,
  }
}

/** How a closed attack ended; a wound still waiting on its table has no words yet. */
export const outcomeBanner = (state: CombatState, attack: CombatAttack): Banner | null =>
  BANNERS[attack.outcome ?? '']?.(wordsOf(state, attack)) ?? null
