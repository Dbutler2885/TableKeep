import type { LubecCharacterSheet } from '../../../ruleSets/lubec/characterRecord'
import type { LubecGear, LubecItem } from '../../../ruleSets/lubec/gear/gearRecord'
import { lubecHeld } from '../../../ruleSets/lubec/gear/held'
import { lubecWeaponReach, type LubecAttackChoice } from '../../../ruleSets/lubec/gear/weaponAttacks'
import type { LubecHandLimit, LubecHandLimits } from '../../../ruleSets/lubec/handLimits'
import { lubecHandUnusable } from '../../../ruleSets/lubec/handLimits'
import type { LubecModeSource } from '../../../ruleSets/lubec/rollModes'
import { LUBEC_FISTICUFFS_ID, LUBEC_MANEUVER_ID } from '../../fight/lubecFightRequest'
import type { CombatLog } from './combatFeedback'
import { HANDS, holdRow, holdWords } from './holdRows'
import { combatHands, type CombatInputRound } from './inputModifiers'
import { combatIncapacity } from './inputs'
import type { CombatAim, CombatHand, Combatant, CombatMovementChoice, CombatPair, CombatState } from './types'

// The fight's holds (R4.1). Every rule that reads a hold reads it here, from
// the one pair record: who holds whom, the role each plays, the hands the hold
// occupies and the arms it pins, what each role may do, and when a hold ends.

export type CombatRole = 'holder' | 'held'

export const combatPairs = (state: Pick<CombatState, 'pairs'>): CombatPair[] => state.pairs ?? []

/** The hold this fighter is in, either role, or null. */
export const pairOf = (state: Pick<CombatState, 'pairs'>, key: string): CombatPair | null =>
  combatPairs(state).find((pair) => pair.holderKey === key || pair.heldKey === key) ?? null

export const roleIn = (pair: CombatPair, key: string): CombatRole => (pair.holderKey === key ? 'holder' : 'held')

export const partnerIn = (pair: CombatPair, key: string): string => (pair.holderKey === key ? pair.heldKey : pair.holderKey)

const SLOT: Readonly<Record<CombatHand, 0 | 1>> = { left: 0, right: 1 }

const nameIn = (state: CombatState, key: string): string => state.combatants.find((entry) => entry.key === key)?.name ?? 'someone'

/** The hands a hold takes from this fighter: the holder's holding hands, the held fighter's pinned arms. */
export function holdHandLimits(state: CombatState, key: string): LubecHandLimit[] {
  const pair = pairOf(state, key)
  if (!pair) return []
  const partner = nameIn(state, partnerIn(pair, key))
  if (roleIn(pair, key) === 'holder') return pair.holderHands.map((hand) => ({ slot: SLOT[hand], why: `Holding ${partner}` }))
  return pair.pinned.map((hand) => ({ slot: SLOT[hand], why: `Pinned by ${partner}` }))
}

/** A sheet's hand limits with the hold's on top: a hand the hold takes is out of use for anything else (R2.3). */
export function withHoldHands(limits: LubecHandLimits, state: CombatState, key: string): LubecHandLimits {
  const hold = holdHandLimits(state, key).filter((limit) => !limits.unusable.some((entry) => entry.slot === limit.slot))
  if (!hold.length) return limits
  return { ...limits, unusable: [...limits.unusable, ...hold].sort((a, b) => a.slot - b.slot) }
}

/** The hands this fighter can use in this round, with any hold's occupation. */
export const combatFighterHands = (state: CombatState, key: string, sheet: LubecCharacterSheet, context: CombatInputRound | null): LubecHandLimits =>
  withHoldHands(combatHands(sheet, context), state, key)

/** Usable hands with nothing in them: what a new grab can take (R2.3). */
export function freeHands(gear: LubecGear, limits: LubecHandLimits): CombatHand[] {
  const taken = new Set(lubecHeld(gear).flatMap((held) => (held.hands === 'both' ? HANDS : [held.hands])))
  return HANDS.filter((hand) => !taken.has(hand) && !lubecHandUnusable(limits, SLOT[hand]))
}

/** Usable hands holding something: a free drop would free them, one item held in both hands is one drop. */
export function droppableHands(gear: LubecGear, limits: LubecHandLimits): { hand: CombatHand; itemId: string }[] {
  return lubecHeld(gear).flatMap((held) => (held.hands === 'both' ? HANDS : [held.hands]).map((hand) => ({ hand, itemId: held.itemId })))
    .filter((entry) => !lubecHandUnusable(limits, SLOT[entry.hand]))
}

/** The hands an injury has taken out of use, as the fight publishes them. */
export const injuredHands = (sheet: LubecCharacterSheet): CombatHand[] =>
  combatHands(sheet, null).unusable.map((limit) => HANDS[limit.slot])

