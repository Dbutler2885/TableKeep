import type { LubecCharacterSheet } from '../../../ruleSets/lubec/characterRecord'
import { lubecCombatantKey, lubecCombatantRecord, type LubecCombatant } from '../../fight/lubecFightRequest'
import { combatAttackReading, type CombatAttackSkill } from '../engine/attackMath'
import { combatOpponents } from '../engine/attackParty'
import { combatInputModifiers, type CombatInputRound } from '../engine/inputModifiers'
import { lubecFightAttack } from '../../fight/lubecFightWeapons'
import { combatFightingTraining } from '../engine/attackMath'
import { evasionFor } from '../engine/evasion'
import { isRoundAttack } from '../engine/roundAttacks'
import { combatPosture, postureAllowsAny, postureRefusal, type CombatPosture } from '../engine/posture'
import { isDown } from '../engine/grounded'
import type { LubecAttackChoice } from '../../../ruleSets/lubec/gear/weaponAttacks'
import type { LubecAttackRefusal } from '../../fight/lubecFightRequest'
import { lubecFightAttacks, lubecUsableAttacks } from '../../fight/lubecFightWeapons'
import type { CombatAim, CombatAttack, CombatAttackRange, Combatant, CombatFrozenAim, CombatSheet, CombatState } from '../engine/types'
import { declaredAttack, declaredPostureRefusal } from '../engine/chooseAgain'
import { attackSegments, completeAim, sameAim, type AttackDraft, type AttackSegments } from './attackDraft'
import { combatFightCombatant, type CombatRosterRecords } from './combatFightCombatants'
import { lubecHandLimits, type LubecHandLimits } from '../../../ruleSets/lubec/handLimits'
import { LUBEC_FISTICUFFS_ID, LUBEC_MANEUVER_ID } from '../../fight/lubecFightRequest'
import { clinchHandsRefusal, combatFighterHands, freeHands, freshGrab, holdRefusal, outsiderLineRefusal } from '../engine/pairs'

export type AttackReading = { handle: number; skill: CombatAttackSkill | null; total: number; ranged: boolean; choice?: LubecAttackChoice }

/** Whether the table already holds exactly this aim, with its frozen numbers. */
export const heldAim = (attack: CombatAttack, aim: CombatAim | null): boolean => attack.frozen != null && sameAim(attack.aim, aim)

const frozenReading = (frozen: CombatFrozenAim): AttackReading =>
  ({ handle: frozen.handle, skill: frozen.skill, total: frozen.total, ranged: frozen.choice.ranged === true, choice: frozen.choice })

function sheetReading(sheet: LubecCharacterSheet, aim: CombatAim, context: { fightId: string; round: number }, mayKick: boolean, hands?: LubecHandLimits): AttackReading | null {
  const reading = combatAttackReading(sheet, combatInputModifiers(sheet, context), aim.weaponItemId, aim.attackId, mayKick, hands)
  return reading && { handle: reading.handle, skill: reading.skill, total: reading.total, ranged: reading.choice.ranged === true, choice: reading.choice }
}

/** The frozen numbers once the table holds this exact aim; until then the same reading from the sheet in hand. */
export function windowReading(attack: CombatAttack, aim: CombatAim | null, sheet: LubecCharacterSheet, context: { fightId: string; round: number }, mayKick: boolean, hands?: LubecHandLimits): AttackReading | null {
  if (!aim) return null
  return heldAim(attack, aim) ? frozenReading(attack.frozen!) : sheetReading(sheet, aim, context, mayKick, hands)
}

/** A throw or shot rolls only once the GM has ranged the very aim the table holds. */
export function rollReady(attack: CombatAttack, aim: CombatAim | null, reading: AttackReading | null): boolean {
  if (!reading) return false
  return !reading.ranged || (heldAim(attack, aim) && attack.range != null)
}

export type AttackWindowInput = {
  state: CombatState
  fightId: string
  attack: CombatAttack
  attacker: Combatant
  roster: CombatRosterRecords
  sheet: LubecCharacterSheet
  draft: AttackDraft
}

/** The bar and the ask over it: there only once a complete aim reads as numbers against a target. */
export type AttackSplit = { reading: AttackReading; segments: AttackSegments; target: LubecCombatant }

