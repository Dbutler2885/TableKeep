import type { Role } from '../../../../types/app'
import type { LubecRangeBand, LubecWeaponRange } from '../../../ruleSets/lubec/gear/gearRecord'
import { combatBandName, combatSigned } from '../engine/attackAim'
import { evasionFor } from '../engine/evasion'
import type { CombatAim, CombatAttack, CombatAttackRoll, Combatant, CombatEvasion, CombatFrozenAim, CombatState } from '../engine/types'
import { rollText } from './attackDraft'

/** A combatant's name as the fight publishes it. */
export const combatantName = (state: CombatState, key: string | undefined) => state.combatants.find((entry) => entry.key === key)?.name ?? ''

/** "−20 to hit: Speed 23 under 52." What a target's Evasive Movement took off a ranged attack, and the roll that earned it. */
export const evasionWords = (evasion: CombatEvasion): string => `−${evasion.penalty} to hit: Speed ${String(evasion.roll).padStart(2, '0')} under ${evasion.speed}.`

/** "Dodgeball · Throw", or just "Punch" when an unarmed attack and its weapon share the name. */
export const pairWords = (first: string, second: string): string => (first === second ? first : `${first} · ${second}`)

/** "Throw with Dodgeball at Roy Carver. ATK 36; Defense 20 against Roy Carver." from what the table holds. */
const defenseWords = (state: CombatState, defense: CombatAim['defense']): string =>
  (defense ? `; Defense ${defense.amount} against ${combatantName(state, defense.against)}` : '')

/** The number the Roll will be made against: the frozen attack, the GM's range, and the target's Evasive Movement. */
const rollNumber = (state: CombatState, aim: CombatAim, frozen: CombatFrozenAim, range: CombatAttack['range']): number =>
  frozen.attack + (range?.modifier ?? 0) - (evasionFor(state, aim.targetKey, frozen.choice)?.penalty ?? 0)

/** What a Disarm names, as the target holds it: "3 × Dart", "Knife". */
export function heldItemName(state: CombatState, targetKey: string, itemId: string | undefined): string {
  // Once knocked loose it is on the Floor under the same id; past that the declaration still reads as a sentence.
  const item = heldStack(state, targetKey, itemId) ?? floorItem(state, itemId)
  return item ? stackWords(item) : 'held item'
}

const heldStack = (state: CombatState, targetKey: string, itemId: string | undefined) =>
  state.combatants.find((entry) => entry.key === targetKey)?.held?.find((entry) => entry.itemId === itemId)

const floorItem = (state: CombatState, itemId: string | undefined) => state.floor.map((record) => record.item).find((entry) => entry.id === itemId)

/** "3 × Dart", or the one thing by its name. */
export const stackWords = (item: { qty: number; name: string }): string => (item.qty > 1 ? `${item.qty} × ${item.name}` : item.name)
const heldName = (state: CombatState, aim: CombatAim): string => heldItemName(state, aim.targetKey, aim.targetItemId)

/** How a hold maneuver reads before its target's name: "Clinch Roy", "Break Free of Roy". */
const HOLD_VERBS: Readonly<Record<string, string>> = { clinch: 'Clinch', tackle: 'Tackle', tripThrow: 'Trip / Throw', pinMount: 'Pin / Mount', tighten: 'Tighten on', release: 'Release', breakFree: 'Break Free of' }

/** The verb a maneuver puts before its target's name; a Disarm names the item after it instead. */
export const maneuverVerb = (maneuver: string, name: string): string => HOLD_VERBS[maneuver] ?? name

/** "Disarm Wayne's Knife", "Clinch Roy" or "Break Free of Roy". */
export function maneuverWords(state: CombatState, frozen: CombatFrozenAim, aim: CombatAim): string {
  const maneuver = frozen.choice.maneuver!
  const target = combatantName(state, aim.targetKey)
  return maneuver === 'disarm' ? `${frozen.choice.name} ${target}'s ${heldName(state, aim)}` : `${maneuverVerb(maneuver, frozen.choice.name)} ${target}`
}