const isWeaponUse = (aim: Pick<CombatAim, 'weaponItemId'>) => aim.weaponItemId !== LUBEC_MANEUVER_ID

/**
 * Whether this paired fighter may make this ordinary attack (R2.2): Punch, or a short melee weapon or short firearm
 * in a usable hand. Kick, throws and long weapons have no place in a hold, and a weapon nobody has called short waits until the GM does.
 */
export function pairWeaponRefusal(choice: Pick<LubecAttackChoice, 'id' | 'ranged' | 'firearm' | 'feet'>, item: Pick<LubecItem, 'name' | 'reach' | 'art'> | null): string | null {
  if (!item) return choice.id === 'punch' ? null : 'A Kick has no place in a hold: Punch, or a short weapon.'
  if (choice.ranged && !choice.firearm) return 'Nothing is thrown from a hold.'
  const reach = lubecWeaponReach(item)
  if (reach === 'short') return null
  if (reach === 'long') return `The ${item.name} is too long to use in a hold.`
  return `The ${item.name} can be used in a hold only once the GM records it as short.`
}

const MANEUVER_ROLES: Readonly<Record<string, CombatRole | null>> = { disarm: null, clinch: null, tighten: 'holder', release: 'holder', breakFree: 'held' }

/** Takedowns: tried unpaired, or from either side of a Clinch at the partner (R4.2, R4.3). */
const TAKEDOWNS: ReadonlySet<string> = new Set(['tripThrow'])

/** Why this fighter cannot take this opponent down from where they stand, or null when they can. */
function takedownRefusal(state: CombatState, attacker: Combatant, target: Combatant | undefined): string | null {
  if (target?.prone) return `${target.name} is already on the ground.`
  const pair = pairOf(state, attacker.key)
  if (!pair) return null
  if (pair.kind !== 'clinch') return `${attacker.name} is on the ground in a hold: no Trip / Throw from there.`
  const partner = nameIn(state, partnerIn(pair, attacker.key))
  if (target?.key !== partnerIn(pair, attacker.key)) return `From a hold, a takedown is for ${partner}.`
  if (roleIn(pair, attacker.key) === 'held' && pair.pinned.length === 2) return `Both of ${attacker.name}'s arms are pinned: Break Free is the only choice.`
  return null
}

/** Why this fighter's role cannot take this maneuver at this target, or null when it can (R4.2, R7.1). */
function maneuverRefusal(state: CombatState, attacker: Combatant, aim: CombatAim, maneuver: string): string | null {
  const pair = pairOf(state, attacker.key)
  const role = pair ? roleIn(pair, attacker.key) : null
  const wanted = MANEUVER_ROLES[maneuver]
  const target = state.combatants.find((entry) => entry.key === aim.targetKey)
  if (TAKEDOWNS.has(maneuver)) return takedownRefusal(state, attacker, target)
  if (wanted === null) {
    if (pair) return `${attacker.name} is in a hold: ${role === 'holder' ? 'Tighten, Release or Attack' : 'Break Free or Attack'}.`
    if (maneuver === 'clinch' && target && pairOf(state, target.key)) return `${target.name} is already in a hold.`
    if (maneuver === 'clinch' && target?.prone) return `${target.name} is on the ground: Clinch is for a standing opponent.`
    return null
  }
  if (!pair) return wanted === 'holder' ? `${attacker.name} is not holding anyone.` : `${attacker.name} is not held.`
  if (role !== wanted) return wanted === 'holder' ? `Only ${nameIn(state, pair.holderKey)}, holding, can ${maneuver === 'release' ? 'Release' : 'Tighten'}.` : `Only ${nameIn(state, pair.heldKey)}, held, can Break Free.`
  if (aim.targetKey !== partnerIn(pair, attacker.key)) return `That is for ${nameIn(state, partnerIn(pair, attacker.key))}, in the hold with ${attacker.name}.`
  return null
}

/** Why this ordinary attack is not on a paired fighter's menu now: the row's own limits, then the weapon's. */
function pairAttackRefusal(state: CombatState, attacker: Combatant, choice: LubecAttackChoice, item: Pick<LubecItem, 'name' | 'reach' | 'art'> | null): string | null {
  const pair = pairOf(state, attacker.key)
  if (!pair) return null
  const row = holdRow(pair.row)
  if (roleIn(pair, attacker.key) === 'holder' && !row.holderAttacks) return `${row.label} takes both of ${attacker.name}'s hands: no Attack while holding.`
  if (roleIn(pair, attacker.key) === 'held' && pair.pinned.length === 2) return `Both of ${attacker.name}'s arms are pinned: Break Free is the only choice.`
  return pairWeaponRefusal(choice, item)
}