export type AttackWindowModel = {
  aim: CombatAim | null
  held: boolean
  reading: AttackReading | null
  range: CombatAttackRange | null
  /** What the target's Evasive Movement takes off this attack. */
  evasion: number
  split: AttackSplit | null
  ready: boolean
  /** Whom a Defense line may name: every opponent, but only Held for a Holder (R5.1). */
  opponents: Combatant[]
  /** Whom a new Defense line names first: the target when it may, else the first who may be named, else nobody. */
  lineAgainst: string | null
  targets: LubecCombatant[]
  target: LubecCombatant | null
  /** The chosen target is on the ground, which lets anyone kick. */
  targetDown: boolean
  /** Why an attack use is closed against the chosen target from where the fighters are; the picker and the engine agree. */
  refuseAttack: LubecAttackRefusal
  /** Why the complete aim itself is closed, or null: it cannot be declared or rolled. */
  refusal: string | null
  /** The out-of-reach reminder for this melee aim, or null. */
  reach: string | null
  /** The attacker's usable hands, with any hold's occupation. */
  hands: LubecHandLimits
}

const readable = (entry: LubecCombatant | null): entry is LubecCombatant => entry !== null

/** A target's posture: from their sheet when this viewer reads it, otherwise from what the fight publishes. */
function targetPosture(state: CombatState, target: LubecCombatant, context: { fightId: string; round: number }): CombatPosture {
  const theirs = lubecCombatantRecord(target)?.lubec
  const fighter = state.combatants.find((entry) => entry.key === lubecCombatantKey(target))
  if (theirs) return combatPosture(theirs, context, fighter)
  return fighter && isDown(fighter) ? 'prone' : 'standing'
}

/** Every use the sheet has in hand now, Fisticuffs included; kicks only where `mayKick` says so. */
const usable = (sheet: LubecCharacterSheet, mayKick: boolean): LubecAttackChoice[] =>
  lubecUsableAttacks(sheet.gear, mayKick, lubecHandLimits(sheet.effects))

/** The opponents this attacker can attack with something in hand, from their posture and the target's; Defense still names any opponent. */
export function postureTargets(state: CombatState, attacker: Combatant, targets: readonly LubecCombatant[], sheet: LubecCharacterSheet, context: { fightId: string; round: number }): LubecCombatant[] {
  const mine = combatPosture(sheet, context, attacker)
  return targets.filter((target) => {
    const theirs = targetPosture(state, target, context)
    return postureAllowsAny(mine, theirs, usable(sheet, combatFightingTraining(sheet) || theirs === 'prone'))
  })
}

/** The engine's posture rule for this attacker and target, as the picker asks it of each use. */
export function postureRefuser(state: CombatState, attacker: Combatant, sheet: LubecCharacterSheet, target: LubecCombatant | null, context: { fightId: string; round: number }): LubecAttackRefusal {
  if (!target) return () => null
  const mine = { name: attacker.name, posture: combatPosture(sheet, context, attacker) }
  const theirs = { name: lubecCombatantName(state, target), posture: targetPosture(state, target, context) }
  return (attack) => {
    const words = postureRefusal(mine, theirs, attack)
    return words ? { words, brief: POSTURE_BRIEF } : null
  }
}

/** A weapon card's room: why a melee weapon is closed from the ground. */
const POSTURE_BRIEF = 'Out of reach from the ground'

/** A weapon card's room: why a use is closed by the hold the attacker is in. */
const HOLD_BRIEF = 'Not in this hold'

/** The engine's hold rules for this attacker and target, as the picker asks them of each use and weapon (R2.2, R4.2). */
export function holdRefuser(state: CombatState, attacker: Combatant, sheet: LubecCharacterSheet, target: LubecCombatant | null, hands: LubecHandLimits): LubecAttackRefusal {
  if (!target) return () => null
  const targetKey = lubecCombatantKey(target)
  return (attack, weaponItemId) => {
    const words = holdWords({ state, attacker, sheet, targetKey, hands }, attack, weaponItemId)
    return words ? { words, brief: HOLD_BRIEF } : null
  }
}

type HoldRead = { state: CombatState; attacker: Combatant; sheet: LubecCharacterSheet; targetKey: string; hands: LubecHandLimits }

