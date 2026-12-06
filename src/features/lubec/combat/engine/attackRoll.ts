import { combatSkipsStages } from './inputs'
import { sheetPayload } from '../../../character/characterStore/sheetIntentionEdits'
import { lubecSpendRound } from '../../../ruleSets/lubec/gear/attack'
import { lubecDetachFromGear, type LubecDetachedItem } from '../../../ruleSets/lubec/gear/detachedItems'
import type { LubecGear } from '../../../ruleSets/lubec/gear/gearRecord'
import type { LubecAttackChoice } from '../../../ruleSets/lubec/gear/weaponAttacks'
import { readCombatAim, repairPlan, requireHoldAllows } from './attackAim'
import { releaseState } from './holds'
import { combatFighterHands, freeHands, freshGrab, holdAttackSources, outsidePair, outsiderLineRefusal, shieldsHolder } from './pairs'
import { combatAttackResult, type CombatAttackResult } from './attackMath'
import { attackAt, attackRepair, combatantOf, combatOpponent, combatSheetOf, requireOpponent } from './attackParty'
import type { CombatLog, CombatRollBreakdown } from './combatFeedback'
import { rollDiceOf } from './rollBreakdown'
import type { LubecTargetPart } from '../../../ruleSets/lubec/valueParts'
import type { CombatEntropy } from './commandEntropy'
import { requireLiveContext } from './context'
import { requireDue, requireHoldsCurrent } from './declare'
import { closeAttack, stepRequest, toLocation } from './attackFlow'
import { declaredLine, isRoundAttack } from './roundAttacks'
import { declaredPostureRefusal, weaponInHand } from './chooseAgain'
import { evasionFor } from './evasion'
import { isPrivateSide, privateRollLog } from './maneuvers'
import { checkSplit } from './splitRepair'
import { isWipeoutMiss, wipedOut, wipeoutWords } from './takedowns'
import { betterAttack, calledSources, combatAttackActions, combatRollMode, combatTaskPenalty, modeRecord, rollWithMode } from './combatModes'
import type { CombatAttack, CombatCommand, Combatant, CombatEvasion, CombatFight, CombatFrozenAim, CombatHandler, CombatPlan, CombatSheet, CombatState } from './types'

type Spent = { gear: LubecGear | null; detached: LubecDetachedItem[] }

const SPEND_REFUSALS = { gone: 'That weapon is no longer in hand. Choose again.', 'not-in-hand': 'That weapon is no longer in hand. Choose again.', empty: 'No round is loaded. Choose again.' } as const

function fire(gear: LubecGear, weaponItemId: string): Spent {
  const spent = lubecSpendRound(gear, weaponItemId)
  if (!spent.ok) throw new Error(SPEND_REFUSALS[spent.why])
  return { gear: spent.gear, detached: [] }
}

/** The Roll's one cost: a thrown unit leaves the hand, a firearm spends its round, a blow up close spends nothing. */
function spend(gear: LubecGear, weaponItemId: string, choice: LubecAttackChoice, commandId: string): Spent {
  if (choice.firearm) return fire(gear, weaponItemId)
  if (!choice.ranged) return { gear: null, detached: [] }
  const thrown = lubecDetachFromGear(gear, weaponItemId, 1, { commandId, role: 'throw' })
  return { gear: thrown.gear, detached: [thrown.detached] }
}

function requireStillLegal(state: CombatState, record: CombatSheet, attack: CombatAttack, context: { fightId: string; round: number }) {
  if (!weaponInHand(record, attack.aim!, context)) throw new Error('That weapon is no longer in hand. Choose again.')
  if (freshGrab(state, attack.attackerKey, attack.frozen!.choice.maneuver)) requireHoldAllows(state, combatantOf(state, attack.attackerKey), attack.aim!, attack.frozen!.choice, record, context)
  const position = declaredPostureRefusal(state, attack, { sheets: [record] }, context)
  if (position) throw new Error(`${position} Choose again.`)
}

function requireAimed(attack: CombatAttack): CombatFrozenAim {
  if (!attack.aim || !attack.frozen) throw new Error('Pick a target, a weapon and an attack first.')
  return attack.frozen
}

function requireReady(attack: CombatAttack, raw: unknown): CombatFrozenAim {
  const frozen = requireAimed(attack)
  if (sheetPayload(readCombatAim(raw)) !== sheetPayload(attack.aim)) throw new Error('Your choices changed. Press Roll again.')
  if (frozen.choice.ranged && !attack.range) throw new Error('Waiting for the GM to declare the range.')
  return frozen
}