/**
 * Why a hold does not allow this aim, or null when it does: the same rule for the picker and every command that
 * accepts or keeps an aim. `item` is the weapon, or null for Fisticuffs and maneuvers.
 */
export function holdRefusal(state: CombatState, attacker: Combatant, aim: CombatAim, choice: LubecAttackChoice, item: Pick<LubecItem, 'name' | 'reach' | 'art'> | null): string | null {
  if (choice.maneuver) return maneuverRefusal(state, attacker, aim, choice.maneuver)
  if (!isWeaponUse(aim)) return null
  return pairAttackRefusal(state, attacker, choice, aim.weaponItemId === LUBEC_FISTICUFFS_ID ? null : item)
}

/** Full Defense belongs to the holder's menu and to anyone unheld; the held fighter's menu has none (R4.2). */
export function fullDefenseRefusal(state: CombatState, defender: Combatant): string | null {
  const pair = pairOf(state, defender.key)
  return pair && roleIn(pair, defender.key) === 'held' ? `${defender.name} is held: Break Free or Attack.` : null
}

/** A new grab with one free usable hand rolls its Handle at Disadvantage; with none it cannot be tried (R2.3). */
export function clinchHandsRefusal(name: string, free: number): string | null {
  return free === 0 ? `${name} has no free hand to grab with. Drop something first: dropping is free.` : null
}

/** The target's pair when the attacker strikes into it from outside: not the target's own partner (R5.1). */
export function outsidePair(state: CombatState, attackerKey: string, targetKey: string): CombatPair | null {
  const pair = pairOf(state, targetKey)
  return pair && partnerIn(pair, targetKey) !== attackerKey ? pair : null
}

/** Clinch Hold Level 3 and up puts Held between an outsider and the Holder: every row from Arm tied up on (R5.1). */
export const shieldsHolder = (pair: CombatPair): boolean => pair.kind === 'clinch' && pair.level >= 3

/** The modes striking into a hold sets: Advantage at Held, Disadvantage at a Holder behind a Human Shield (R5.1). */
function outsiderSources(state: CombatState, attackerKey: string, targetKey: string): LubecModeSource[] {
  const pair = outsidePair(state, attackerKey, targetKey)
  if (!pair) return []
  if (roleIn(pair, targetKey) === 'held') return [{ id: 'into-a-hold', name: `${nameIn(state, targetKey)} is held`, mode: 'advantage' }]
  if (shieldsHolder(pair)) return [{ id: 'human-shield', name: `Human Shield: ${nameIn(state, pair.heldKey)} is in the way`, mode: 'disadvantage' }]
  return []
}

/** The fixed modes a hold sets on an attack roll's Handle: the attacker's own hold, then the target's (R2.3, R4.2, R5.1). */
export function holdAttackSources(state: CombatState, attackerKey: string, targetKey: string, choice: LubecAttackChoice, free: number): LubecModeSource[] {
  const outside = outsiderSources(state, attackerKey, targetKey)
  if (choice.maneuver === 'clinch' && free === 1) return [{ id: 'one-hand-grab', name: 'Grabbing with one free hand', mode: 'disadvantage' }, ...outside]
  if (choice.maneuver && TAKEDOWNS.has(choice.maneuver)) return [...takedownGripSources(state, attackerKey, targetKey), ...outside]
  if (choice.maneuver) return outside
  const pair = pairOf(state, attackerKey)
  if (!pair) return outside
  return [{ id: 'in-a-hold', name: roleIn(pair, attackerKey) === 'holder' ? 'Attacking while holding' : 'Attacking while held', mode: 'disadvantage' }, ...outside]
}

/**
 * Why this fighter has no Defense line against this attacker, or null when they may have one: a Clinch Holder, and
 * either Ground role, keeps Defense for their partner alone (R5.1). Read when a line is declared and when it is used.
 */
export function outsiderLineRefusal(state: CombatState, defenderKey: string, attackerKey: string): string | null {
  const pair = pairOf(state, defenderKey)
  if (!pair || partnerIn(pair, defenderKey) === attackerKey) return null
  if (pair.kind === 'clinch' && roleIn(pair, defenderKey) === 'held') return null
  return `${nameIn(state, defenderKey)} is holding ${nameIn(state, pair.heldKey)}: no Defense against anyone else.`
}

/** From Clinch Hold Level 5, the Holder's takedown of the partner rolls Handle at Advantage (C3, C4). */
function takedownGripSources(state: CombatState, attackerKey: string, targetKey: string): LubecModeSource[] {
  const pair = pairOf(state, attackerKey)
  if (!pair || pair.kind !== 'clinch' || roleIn(pair, attackerKey) !== 'holder' || pair.heldKey !== targetKey || pair.level < 5) return []
  return [{ id: 'takedown-grip', name: `Takedown from the ${holdRow(pair.row).label}`, mode: 'advantage' }]
}

