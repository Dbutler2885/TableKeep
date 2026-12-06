import { lubecCurrentValue } from '../../../ruleSets/lubec/derivations'
import { lubecDetachedItem } from '../../../ruleSets/lubec/gear/detachedItems'
import { lubecDropPlan } from '../../../ruleSets/lubec/gear/drop'
import type { LubecItem } from '../../../ruleSets/lubec/gear/gearRecord'
import { lubecHeld } from '../../../ruleSets/lubec/gear/held'
import { assertLubecItemOwnership } from '../../../ruleSets/lubec/gear/itemIdentity'
import type { LubecModeSource } from '../../../ruleSets/lubec/rollModes'
import { LUBEC_MANEUVER_ID } from '../../fight/lubecFightRequest'
import { repairPlan } from './attackAim'
import { closeAttack, pad, signed, stepRequest, tens } from './attackFlow'
import { attackAt, attackRepair, combatantOf, combatSheetOf, defenderOf } from './attackParty'
import type { CombatLog, CombatRoll } from './combatFeedback'
import type { CombatEntropy } from './commandEntropy'
import { calledSources, combatRollMode, modeRecord, rollWithMode, successThenHigher, type CombatMode } from './combatModes'
import { requireLiveContext } from './context'
import { requireDue } from './declare'
import { combatIncapacity, combatSkipsStages } from './inputs'
import { combatInputModifiers } from './inputModifiers'
import { rollDiceOf, valueBreakdownOf } from './rollBreakdown'
import { settleBreakFree, settleNewHold, settleTighten } from './holds'
import { holdStrengthSources, resistSources } from './pairs'
import { settleTackle, settleTripThrow } from './takedowns'
import type { CombatAim, CombatAttack, CombatCommand, Combatant, CombatContestSide, CombatFight, CombatHandler, CombatManeuver, CombatPlan, CombatSheet, CombatState } from './types'

// Way A (R3.2): a maneuver is declared and rolled as an ordinary melee attack,
// through the same split, Handle roll and named Defense. Once Quality is left
// (1 or more), the attacker rolls Strength and then the target does, each at
// or under current Strength, a success adding its tens digit. Impact is
// Quality left + the attacker's part - the target's part; at 1 or more the
// maneuver does what it does. Each side rolls on its own owner's turn (the GM
// for an NPC), and the target's owner commits the result, so a maneuver that
// changes the target's sheet is written by whoever may write it. Skills never
// touch these Strength rolls, and a failed one adds no Stress.

export const isManeuverAim = (aim: Pick<CombatAim, 'weaponItemId'> | null | undefined): boolean => aim?.weaponItemId === LUBEC_MANEUVER_ID

export const isManeuver = (attack: Pick<CombatAttack, 'frozen'>): boolean => Boolean(attack.frozen?.choice.maneuver)

/** A Disarm names one thing the target holds now; any other attack names none. */
export function requireAimItem(state: CombatState, aim: CombatAim) {
  const disarm = isManeuverAim(aim) && aim.attackId === 'disarm'
  if (!disarm) {
    if (aim.targetItemId !== undefined) throw new Error('Only a Disarm names something the target holds.')
    return
  }
  const target = combatantOf(state, aim.targetKey)
  if (!aim.targetItemId) throw new Error(`Choose what to knock out of ${target.name}'s hands.`)
  if (!heldBy(target, aim.targetItemId)) throw new Error(`${target.name} is not holding that any more. Choose again.`)
}

export const heldBy = (combatant: Combatant, itemId: string) => combatant.held?.find((entry) => entry.itemId === itemId) ?? null

/** A Disarm whose named thing has left the target's hands since it was declared. */
export const disarmItemGone = (state: CombatState, aim: CombatAim): boolean => isDisarm(aim) && !heldBy(combatantOf(state, aim.targetKey), aim.targetItemId ?? '')

const isDisarm = (aim: CombatAim): boolean => isManeuverAim(aim) && aim.attackId === 'disarm'