/** Why the attacker's hold, or their want of a free hand for a fresh grab, rules out this use at the target. */
function holdWords({ state, attacker, sheet, targetKey, hands }: HoldRead, attack: LubecAttackChoice, weaponItemId: string | null | undefined): string | null {
  const weapon = weaponOf(attack, weaponItemId)
  const item = sheet.gear.items.find((entry) => entry.id === weapon) ?? null
  const refusal = holdRefusal(state, attacker, { targetKey, weaponItemId: weapon, attackId: attack.id, defense: null }, attack, item)
  if (refusal) return refusal
  return freshGrab(state, attacker.key, attack.maneuver) ? clinchHandsRefusal(attacker.name, freeHands(sheet.gear, hands).length) : null
}

/** A maneuver is made with no weapon; anything else with the weapon named, or Fisticuffs. */
const weaponOf = (attack: LubecAttackChoice, weaponItemId: string | null | undefined): string => (attack.maneuver ? LUBEC_MANEUVER_ID : weaponItemId ?? LUBEC_FISTICUFFS_ID)

const isProne = (state: CombatState, target: LubecCombatant | null, context: CombatInputRound): boolean => target !== null && targetPosture(state, target, context) === 'prone'

/** Why the chosen use is refused now, or null. */
function refusalOf(reading: { choice?: LubecAttackChoice | null } | null, aim: CombatAim | null, refuseAttack: LubecAttackRefusal): string | null {
  if (!reading?.choice) return null
  return refuseAttack(reading.choice, aim?.weaponItemId)?.words ?? null
}

/** The opponent a Defense line is held against: the target when a line may be, else the first who may. */
export function lineAgainstOf(defendable: readonly Combatant[], targetKey: string | null): string | null {
  if (defendable.some((entry) => entry.key === targetKey)) return targetKey
  return defendable[0]?.key ?? null
}

/** Every rule the picker asks of a use: where the fighters are, then any hold. */
const bothRefusers = (posture: LubecAttackRefusal, hold: LubecAttackRefusal): LubecAttackRefusal =>
  (attack, weaponItemId) => posture(attack, weaponItemId) ?? hold(attack, weaponItemId)

const lubecCombatantName = (state: CombatState, target: LubecCombatant): string =>
  state.combatants.find((entry) => entry.key === lubecCombatantKey(target))?.name ?? 'the target'


const heldRange = (attack: CombatAttack, held: boolean): CombatAttackRange | null => (held ? attack.range ?? null : null)

function windowSplit(reading: AttackReading | null, target: LubecCombatant | null, draft: AttackDraft, range: CombatAttackRange | null, evasion: number): AttackSplit | null {
  if (!reading || !target) return null
  return { reading, target, segments: attackSegments(reading.total, draft.defense?.amount ?? 0, range, evasion) }
}

/** A held ranged aim at an evader takes the evasion penalty, which the Roll will take too. */
const heldEvasion = (state: CombatState, attack: CombatAttack, held: boolean): number =>
  (held ? evasionFor(state, attack.aim?.targetKey, attack.frozen?.choice)?.penalty ?? 0 : 0)

const windowTarget = (targets: readonly LubecCombatant[], key: string | null): LubecCombatant | null =>
  targets.find((entry) => lubecCombatantKey(entry) === key) ?? null