/** The fixed modes on the resisting side's Strength: a Trip / Throw's target resists at Advantage (R4.3). */
export function resistSources(attack: { frozen?: { choice: Pick<LubecAttackChoice, 'maneuver'> } | null }): LubecModeSource[] {
  return attack.frozen?.choice.maneuver === 'tripThrow' ? [{ id: 'trip-throw', name: 'Resisting a Trip / Throw', mode: 'advantage' }] : []
}

/** The fixed modes a hold sets on a maneuver's Strength roll: Break Free from a Crushing lock is at Disadvantage (C4). */
export function holdStrengthSources(state: CombatState, attackerKey: string, maneuver: string | undefined): LubecModeSource[] {
  const pair = pairOf(state, attackerKey)
  if (maneuver !== 'breakFree' || !pair || pair.row !== 'C4') return []
  return [{ id: 'crushing-lock', name: 'Crushing lock', mode: 'disadvantage' }]
}

/** Why a hold ends as the fight stands now, or null while it holds (R5.2, R5.3). */
function endReason(state: CombatState, pair: CombatPair): string | null {
  const holder = state.combatants.find((entry) => entry.key === pair.holderKey)
  const held = state.combatants.find((entry) => entry.key === pair.heldKey)
  if (!holder || !held) return 'someone left the fight'
  for (const fighter of [holder, held]) if (fighter.outReason !== null) return `${fighter.name} is Out`
  const incapacity = combatIncapacity(holder)
  if (incapacity) return `${holder.name} is ${incapacity}`
  if (pair.kind === 'clinch') for (const fighter of [holder, held]) if (fighter.prone) return `${fighter.name} is down`
  const lost = pair.holderHands.find((hand) => holder.handsOut?.includes(hand))
  if (lost) return `${holder.name}'s ${lost} hand is out of use`
  return null
}

/** End every hold the fight no longer allows, once, with a line for each. An ended hold never comes back. */
export function settlePairs(state: CombatState): { state: CombatState; logs: CombatLog[] } {
  const pairs = combatPairs(state)
  if (!pairs.length) return { state, logs: [] }
  const ended = pairs.map((pair) => ({ pair, reason: endReason(state, pair) })).filter((entry) => entry.reason !== null)
  if (!ended.length) return { state, logs: [] }
  const logs = ended.map(({ pair, reason }) => ({ event: `${nameIn(state, pair.holderKey)}'s hold on ${nameIn(state, pair.heldKey)} ends: ${reason}.`, actor: null }))
  return { state: { ...state, pairs: pairs.filter((pair) => !ended.some((entry) => entry.pair.id === pair.id)) }, logs }
}

/** A hold as the table reads it, from one side: "Holding Roy · Clinch 4 · Arm tied up (left arm pinned)". */
export function holdStatus(state: CombatState, key: string): string | null {
  const pair = pairOf(state, key)
  if (!pair) return null
  const partner = nameIn(state, partnerIn(pair, key))
  return `${roleIn(pair, key) === 'holder' ? 'Holding' : 'Held by'} ${partner} · ${holdWords(pair)}`
}

/** What this fighter's role and row leave them to choose, in the words of the menus (R4.2, R6.3). */
export function holdChoices(state: CombatState, key: string): string | null {
  const pair = pairOf(state, key)
  if (!pair) return null
  const row = holdRow(pair.row)
  if (roleIn(pair, key) === 'holder') {
    return row.holderAttacks ? 'Tighten, Release, Full Defense, or Attack at Disadvantage with a free hand.' : `Tighten, Release or Full Defense: the ${row.label} takes both hands.`
  }
  if (pair.pinned.length === 2) return 'Both arms are pinned: Break Free is the only choice.'
  return `Break Free, or Attack at Disadvantage with a ${pair.pinned.length ? 'free arm' : 'free hand'}. No Full Defense while held.`
}

/** The Movement choices a hold forbids: a Clinch Held cannot Run, move evasively, Stand or Leave (R2.1). */
export const HELD_FORBIDS: readonly CombatMovementChoice[] = ['run', 'evade', 'stand', 'leave']

/** Why this Movement choice is not open to this fighter in their hold, or null. */
export function holdMovementRefusal(state: CombatState, key: string, choice: CombatMovementChoice): string | null {
  const pair = pairOf(state, key)
  if (!pair || roleIn(pair, key) !== 'held' || !HELD_FORBIDS.includes(choice)) return null
  return `${nameIn(state, key)} is held by ${nameIn(state, pair.holderKey)}: no Run, Evasive Movement, Stand or Leave until free.`
}