/** One side's Strength: at or under it succeeds and adds the kept die's tens digit; two dice under a mode keep the better success. */
export function rollContest(strength: number, mode: CombatMode, entropy: CombatEntropy, purpose: string): CombatContestSide {
  const evaluate = (roll: number) => {
    const success = roll <= strength
    return { roll, strength, success, contribution: success ? tens(roll % 100) : 0 }
  }
  const rolled = rollWithMode(entropy, purpose, mode.mode, evaluate, successThenHigher)
  return { ...rolled.kept, ...modeRecord(mode, rolled.dice) }
}

type Side = 'attacker' | 'target'

const ROLE_WORDS: Readonly<Record<Side, string>> = { attacker: 'Strength', target: 'Strength to resist' }

/**
 * An NPC's roll in a maneuver, as the table may see it: who rolled what and what it did, with the die, the
 * number it was rolled under and its parts left for the GM's own log (R6.2).
 */
export function privateRollLog(log: CombatLog): CombatLog {
  const roll = log.roll!
  const extra = roll.extra ? { extra: roll.extra } : {}
  return { event: log.event, actor: log.actor, roll: { who: roll.who, what: roll.what, roll: '··', target: 'rolled by the GM', tone: roll.tone, result: roll.result, ...extra, secret: true }, detail: { event: log.event, roll } }
}

/** Whether this side of this attack is an NPC's maneuver roll, which the table sees only as what it did. */
export const isPrivateSide = (state: CombatState, attack: CombatAttack, key: string): boolean =>
  isManeuver(attack) && state.combatants.some((entry) => entry.key === key && entry.kind === 'npc')

/** The table's card for an NPC's side: what it added, never the die or the number. */
function publicContestRoll(who: string, side: Side, rolled: CombatContestSide): CombatRoll {
  const result = side === 'attacker' ? `Adds ${signed(rolled.contribution)}` : `Resists ${rolled.contribution ? `−${rolled.contribution}` : '0'}`
  return { who, what: ROLE_WORDS[side], roll: '··', target: 'rolled by the GM', tone: 'neutral', result, secret: true }
}

function contestRoll(who: string, side: Side, rolled: CombatContestSide, breakdown: Pick<CombatRoll, 'breakdown'>): CombatRoll {
  const result = rolled.success ? `${side === 'attacker' ? 'Adds' : 'Resists'} ${rolled.contribution}` : `${side === 'attacker' ? 'Adds' : 'Resists'} nothing`
  return { who, what: ROLE_WORDS[side], roll: pad(rolled.roll), target: `at or under ${rolled.strength}`, tone: rolled.success ? 'ok' : 'bad', result, ...rollDiceOf(rolled), ...breakdown }
}

/** The log entry for one side's roll: an NPC's goes to the table as its part only, with the dice in the GM's own log. */
function contestLog(combatant: Combatant, side: Side, rolled: CombatContestSide, breakdown: Pick<CombatRoll, 'breakdown'>): CombatLog {
  const event = side === 'attacker' ? `${combatant.name} rolled Strength.` : `${combatant.name} rolled Strength to resist.`
  const roll = contestRoll(combatant.name, side, rolled, breakdown)
  if (combatant.kind !== 'npc') return { event, actor: combatant.key, roll }
  return { event, actor: combatant.key, roll: publicContestRoll(combatant.name, side, rolled), detail: { event, roll } }
}

function sideRoll(record: CombatSheet, command: CombatCommand, round: number, entropy: CombatEntropy, purpose: string, fixed: LubecModeSource[]) {
  const context = { fightId: command.envelope.fightId, round }
  const strength = lubecCurrentValue(record.sheet, 'Strength', combatInputModifiers(record.sheet, context))!
  const mode = combatRollMode(record, { kind: 'maneuver-strength', stat: 'Strength' }, context, [...fixed, ...calledSources(command.payload)])
  return { rolled: rollContest(strength, mode, entropy, purpose), breakdown: valueBreakdownOf(record, 'Strength', strength, context) }
}

/**
 * Quality left after Defense. At 0 or less the maneuver stops before Strength (a hit at Quality 0 included);
 * otherwise the attacker rolls Strength next.
 */
export function toContest(state: CombatState, attack: CombatAttack, net: number): CombatState {
  if (net <= 0) return closeAttack(state, { ...attack, net, maneuver: { result: stoppedWords(state, attack, net) } }, 'stopped')
  return { ...state, attack: { ...attack, step: 'strength', net, maneuver: {} }, pendingActions: stepRequest(attack.attackerKey, 'strength') }
}

