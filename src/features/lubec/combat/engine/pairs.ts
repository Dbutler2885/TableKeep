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
import { isDown } from './grounded'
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

const MANEUVER_ROLES: Readonly<Record<string, CombatRole | null>> = { disarm: null, clinch: null, pinMount: null, tighten: 'holder', release: 'holder', breakFree: 'held' }

/** The maneuvers that start a new hold: never with someone already in one (R4.1). */
const STARTS_HOLD: ReadonlySet<string> = new Set(['clinch', 'pinMount'])

/** The fight without a hold between exactly these two; a hold either is in with someone else stays. */
export function withoutPairBetween(state: CombatState, aKey: string, bKey: string): CombatState {
  const pair = pairOf(state, aKey)
  if (!pair || partnerIn(pair, aKey) !== bKey) return state
  return { ...state, pairs: combatPairs(state).filter((entry) => entry.id !== pair.id) }
}

/** Takedowns: tried unpaired, or from either side of a Clinch at the partner (R4.2, R4.3). */
const TAKEDOWNS: Readonly<Record<string, string>> = { tripThrow: 'Trip / Throw', tackle: 'Tackle' }

/**
 * A grab with fresh hands, which the free-hands test reads (R2.3): a new Clinch or Pin / Mount, and a Tackle from
 * outside a hold. A Tackle of the Clinch partner uses the hands already holding.
 */
export const freshGrab = (state: CombatState, attackerKey: string, maneuver: string | undefined): boolean =>
  STARTS_HOLD.has(maneuver ?? '') || (maneuver === 'tackle' && !pairOf(state, attackerKey))

/** Why this fighter cannot take this opponent down from where they stand, or null when they can. */
function takedownRefusal(state: CombatState, attacker: Combatant, target: Combatant | undefined, maneuver: string): string | null {
  if (target && isDown(target)) return `${target.name} is already on the ground.`
  const pair = pairOf(state, attacker.key)
  if (!pair) return tackleTargetHeld(state, target, maneuver)
  return partnerTakedownRefusal(state, attacker, target, pair, maneuver)
}

/** A Tackle makes a hold, so its target cannot be in someone else's (R4.1). */
const tackleTargetHeld = (state: CombatState, target: Combatant | undefined, maneuver: string): string | null =>
  (maneuver === 'tackle' && target && pairOf(state, target.key) ? `${target.name} is already in a hold.` : null)

/** From inside a hold a takedown is a Clinch's, at the partner, with an arm to do it. */
function partnerTakedownRefusal(state: CombatState, attacker: Combatant, target: Combatant | undefined, pair: CombatPair, maneuver: string): string | null {
  if (pair.kind !== 'clinch') return `${attacker.name} is on the ground in a hold: no ${TAKEDOWNS[maneuver]} from there.`
  if (target?.key !== partnerIn(pair, attacker.key)) return `From a hold, a takedown is for ${nameIn(state, partnerIn(pair, attacker.key))}.`
  return armsPinned(pair, attacker.key) ? `Both of ${attacker.name}'s arms are pinned: Break Free is the only choice.` : null
}

/** Whether this fighter is held with both arms pinned, leaving Break Free alone. */
const armsPinned = (pair: CombatPair, key: string): boolean => roleIn(pair, key) === 'held' && pair.pinned.length === 2

/** Why this fighter's role cannot take this maneuver at this target, or null when it can (R4.2, R7.1). */
function maneuverRefusal(state: CombatState, attacker: Combatant, aim: CombatAim, maneuver: string): string | null {
  const target = state.combatants.find((entry) => entry.key === aim.targetKey)
  if (maneuver in TAKEDOWNS) return takedownRefusal(state, attacker, target, maneuver)
  const wanted = MANEUVER_ROLES[maneuver]
  const pair = pairOf(state, attacker.key)
  if (wanted === null) return pair ? inHoldRefusal(attacker, pair) : newHoldRefusal(state, attacker, target, maneuver)
  return roleManeuverRefusal(state, attacker, aim, pair, wanted, maneuver)
}

/** A maneuver for the unheld, tried from inside a hold: the role's own menu instead. */
const inHoldRefusal = (attacker: Combatant, pair: CombatPair): string =>
  `${attacker.name} is in a hold: ${roleIn(pair, attacker.key) === 'holder' ? 'Tighten, Release or Attack' : 'Break Free or Attack'}.`