const pad = (value: number): string => String(value).padStart(2, '0')

function resultWords(result: CombatAttackResult): string {
  if (!result.hit) return 'Miss'
  return `Hit · Quality ${result.quality}${result.critical ? ' (critical)' : ''}`
}

/** What the roll card adds under the result: a thrown object leaving the hand, and the target's Evasive Movement. */
function rollExtra(attacker: Combatant, target: Combatant, frozen: CombatFrozenAim, evasion: CombatEvasion | null): string | null {
  const thrown = frozen.choice.ranged && !frozen.choice.firearm ? `${frozen.weaponName} thrown at ${target.name}; it has left ${attacker.name}'s hand.` : null
  const evaded = evasion ? `${target.name} is moving evasively: −${evasion.penalty} to hit.` : null
  return [thrown, evaded].filter(Boolean).join(' ') || null
}

type Rolled = { result: CombatAttackResult; evasion: CombatEvasion | null; breakdown: CombatRollBreakdown }

function rollLog(state: CombatState, attacker: Combatant, target: Combatant, frozen: CombatFrozenAim, { result, evasion, breakdown }: Rolled): CombatLog {
  const extra = rollExtra(attacker, target, frozen, evasion)
  return {
    event: `${attacker.name} attacked ${target.name}.`, actor: attacker.key,
    roll: {
      who: attacker.name, what: state.round === 0 ? 'Attack roll (before initiative)' : 'Attack roll',
      roll: pad(result.roll), target: `against ${result.attackNumber}`, tone: result.hit ? 'ok' : 'bad', result: resultWords(result),
      ...(extra ? { extra } : {}), ...rollDiceOf(result), breakdown,
    },
  }
}

const signedWords = (amount: number): string => (amount < 0 ? `${amount}` : `+${amount}`)

/** The attack number as Declare froze it: the Handle and skill read then, any cap, and the share split off for Defense. */
function frozenParts(frozen: CombatFrozenAim): LubecTargetPart[] {
  const bonus = frozen.skill?.bonus ?? 0
  return [
    { label: 'Handle at Declare', value: String(frozen.handle) },
    ...(frozen.skill ? [{ label: frozen.skill.name, value: signedWords(bonus) }] : []),
    ...(frozen.total < frozen.handle + bonus ? [{ label: 'Cap', value: `no higher than ${frozen.total}` }] : []),
    ...(frozen.attack < frozen.total ? [{ label: 'Kept for Defense', value: String(frozen.attack - frozen.total) }] : []),
  ]
}

/** What this roll changes on top: the GM's range, the target's Evasive Movement, and cards on this kind of attack. */
function rollParts(attack: CombatAttack, evasion: CombatEvasion | null, task: number): LubecTargetPart[] {
  const range = attack.range?.modifier ?? 0
  return [
    ...(range ? [{ label: 'Range', value: signedWords(range) }] : []),
    ...(evasion ? [{ label: 'Evasive Movement', value: `-${evasion.penalty}` }] : []),
    ...(task ? [{ label: 'Cards on this attack', value: signedWords(task) }] : []),
  ]
}

const spentOnce = (state: CombatState, key: string) =>
  state.combatants.map((entry) => (entry.key === key ? { ...entry, interactionSequence: entry.interactionSequence + 1 } : entry))

/**
 * Whether the target rolls Defense against this hit (the Roll has already refused a target who is Out): in a round
 * only on a declared line naming this attacker, so a runner, whose Run cost their Defense, and anyone guarding elsewhere take it undefended.
 */
const defends = (state: CombatState, attack: CombatAttack): boolean => !isRoundAttack(state, attack) || declaredLine(state, attack) !== null

/** Defense never answers a firearm, and a Holder has none against anyone outside the hold (R5.1). */
const skipsDefense = (state: CombatState, attack: CombatAttack): boolean =>
  attack.frozen!.choice.firearm === true || state.combatants.some((entry) => entry.key === attack.aim!.targetKey && combatSkipsStages(entry)) ||
  outsiderLineRefusal(state, attack.aim!.targetKey, attack.attackerKey) !== null || !defends(state, attack)

/**
 * Human Shield (R5.1): an outsider's kept miss with an ordinary strike at a Holder at Clinch 3 or more lands on Held
 * instead, when Held is someone this attacker may hit at all. A PC's miss never lands on another PC.
 */