function stoppedWords(state: CombatState, attack: CombatAttack, net: number): string {
  const target = combatantOf(state, attack.aim!.targetKey).name
  return attack.defense?.success ? `${target}'s Defense took it to ${net}: stopped before Strength.` : `Quality ${net}: stopped before Strength.`
}

/** The attacker's Strength, on their own turn; the target then resists on theirs. Break Free has no resisting roll (R4.5). */
export function attackerContest(fight: CombatFight, attack: CombatAttack, record: CombatSheet, command: CombatCommand, entropy: CombatEntropy): CombatPlan {
  const attacker = combatantOf(fight.state, attack.attackerKey)
  const fixed = holdStrengthSources(fight.state, attacker.key, attack.frozen!.choice.maneuver)
  const { rolled, breakdown } = sideRoll(record, command, fight.state.round, entropy, 'maneuver-strength', fixed)
  const maneuver: CombatManeuver = { ...attack.maneuver, attacker: rolled }
  const rolledLog = contestLog(attacker, 'attacker', rolled, breakdown)
  if (attack.frozen!.choice.maneuver === 'breakFree') {
    const impact = attack.net! + rolled.contribution
    const settled = settleBreakFree(fight.state, { ...attack, maneuver, repair: null }, impact, entropy)
    const impactLog: CombatLog = { event: `Impact ${impact} = Quality ${attack.net} + ${rolled.contribution} Strength.`, actor: attacker.key }
    return { fight: { ...fight, state: settled.state }, items: [], logs: [rolledLog, impactLog, ...holdLog(settled.state), ...settled.logs] }
  }
  const state = { ...fight.state, attack: { ...attack, step: 'resist', maneuver, repair: null }, pendingActions: stepRequest(attack.aim!.targetKey, 'resist') }
  return { fight: { ...fight, state }, items: [], logs: [rolledLog] }
}

/** The closed maneuver's result as one log line, when it closed. */
function holdLog(state: CombatState): CombatLog[] {
  const closed = state.attack?.closed ? state.attack : null
  const result = closed?.maneuver?.result
  return closed && result ? [{ event: result, actor: closed.attackerKey }] : []
}

/** What the contest's Impact does, by maneuver: a Disarm moves gear, a takedown reads the Slam table (a Tackle after its grip), a Clinch, Pin / Mount or Tighten changes a hold. */
function settleContest(fight: CombatFight, attack: CombatAttack, record: CombatSheet, impact: number, entropy: CombatEntropy): Settled {
  const { state } = fight
  const kind = attack.frozen!.choice.maneuver
  if (kind === 'disarm') return settleDisarm(state, attack, record, impact)
  if (kind === 'tripThrow' || kind === 'tackle') {
    const taken = (kind === 'tackle' ? settleTackle : settleTripThrow)(fight, attack, impact, entropy)
    return { state: taken.fight.state, logs: taken.logs, sheets: [] }
  }
  const settled = kind === 'clinch' || kind === 'pinMount' ? settleNewHold(state, attack, impact) : settleTighten(state, attack, impact)
  return { state: settled.state, logs: [...holdLog(settled.state), ...settled.logs], sheets: [] }
}

type Settled = { state: CombatState; logs: CombatLog[]; sheets: NonNullable<CombatPlan['sheets']> }

/** The Floor record is written whole into the fight; a parsed field left undefined has no place in it. */
const storedRecord = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

/** The drop of the named thing while it is still in the target's hands; null once it has gone. */
function heldDropPlan(record: CombatSheet, itemId: string) {
  return lubecHeld(record.sheet.gear).some((held) => held.itemId === itemId) ? lubecDropPlan(record.sheet.gear, itemId) : null
}

/** "3 × Dart", "the Knife". */
const lostWords = (moved: { name: string; qty: number }): string => (moved.qty > 1 ? `${moved.qty} × ${moved.name}` : `the ${moved.name}`)

function heldName(state: CombatState, attack: CombatAttack, record: CombatSheet): string {
  const id = attack.aim!.targetItemId!
  return record.sheet.gear.items.find((item) => item.id === id)?.name ?? heldBy(combatantOf(state, attack.aim!.targetKey), id)?.name ?? 'thing'
}