/** Whether this use is a Release, which lets go on the holder's turn and rolls nothing (R4.6). */
export const isRelease = (choice: { maneuver?: string } | null | undefined): boolean => choice?.maneuver === 'release'

/** "ATK 36"; nothing for an NPC's maneuver, whose number the GM keeps (R6.2), or for a Release, which has none. */
export const atkWords = (frozen: CombatFrozenAim): string | null => (frozen.attack === undefined || isRelease(frozen.choice) ? null : `ATK ${frozen.attack}`)

export function attackLine(state: CombatState, attack: CombatAttack): string {
  const { aim, frozen } = attack
  if (!aim || !frozen) return 'Choosing a target and a weapon.'
  const what = frozen.choice.maneuver ? maneuverWords(state, frozen, aim) : `${frozen.choice.name} with ${frozen.weaponName} at ${combatantName(state, aim.targetKey)}`
  // An NPC's maneuver number is the GM's (R6.2): the table's copy has none to show.
  if (frozen.attack === undefined) return `${what}${defenseWords(state, aim.defense).replace(/^; /, '. ')}.`
  const number = rollNumber(state, aim, frozen, attack.range)
  return `${what}. ATK ${number}${defenseWords(state, aim.defense)}.`
}

/** The fight waits on the GM while a ranged aim has no range yet; otherwise on the attacker. */
export const waitsOnGm = (attack: CombatAttack) => attack.frozen?.choice.ranged === true && !attack.range


export type CombatViewer = { role: Role | null; userId: string; actingFor: string | null }

/** Who works this attacker's controls: the owner, the GM for an NPC, or the GM explicitly acting for an absent player. */
export function controlsAttacker(attacker: Combatant, viewer: CombatViewer): boolean {
  if (attacker.kind === 'npc') return viewer.role === 'gm'
  return attacker.ownerUserId === viewer.userId || (viewer.role === 'gm' && viewer.actingFor === attacker.key)
}

export const bandOf = (ranges: readonly LubecWeaponRange[], band: LubecRangeBand): LubecWeaponRange | undefined =>
  ranges.find((entry) => entry.band === band)

/** "Medium −10" from the weapon's own number; a band it does not number is the band's name alone. */
export function bandLabel(ranges: readonly LubecWeaponRange[], band: LubecRangeBand): string {
  const modifier = bandOf(ranges, band)?.modifier
  return modifier === undefined ? combatBandName(band) : `${combatBandName(band)} ${combatSigned(modifier)}`
}

/** The band shown pressed to the GM: the declared one, or else the last band used for this attacker, still to confirm. */
export const pressedBand = (attack: CombatAttack, remembered: LubecRangeBand | undefined): LubecRangeBand | undefined =>
  attack.range?.band ?? remembered

/** A thrown object, as against a blow up close or a shot. */
export const isThrow = (frozen: CombatFrozenAim): boolean => frozen.choice.ranged === true && frozen.choice.firearm !== true

export function attackVerdict(roll: CombatAttackRoll): string {
  if (!roll.hit) return roll.roll === undefined ? 'A miss.' : `A miss: ${rollText(roll.roll)} is not under ${roll.attackNumber}.`
  return `A hit${roll.critical ? ', a critical' : ''}. Attack Quality ${roll.quality}.`
}

export function missWords(attacker: string, frozen: CombatFrozenAim): string {
  if (!isThrow(frozen)) return `${attacker}'s attack misses.`
  return `${attacker}'s throw goes wide. The ${frozen.weaponName.toLowerCase()} left the hand at the Roll and lands on the Floor.`
}


/** What a Disarm names: the held stack as the target holds it, or as it went to the Floor. */
export function disarmItemName(state: CombatState, attack: CombatAttack): string {
  const moved = attack.maneuver?.moved
  return moved ? stackWords(moved) : heldItemName(state, attack.aim!.targetKey, attack.aim!.targetItemId)
}