function shieldedKey(state: CombatState, attack: CombatAttack): string | null {
  if (attack.frozen!.choice.maneuver) return null
  const pair = outsidePair(state, attack.attackerKey, attack.aim!.targetKey)
  if (!pair || pair.holderKey !== attack.aim!.targetKey || !shieldsHolder(pair)) return null
  return combatOpponent(combatantOf(state, attack.attackerKey), combatantOf(state, pair.heldKey)) ? pair.heldKey : null
}

/**
 * What follows the roll: a miss completes the attack and its object lands on the Floor; a hit asks the
 * target for Defense against melee and thrown attacks, and lands a firearm's hit, or a hit on a runner, at once.
 */
function rolledState(state: CombatState, attack: CombatAttack, result: CombatAttackResult, detached: LubecDetachedItem[], entropy: CombatEntropy): CombatState {
  const spent = { ...state, combatants: spentOnce(state, attack.attackerKey), ...reachSpent(state, attack) }
  const rolled = { ...attack, roll: result, detached, repair: null }
  if (!result.hit) {
    // A Tackle's missed double wipes the tackler out (R4.3).
    if (isWipeoutMiss(attack, result)) {
      const name = combatantOf(state, attack.attackerKey).name
      return closeAttack(wipedOut(spent, attack.attackerKey).state, { ...rolled, maneuver: { result: `${name} misses on a double. ${wipeoutWords(name)}`, wipeout: true } }, 'miss')
    }
    const heldKey = shieldedKey(state, attack)
    if (!heldKey) return closeAttack(spent, rolled, 'miss')
    // One hit at Quality 0 on Held, who defends with their own line against this attacker; no new roll.
    const shielded = { ...rolled, aim: { ...attack.aim!, targetKey: heldKey }, shield: { holderKey: attack.aim!.targetKey } }
    if (skipsDefense(state, shielded)) return toLocation(spent, shielded, 0, entropy)
    return { ...spent, attack: { ...shielded, step: 'defense' }, pendingActions: stepRequest(heldKey, 'defense') }
  }
  if (skipsDefense(state, attack)) return toLocation(spent, rolled, result.quality!, entropy)
  return { ...spent, attack: { ...rolled, step: 'defense' }, pendingActions: stepRequest(attack.aim!.targetKey, 'defense') }
}

/** The out-of-reach reminder is for the attacker's next melee attack at that target; rolling one uses it up. */
const isReachTarget = (entry: { attackerKey: string; targetKey: string }, attack: CombatAttack) =>
  entry.attackerKey === attack.attackerKey && entry.targetKey === attack.aim!.targetKey

function reachSpent(state: CombatState, attack: CombatAttack): Partial<CombatState> {
  if (!state.outOfReach?.length || attack.frozen!.choice.ranged) return {}
  return { outOfReach: state.outOfReach.filter((entry) => !isReachTarget(entry, attack)) }
}

function rollPlan(fight: CombatFight, attack: CombatAttack, record: CombatSheet, command: CombatCommand, entropy: CombatEntropy): CombatPlan {
  requireAble(fight.state, attack.attackerKey)
  const { state } = fight
  const frozen = attack.frozen!
  const attacker = combatantOf(state, attack.attackerKey)
  const target = requireOpponent(state, attacker, attack.aim!.targetKey)
  requireStillLegal(state, record, attack, { fightId: command.envelope.fightId, round: state.round })
  // Striking into a hold reads it: a wound still on its way to either fighter in it lands first.
  requireHoldsCurrent(state, [target.key])
  if (frozen.choice.maneuver === 'release') return releasePlan(fight, attack)
  const spent = spend(record.sheet.gear, attack.aim!.weaponItemId, frozen.choice, command.envelope.id)
  // A ranged attack at an evader takes the evasion penalty off the attack number, beside the GM's range.
  const evasion = evasionFor(state, target.key, frozen.choice)
  const context = { fightId: command.envelope.fightId, round: state.round }
  const actions = combatAttackActions(frozen.choice)
  // A task-only Handle penalty ("-20 Handle on ranged actions") comes off the attack number for an attack that is that action.
  const task = combatTaskPenalty(record, actions, context, 'Handle')
  const attackNumber = adjustedAttackNumber(attack, evasion) + task
  const free = freeHands(record.sheet.gear, combatFighterHands(state, attacker.key, record.sheet, context)).length
  const mode = combatRollMode(record, { kind: 'attack', stat: 'Handle', actions }, context, [...calledSources(command.payload), ...holdAttackSources(state, attacker.key, target.key, frozen.choice, free)])
  const rolled = rollWithMode(entropy, 'attack', mode.mode, (die) => combatAttackResult(die, attackNumber), betterAttack)
  const result: CombatAttackResult = { ...rolled.kept, ...modeRecord(mode, rolled.dice) }
  const log = rollLog(state, attacker, target, frozen, { result, evasion, breakdown: { name: 'Attack number', target: attackNumber, parts: [...frozenParts(frozen), ...rollParts(attack, evasion, task)] } })
  const next = rolledState(state, { ...attack, evasion }, result, spent.detached, entropy)
  return {
    fight: { ...fight, state: next }, items: [],
    logs: [isPrivateSide(state, attack, attacker.key) ? privateRollLog(log) : log, ...shieldLogs(state, next, attacker, target), ...wipeoutLogs(state, next, attacker.key)],
    sheets: spent.gear ? [{ selection: { kind: attacker.kind, sheetId: attacker.sheetId }, gear: spent.gear }] : [],
  }
}

