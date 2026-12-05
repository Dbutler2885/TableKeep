import { combatFighterHands } from './pairs'
import { valueBreakdownOf } from './rollBreakdown'
import { lubecPlaceDetached, lubecTakeDetached, type LubecDetachedItem } from '../../../ruleSets/lubec/gear/detachedItems'
import { combatSheetOf } from './attackParty'
import type { CombatLog } from './combatFeedback'
import { requireGm, requireLiveContext } from './context'
import { combatOrdered, EVADED, RAN, withDeclareRequests } from './declare'
import type { CombatEntropy } from './commandEntropy'
import { evasionLog, rollEvasion } from './evasion'
import type { CombatCommand, Combatant, CombatEvasion, CombatHandler, CombatPlan, CombatRecords, CombatState } from './types'

type Settling = { floor: LubecDetachedItem[]; sheets: NonNullable<CombatPlan['sheets']>; logs: CombatLog[]; evasions: ReadonlyMap<string, CombatEvasion> }

const lost = (settling: Settling, claimant: Combatant, event: string): Settling =>
  ({ ...settling, logs: [...settling.logs, { event, actor: claimant.key }] })

/** One claim against the Floor and hands as they stand now: an earlier claimant may have taken it, and hands may have filled. */
function pickUp(settling: Settling, claimant: Combatant, item: string, records: CombatRecords, command: CombatCommand, state: CombatState): Settling {
  const claim = claimant.movement!.pickup!
  const record = combatSheetOf(records, claimant)
  if (!record) return lost(settling, claimant, `${claimant.name} could not pick up the ${item}: the sheet could not be read.`)
  const source = settling.floor.find((entry) => entry.item.id === claim.itemId)
  if (!source || source.item.qty < claim.qty) return lost(settling, claimant, `${claimant.name} reached for the ${item}, but someone faster took it.`)
  const itemCommand = { commandId: command.envelope.id, role: `pickup:${claimant.key}` }
  const taken = lubecTakeDetached(settling.floor, claim.itemId, claim.qty, itemCommand)
  const arrival = lubecPlaceDetached(record.sheet.gear, taken.detached, itemCommand, 'hands', combatFighterHands(state, claimant.key, record.sheet, { fightId: command.envelope.fightId, round: command.envelope.round }))
  if (!arrival.ok) return lost(settling, claimant, `${claimant.name} could not pick up the ${item}: no free hand.`)
  const sheets = [...settling.sheets, { selection: { kind: claimant.kind, sheetId: claimant.sheetId }, gear: arrival.gear }]
  return { ...settling, floor: taken.records, sheets, logs: [...settling.logs, { event: `${claimant.name} picked up the ${item}.`, actor: claimant.key }] }
}

const REVEALED: Readonly<Record<string, (name: string) => string>> = {
  stand: (name) => `${name} attempted to stand.`,
  stay: (name) => `${name} moved or stayed.`,
  run: (name) => `${name} ran.`,
  leave: (name) => `${name} left the fight.`,
}

/** An evader rolls Speed as their choice is revealed; the roll sets the penalty to ranged attacks at them this round. */
function evade(settling: Settling, combatant: Combatant, state: CombatState, records: CombatRecords, context: SettleContext): Settling {
  const record = combatSheetOf(records, combatant)
  const round = { fightId: context.command.envelope.fightId, round: state.round }
  const evasion = rollEvasion(combatant, record, round, context.entropy)
  const log = evasionLog(combatant, evasion, valueBreakdownOf(record, 'Speed', evasion.speed, round))
  return { ...settling, evasions: new Map(settling.evasions).set(combatant.key, evasion), logs: [...settling.logs, log] }
}

type SettleContext = { command: CombatCommand; entropy: CombatEntropy }

/** Each choice is revealed in initiative order; a pickup is settled against what is left when its turn comes. */
function settleOne(settling: Settling, combatant: Combatant, state: CombatState, records: CombatRecords, context: SettleContext): Settling {
  const { choice, pickup } = combatant.movement!
  const command = context.command
  if (choice === 'evade') return evade(settling, combatant, state, records, context)
  if (!pickup) return { ...settling, logs: [...settling.logs, { event: REVEALED[choice](combatant.name), actor: combatant.key }] }
  // A claim names a record that was on the Floor when it was confirmed, and nothing but settlement takes from the Floor during Movement.
  const item = state.floor.find((entry) => entry.item.id === pickup.itemId)!.item.name
  return pickUp(settling, combatant, item, records, command, state)
}

/** A confirmed Leave goes Out as the stage closes, and a runner's or an evader's empty declaration is recorded. */
function closed(combatant: Combatant): Combatant {
  if (combatant.outReason !== null) return combatant
  // Movement completes only once everyone still in the fight has confirmed a choice.
  const { leave, choice } = combatant.movement!
  if (leave === 'confirmed') return { ...combatant, outReason: 'left' }
  if (choice === 'run') return { ...combatant, declaration: RAN }
  return choice === 'evade' ? { ...combatant, declaration: EVADED } : combatant
}

/** An evader keeps their Speed roll on their Movement for the rest of the round. */
const withEvasion = (combatant: Combatant, evasion: CombatEvasion | undefined): Combatant =>
  (evasion ? { ...combatant, movement: { ...combatant.movement!, evasion } } : combatant)

function requireSettleable(state: CombatState) {
  if (state.phase !== 'movement' || !state.movementComplete) throw new Error('Movement is not ready to settle.')
}

const moversInOrder = (state: CombatState): Combatant[] => combatOrdered(state).filter((entry) => entry.outReason === null)

/** The GM's workspace settles Movement by itself once every choice is in: pickups, Leaves and Runs, then Declare begins. */
const settleMovement: CombatHandler = (command, records, authority, entropy) => {
  requireGm(authority)
  const fight = requireLiveContext(command, records, authority)
  requireSettleable(fight.state)
  const start: Settling = { floor: fight.state.floor, sheets: [], logs: [], evasions: new Map() }
  const settled = moversInOrder(fight.state).reduce((settling, combatant) => settleOne(settling, combatant, fight.state, records, { command, entropy }), start)
  const combatants = fight.state.combatants.map((entry) => withEvasion(closed(entry), settled.evasions.get(entry.key)))
  const declaring: CombatState = { ...fight.state, combatants, floor: settled.floor, phase: 'declare', stageInstanceId: entropy.id('stage', 0), movementComplete: false, lastAttack: null }
  const next = withDeclareRequests(declaring, entropy)
  return { fight: { ...fight, state: next.state }, items: [], logs: [...settled.logs, { event: `Round ${fight.state.round}, Declare. Slowest first.`, actor: null }, ...next.logs], sheets: settled.sheets }
}

export const combatMovementSettleHandlers: Readonly<Record<string, CombatHandler>> = { settleMovement }