/** Everything the attack window shows, from the fight, the sheet in hand and the attacker's draft. */
export function attackWindowModel({ state, fightId, attack, attacker, roster, sheet, draft }: AttackWindowInput): AttackWindowModel {
  const aim = completeAim(draft)
  const held = heldAim(attack, aim)
  const context = { fightId, round: state.round }
  const opponents = combatOpponents(state, attacker)
  const targets = postureTargets(state, attacker, opponents.map((entry) => combatFightCombatant(entry, roster)).filter(readable), sheet, context)
  const target = windowTarget(targets, draft.targetKey)
  const targetDown = isProne(state, target, context)
  const hands = combatFighterHands(state, attacker.key, sheet, context)
  const reading = windowReading(attack, aim, sheet, context, combatFightingTraining(sheet) || targetDown, hands)
  const range = heldRange(attack, held)
  const ready = rollReady(attack, aim, reading) && (!isRoundAttack(state, attack) || held)
  const evasion = heldEvasion(state, attack, held)
  const refuseAttack = bothRefusers(postureRefuser(state, attacker, sheet, target, context), holdRefuser(state, attacker, sheet, target, hands))
  const refusal = refusalOf(reading, aim, refuseAttack)
  const split = refusal ? null : windowSplit(reading, target, draft, range, evasion)
  const defendable = opponents.filter((entry) => outsiderLineRefusal(state, attacker.key, entry.key) === null)
  const lineAgainst = lineAgainstOf(defendable, draft.targetKey)
  return { aim, held, reading, range, evasion, opponents: defendable, lineAgainst, targets, target, targetDown, refuseAttack, refusal, ready: ready && refusal === null, split, reach: reachReminder(state, attacker.key, draft.targetKey, reading), hands }
}

/** The attacker's own last hit knocked this target out of striking reach, and this aim is a melee one: a reminder, never a block. */
const wasOutOfReach = (state: CombatState, attackerKey: string, targetKey: string) =>
  state.outOfReach?.some((entry) => entry.attackerKey === attackerKey && entry.targetKey === targetKey)

export function reachReminder(state: CombatState, attackerKey: string, targetKey: string | null, reading: AttackReading | null): string | null {
  if (!targetKey || !reading || reading.ranged) return null
  if (!wasOutOfReach(state, attackerKey, targetKey)) return null
  const target = state.combatants.find((entry) => entry.key === targetKey)
  const name = target ? target.name : 'Your target'
  return `${name} is out of striking reach from your last hit; the GM rules whether this attack reaches.`
}

/**
 * The draft's use, kept while it is open to this attacker now; otherwise the weapon's one open use, which the menu shows
 * as chosen, or none. A held fighter's Maneuver opens only Break Free, so picking Maneuver picks it.
 */
export function withOpenAttack(draft: AttackDraft, sheet: LubecCharacterSheet, model: Pick<AttackWindowModel, 'refuseAttack' | 'targetDown' | 'hands'>): AttackDraft {
  if (!draft.weaponItemId) return draft
  const uses = lubecFightAttacks(sheet.gear, draft.weaponItemId, combatFightingTraining(sheet) || model.targetDown, model.hands)
  const open = uses.filter((use) => model.refuseAttack(use, draft.weaponItemId) === null)
  if (open.some((use) => use.id === draft.attackId)) return draft
  return { ...draft, attackId: open.length === 1 ? open[0].id : null }
}

/** What has gone since Declare, which is all a round's attacker may choose again. */
export type AttackGone = { target: boolean; weapon: boolean; /** Why the declared attack no longer works from where the fighters are now. */ position: string | null }

const NOTHING_GONE: AttackGone = { target: false, weapon: false, position: null }

/** A Sneak Attack is chosen fresh; a declared attack opens only for an Out target or a weapon no longer in hand. */
export function attackGone(state: CombatState, open: CombatAttack, sheet: LubecCharacterSheet, fightId: string): AttackGone {
  if (!isRoundAttack(state, open)) return NOTHING_GONE
  // Judged against the declaration, so choosing again leaves the other choices open until the roll.
  const attack = declaredAttack(state, open)
  const aim = attack.aim!
  const target = state.combatants.find((entry) => entry.key === aim.targetKey)!.outReason !== null
  // A Disarm's named stack counts as its weapon: once the target no longer holds it, the attacker chooses again.
  const named = aim.targetItemId === undefined || state.combatants.find((entry) => entry.key === aim.targetKey)!.held?.some((entry) => entry.itemId === aim.targetItemId) === true
  const attacker = state.combatants.find((entry) => entry.key === attack.attackerKey)!
  const weapon = !named || !lubecFightAttack(sheet.gear, aim.weaponItemId, true, aim.attackId, combatFighterHands(state, attacker.key, sheet, { fightId, round: state.round }))
  const record = { kind: attacker.kind, sheetId: attacker.sheetId, sheet } as CombatSheet
  return { target, weapon, position: declaredPostureRefusal(state, attack, { sheets: [record] }, { fightId, round: state.round }) }
}