/** An incapacitated combatant's attack is refused. */
function requireAble(state: CombatState, key: string): void {
  if (state.combatants.some((entry) => entry.key === key && combatSkipsStages(entry))) throw new Error('An incapacitated combatant cannot attack.')
}

/** A Tackle that wiped out: its line, then the tackler going down unheld. */
function wipeoutLogs(state: CombatState, next: CombatState, attackerKey: string): CombatLog[] {
  const maneuver = next.attack?.maneuver
  return maneuver?.wipeout ? [{ event: maneuver.result!, actor: attackerKey }, ...wipedOut(state, attackerKey).logs] : []
}

/** A miss at a Holder behind a Human Shield, landing on the one held. */
function shieldLogs(state: CombatState, next: CombatState, attacker: Combatant, target: Combatant): CombatLog[] {
  const attack = next.attack
  if (!attack?.shield) return []
  return [{ event: `Human Shield: ${attacker.name}'s miss at ${target.name} lands on ${combatantOf(state, attack.aim!.targetKey).name} at Quality 0.`, actor: attacker.key }]
}

/** Release takes no roll: the holder's Action on their turn ends the hold (R4.6). */
function releasePlan(fight: CombatFight, attack: CombatAttack): CombatPlan {
  const spent = { ...fight.state, combatants: spentOnce(fight.state, attack.attackerKey) }
  const released = releaseState(spent, attack)
  return { fight: { ...fight, state: released.state }, items: [], logs: released.logs }
}

const adjustedAttackNumber = (attack: CombatAttack, evasion: CombatEvasion | null) =>
  attack.frozen!.attack + (attack.range?.modifier ?? 0) - (evasion?.penalty ?? 0)

/** Roll once: check the sheet first, spend once, roll a shared d100 strictly under the attack, and persist the next step. */
const roll: CombatHandler = (command, records, authority, entropy) => {
  const fight = requireLiveContext(command, records, authority)
  const attack = attackAt(fight.state, command, 'aim')
  requireReady(attack, command.payload.aim)
  const attacker = combatantOf(fight.state, attack.attackerKey)
  const record = combatSheetOf(records, attacker)
  const repair = attackRepair(attacker, record)
  if (repair) return repairPlan(fight, attack, attacker, repair)
  // A wound that landed on the attacker this round must be on their sheet before they roll.
  requireDue(fight.state, attacker, record!)
  if (attack.splitRepair) throw new Error('Waiting for the split to be repaired.')
  if (!isRoundAttack(fight.state, attack)) return rollPlan(fight, attack, record!, command, entropy)
  // What has gone since Declare is a choice to make again, before the split is read from a weapon that may be out of use.
  requireStillLegal(fight.state, record!, attack, { fightId: command.envelope.fightId, round: fight.state.round })
  // A declared attack rolls only once its split still fits the pool, or has been split again.
  const split = checkSplit(fight, attacker.key, records, command.envelope.fightId)
  if (split.kind === 'choose') return { fight: { ...fight, state: split.state }, items: [], logs: [split.log] }
  if (split.kind === 'fits') return rollPlan(fight, attack, record!, command, entropy)
  const current = { ...fight, state: split.state }
  const plan = rollPlan(current, current.state.attack!, record!, command, entropy)
  return { ...plan, logs: [split.log, ...plan.logs] }
}

export const combatRollHandlers: Readonly<Record<string, CombatHandler>> = { roll }