/**
 * Disarm at Impact 1 or more: the exact thing named, its whole stack, leaves the target's hands for the Floor.
 * It is checked in the hands as the result commits: something moved or replaced since is never taken in its place.
 */
function settleDisarm(state: CombatState, attack: CombatAttack, record: CombatSheet, impact: number): Settled {
  const target = combatantOf(state, attack.aim!.targetKey)
  const name = heldName(state, attack, record)
  const done = (result: string, outcome: 'succeeded' | 'failed', extra: Partial<CombatManeuver> = {}) =>
    closeAttack(state, { ...attack, maneuver: { ...attack.maneuver, impact, result, ...extra } }, outcome)
  if (impact < 1) return { state: done(`${target.name} keeps hold of the ${name}.`, 'failed'), logs: [], sheets: [] }
  const itemId = attack.aim!.targetItemId!
  const plan = heldDropPlan(record, itemId)
  if (!plan) return { state: done(`The ${name} is no longer in ${target.name}'s hands: nothing was knocked loose.`, 'failed'), logs: [], sheets: [] }
  const floor = [...state.floor, storedRecord(lubecDetachedItem(plan.item as LubecItem, record.sheet.gear.supplies))]
  assertLubecItemOwnership([...floor, ...(state.attack?.detached ?? [])].map((entry) => entry.item))
  const moved = { itemId, name: plan.item.name, qty: plan.item.qty ?? 1 }
  const result = `${target.name} lost ${lostWords(moved)} to the Floor.`
  return {
    state: { ...done(result, 'succeeded', { moved }), floor },
    logs: [{ event: `Disarmed: ${result}`, actor: attack.attackerKey }],
    sheets: [{ selection: { kind: target.kind, sheetId: target.sheetId }, gear: plan.gear }],
  }
}

/** "Impact 2 = Quality 3 + 2 Strength − 3 resistance." */
const impactWords = (net: number, maneuver: CombatManeuver, impact: number): string =>
  `Impact ${impact} = Quality ${net} + ${maneuver.attacker!.contribution} Strength − ${maneuver.target?.contribution ?? 0} resistance.`

/** The target's Strength, and the result: who may write the target's sheet is who commits it. */
const resist: CombatHandler = (command, records, authority, entropy) => {
  const fight = requireLiveContext(command, records, authority)
  const attack = attackAt(fight.state, command, 'resist', defenderOf)
  const target = combatantOf(fight.state, defenderOf(attack))
  const record = combatSheetOf(records, target)
  const repair = attackRepair(target, record)
  if (repair) return repairPlan(fight, attack, target, repair)
  requireDue(fight.state, target, record!)
  const side = combatSkipsStages(target) ? null : sideRoll(record!, command, fight.state.round, entropy, 'maneuver-resist', resistSources(attack))
  const maneuver: CombatManeuver = { ...attack.maneuver, ...resisted(side) }
  const impact = attack.net! + maneuver.attacker!.contribution - (side?.rolled.contribution ?? 0)
  const settled = settleContest(fight, { ...attack, maneuver, repair: null }, record!, impact, entropy)
  const impactLog: CombatLog = { event: impactWords(attack.net!, maneuver, impact), actor: attack.attackerKey }
  return { fight: { ...fight, state: settled.state }, items: [], logs: [resistLog(target, side), impactLog, ...settled.logs], sheets: settled.sheets }
}

type SideRoll = ReturnType<typeof sideRoll>

/** The target's side of the contest: what they rolled, or nothing for one who cannot resist. */
const resisted = (side: SideRoll | null): Pick<CombatManeuver, 'target' | 'targetIdle'> => (side ? { target: side.rolled } : { target: null, targetIdle: true })

function resistLog(target: Combatant, side: SideRoll | null): CombatLog {
  if (side) return contestLog(target, 'target', side.rolled, side.breakdown)
  return { event: `${target.name} is ${combatIncapacity(target)} and cannot resist.`, actor: target.key }
}

export const combatManeuverHandlers: Readonly<Record<string, CombatHandler>> = { resist }