/** What a new hold or Disarm needs of its target and its attacker's posture. */
function newHoldRefusal(state: CombatState, attacker: Combatant, target: Combatant | undefined, maneuver: string): string | null {
  const refusal = target ? newHoldTargetRefusal(state, target, maneuver) : null
  if (refusal) return refusal
  return maneuver === 'pinMount' && isDown(attacker) ? `${attacker.name} is on the ground: Pin / Mount starts from standing.` : null
}

/** The posture a new hold's target must be in: standing for a Clinch, down for a Pin / Mount. */
const TARGET_POSTURE: Readonly<Record<string, { down: boolean; words: string }>> = {
  clinch: { down: false, words: 'is on the ground: Clinch is for a standing opponent.' },
  pinMount: { down: true, words: 'is standing: Pin / Mount is for an opponent already down.' },
}

function newHoldTargetRefusal(state: CombatState, target: Combatant, maneuver: string): string | null {
  if (STARTS_HOLD.has(maneuver) && pairOf(state, target.key)) return `${target.name} is already in a hold.`
  const posture = TARGET_POSTURE[maneuver]
  return posture && isDown(target) !== posture.down ? `${target.name} ${posture.words}` : null
}

/** A hold maneuver: the right role in a hold, at the partner. */
function roleManeuverRefusal(state: CombatState, attacker: Combatant, aim: CombatAim, pair: CombatPair | null, wanted: CombatRole, maneuver: string): string | null {
  if (!pair) return wanted === 'holder' ? `${attacker.name} is not holding anyone.` : `${attacker.name} is not held.`
  if (roleIn(pair, attacker.key) !== wanted) return wrongRole(state, pair, wanted, maneuver)
  return aim.targetKey !== partnerIn(pair, attacker.key) ? `That is for ${nameIn(state, partnerIn(pair, attacker.key))}, in the hold with ${attacker.name}.` : null
}

const wrongRole = (state: CombatState, pair: CombatPair, wanted: CombatRole, maneuver: string): string =>
  (wanted === 'holder'
    ? `Only ${nameIn(state, pair.holderKey)}, holding, can ${maneuver === 'release' ? 'Release' : 'Tighten'}.`
    : `Only ${nameIn(state, pair.heldKey)}, held, can Break Free.`)

/** Why this ordinary attack is not on a paired fighter's menu now: the row's own limits, then the weapon's. */
function pairAttackRefusal(state: CombatState, attacker: Combatant, choice: LubecAttackChoice, item: Pick<LubecItem, 'name' | 'reach' | 'art'> | null): string | null {
  const pair = pairOf(state, attacker.key)
  if (!pair) return null
  const row = holdRow(pair.row)
  if (roleIn(pair, attacker.key) === 'holder' && !row.holderAttacks) return `${row.label} takes both of ${attacker.name}'s hands: no Attack while holding.`
  if (armsPinned(pair, attacker.key)) return `Both of ${attacker.name}'s arms are pinned: Break Free is the only choice.`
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

/** Full Defense belongs to the holder's or Top's menu and to anyone unheld; Held's and Bottom's menus have none (R4.2, R4.4). */
export function fullDefenseRefusal(state: CombatState, defender: Combatant): string | null {
  const pair = pairOf(state, defender.key)
  if (!pair || roleIn(pair, defender.key) !== 'held') return null
  return `${defender.name} is ${pair.kind === 'ground' ? 'pinned' : 'held'}: Break Free or Attack.`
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

/** The modes striking into a hold sets: Advantage at Held or either Ground role, Disadvantage at a Holder behind a Human Shield (R5.1). */
function outsiderSources(state: CombatState, attackerKey: string, targetKey: string): LubecModeSource[] {
  const pair = outsidePair(state, attackerKey, targetKey)
  if (!pair) return []
  if (pair.kind === 'ground') return [{ id: 'into-a-hold', name: `${nameIn(state, targetKey)} is grappling on the ground`, mode: 'advantage' }]
  if (roleIn(pair, targetKey) === 'held') return [{ id: 'into-a-hold', name: `${nameIn(state, targetKey)} is held`, mode: 'advantage' }]
  if (shieldsHolder(pair)) return [{ id: 'human-shield', name: `Human Shield: ${nameIn(state, pair.heldKey)} is in the way`, mode: 'disadvantage' }]
  return []
}

/** The fixed modes a hold sets on an attack roll's Handle: the attacker's own hold, then the target's (R2.3, R4.2, R5.1). */
export function holdAttackSources(state: CombatState, attackerKey: string, targetKey: string, choice: LubecAttackChoice, free: number): LubecModeSource[] {
  const outside = outsiderSources(state, attackerKey, targetKey)
  if (choice.maneuver) return [...maneuverSources(state, attackerKey, targetKey, choice.maneuver, free), ...outside]
  return [...ownHoldSources(state, attackerKey), ...outside]
}

/** A maneuver's own modes: a one-handed grab, Pin / Mount from standing, a takedown from a strong Clinch (R2.3, R4.2, R4.4). */
function maneuverSources(state: CombatState, attackerKey: string, targetKey: string, maneuver: string, free: number): LubecModeSource[] {
  const grab = freshGrab(state, attackerKey, maneuver) && free === 1 ? [ONE_HAND_GRAB] : []
  if (maneuver === 'pinMount') return [...grab, PIN_MOUNT]
  return maneuver in TAKEDOWNS ? [...grab, ...takedownGripSources(state, attackerKey, targetKey)] : grab
}

const ONE_HAND_GRAB: LubecModeSource = { id: 'one-hand-grab', name: 'Grabbing with one free hand', mode: 'disadvantage' }
const PIN_MOUNT: LubecModeSource = { id: 'pin-mount', name: 'Pinning an opponent who is down', mode: 'advantage' }

/** An ordinary attack from inside a hold: Top at Advantage, as G1, G2 and G5 say; Clinch roles and Bottom at Disadvantage (R4.2, R4.4). */
function ownHoldSources(state: CombatState, attackerKey: string): LubecModeSource[] {
  const pair = pairOf(state, attackerKey)
  if (!pair) return []
  const role = roleIn(pair, attackerKey)
  if (pair.kind === 'ground' && role === 'holder') return [{ id: 'on-top', name: 'Attacking from on top', mode: 'advantage' }]
  return [{ id: 'in-a-hold', name: IN_HOLD_WORDS[pair.kind][role], mode: 'disadvantage' }]
}

const IN_HOLD_WORDS: Readonly<Record<CombatPair['kind'], Readonly<Record<CombatRole, string>>>> = {
  clinch: { holder: 'Attacking while holding', held: 'Attacking while held' },
  ground: { holder: 'Attacking from on top', held: 'Attacking from underneath' },
}

/**
 * Why this fighter has no Defense line against this attacker, or null when they may have one: a Clinch Holder, and
 * either Ground role, keeps Defense for their partner alone (R5.1). Read when a line is declared and when it is used.
 */
export function outsiderLineRefusal(state: CombatState, defenderKey: string, attackerKey: string): string | null {
  const pair = pairOf(state, defenderKey)
  if (!pair || partnerIn(pair, defenderKey) === attackerKey) return null
  if (pair.kind === 'clinch' && roleIn(pair, defenderKey) === 'held') return null
  return `${nameIn(state, defenderKey)} is ${placeIn(state, pair, defenderKey)}: no Defense against anyone else.`
}

/** "holding Wayne", "on top of Wayne", "pinned under Roy": where a fighter is in their hold. */
function placeIn(state: CombatState, pair: CombatPair, key: string): string {
  if (roleIn(pair, key) === 'held') return `pinned under ${nameIn(state, pair.holderKey)}`
  return `${pair.kind === 'ground' ? 'on top of' : 'holding'} ${nameIn(state, pair.heldKey)}`
}

/** From Clinch Hold Level 5, the Holder's takedown of the partner rolls Handle at Advantage (C3, C4). */
function takedownGripSources(state: CombatState, attackerKey: string, targetKey: string): LubecModeSource[] {
  const pair = pairOf(state, attackerKey)
  if (!pair || pair.kind !== 'clinch' || roleIn(pair, attackerKey) !== 'holder' || pair.heldKey !== targetKey || pair.level < 5) return []
  return [{ id: 'takedown-grip', name: `Takedown from the ${holdRow(pair.row).label}`, mode: 'advantage' }]
}

/** The fixed modes on the resisting side's Strength: a Trip / Throw's target at Advantage, a Pin / Mount's at Disadvantage (R4.3, R4.4). */
export function resistSources(attack: { frozen?: { choice: Pick<LubecAttackChoice, 'maneuver'> } | null }): LubecModeSource[] {
  const maneuver = attack.frozen?.choice.maneuver
  if (maneuver === 'tripThrow') return [{ id: 'trip-throw', name: 'Resisting a Trip / Throw', mode: 'advantage' }]
  if (maneuver === 'pinMount') return [{ id: 'pin-mount', name: 'Resisting a Pin / Mount from the ground', mode: 'disadvantage' }]
  return []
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
  const reasons = [outWords([holder, held]), incapacityWords(holder), clinchDownWords(pair, [holder, held]), lostHandWords(pair, holder)]
  return reasons.find((reason) => reason !== null) ?? null
}

/** "Roy is Out", for the first of the two who is. */
function outWords(fighters: Combatant[]): string | null {
  const out = fighters.find((fighter) => fighter.outReason !== null)
  return out ? `${out.name} is Out` : null
}

function incapacityWords(holder: Combatant): string | null {
  const incapacity = combatIncapacity(holder)
  return incapacity ? `${holder.name} is ${incapacity}` : null
}

/** A Clinch is between standing fighters: either one down ends it. */
function clinchDownWords(pair: CombatPair, fighters: Combatant[]): string | null {
  const down = pair.kind === 'clinch' ? fighters.find((fighter) => isDown(fighter)) : undefined
  return down ? `${down.name} is down` : null
}

/** A holding hand put out of use ends the hold. */
function lostHandWords(pair: CombatPair, holder: Combatant): string | null {
  const lost = pair.holderHands.find((hand) => holder.handsOut?.includes(hand))
  return lost ? `${holder.name}'s ${lost} hand is out of use` : null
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

const ROLE_WORDS: Readonly<Record<CombatPair['kind'], Readonly<Record<CombatRole, string>>>> = {
  clinch: { holder: 'Holding', held: 'Held by' },
  ground: { holder: 'On top of', held: 'Pinned under' },
}

/** A choke's countdown, read off its pair: " · choke due at the end of round 4", or " · choked out" once GC3 has landed. */
function chokeStatus(pair: CombatPair): string {
  if (!pair.choke) return ''
  return pair.choke.landed !== undefined ? ' · choked out' : ` · choke due at the end of round ${pair.choke.due}`
}

/** A hold as the table reads it, from one side: "Holding Roy · Clinch 4 · Arm tied up (left arm pinned)". */
export function holdStatus(state: CombatState, key: string): string | null {
  const pair = pairOf(state, key)
  if (!pair) return null
  const partner = nameIn(state, partnerIn(pair, key))
  return `${ROLE_WORDS[pair.kind][roleIn(pair, key)]} ${partner} · ${holdWords(pair)}${chokeStatus(pair)}`
}

/** What this fighter's role and row leave them to choose, in the words of the menus (R4.2, R6.3). */
export function holdChoices(state: CombatState, key: string): string | null {
  const pair = pairOf(state, key)
  if (!pair) return null
  return roleIn(pair, key) === 'holder' ? holderChoices(pair) : heldChoices(pair)
}

function holderChoices(pair: CombatPair): string {
  const row = holdRow(pair.row)
  if (!row.holderAttacks) return `Tighten, Release or Full Defense: the ${row.label} takes both hands.`
  return `Tighten, Release, Full Defense, or Attack at ${pair.kind === 'ground' ? 'Advantage' : 'Disadvantage'} with a free hand.`
}

function heldChoices(pair: CombatPair): string {
  if (pair.pinned.length === 2) return 'Both arms are pinned: Break Free is the only choice.'
  return `Break Free, or Attack at Disadvantage with a ${pair.pinned.length ? 'free arm' : 'free hand'}. No Full Defense while ${pair.kind === 'ground' ? 'pinned' : 'held'}.`
}

/** The Movement choices a hold forbids: a Clinch Held cannot Run, move evasively, Stand or Leave (R2.1). */
export const HELD_FORBIDS: readonly CombatMovementChoice[] = ['run', 'evade', 'stand', 'leave']

/** On the ground in a hold, both roles stay down: Bottom cannot Move at all, and Top leaves only by settling the hold (R2.1). */
const GROUND_FORBIDS: Readonly<Record<CombatRole, readonly CombatMovementChoice[]>> = {
  held: ['run', 'evade', 'stand', 'leave', 'pickup'],
  holder: ['run', 'evade', 'stand', 'leave'],
}

/** Why this Movement choice is not open to this fighter in their hold, or null. */
export function holdMovementRefusal(state: CombatState, key: string, choice: CombatMovementChoice): string | null {
  const pair = pairOf(state, key)
  if (!pair) return null
  const role = roleIn(pair, key)
  if (pair.kind === 'ground') {
    if (!GROUND_FORBIDS[role].includes(choice)) return null
    if (role === 'held') return `${nameIn(state, key)} is pinned under ${nameIn(state, pair.holderKey)}: no Movement until free.`
    return `${nameIn(state, key)} is on top of ${nameIn(state, pair.heldKey)}: Release or let them escape to get up.`
  }
  if (role !== 'held' || !HELD_FORBIDS.includes(choice)) return null
  return `${nameIn(state, key)} is held by ${nameIn(state, pair.holderKey)}: no Run, Evasive Movement, Stand or Leave until free.`
}
