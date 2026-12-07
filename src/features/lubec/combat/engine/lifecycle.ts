import { lubecExportDetached } from '../../../ruleSets/lubec/gear/detachedItems'
import { assertLubecItemOwnership } from '../../../ruleSets/lubec/gear/itemIdentity'
import { combatEntropy } from './commandEntropy'
import { requireGm, requireLiveContext } from './context'
import { placeCombatFloor } from './floor'
import { combatantKey, combatHeldItems, combatSetupIssues, publicCombatant } from './inputs'
import { combatSummaryHandlers } from './summaries'
import { settleCombatAttack } from './settlement'
import { combatDeclareHandlers } from './declare'
import { combatInitiativeHandlers } from './initiative'
import { combatMovementHandlers } from './movement'
import { combatMovementSettleHandlers } from './movementSettle'
import { combatSneakAttackHandlers } from './sneakAttack'
import { combatChooseAgainHandlers } from './chooseAgain'
import { combatOutHandlers } from './outReturn'
import { combatResultsHandlers, withRoundFlow } from './roundAttacks'
import { combatSplitRepairHandlers } from './splitRepair'
import { combatFloorDropHandlers } from './floorDrop'
import { combatManeuverHandlers } from './maneuvers'
import { combatHoldHandlers } from './holds'
import { combatStartHoldHandlers } from './startHolds'
import { combatChokeSaveHandlers } from './chokeSaves'
import { settlePairs } from './pairs'
import { stoppedDeclarationLogs } from './stages'
import type { CombatWound } from '../woundTypes'
import type { Combatant, CombatCommand, CombatHandler, CombatPlan, CombatRecords, CombatState, StartPayload } from './types'

function requireStartInputs(payload: StartPayload, records: CombatRecords): void {
  if (payload.combatants.length === 0) throw new Error('Select at least one combatant.')
  const keys = payload.combatants.map(combatantKey)
  if (new Set(keys).size !== keys.length) throw new Error('A combatant was selected twice.')
  const issues = combatSetupIssues(payload.combatants, records.sheets, payload.requireBody ?? payload.dodgeball ?? false)
  if (issues.length) throw new Error(issues.join('\n'))
}

/** Marks the NPCs the GM put on the players' side; anyone else named there is refused. */
function withAllies(combatants: Combatant[], allies: readonly string[] = []): Combatant[] {
  const npcs = new Set(combatants.filter((combatant) => combatant.kind === 'npc').map((combatant) => combatant.key))
  if (allies.some((key) => !npcs.has(key))) throw new Error('Only an NPC in the fight can be on the players\' side.')
  return combatants.map((combatant) => (allies.includes(combatant.key) ? { ...combatant, ally: true } : combatant))
}

const start: CombatHandler = (command, records, authority, entropy) => {
  requireGm(authority)
  if (records.activeFightId !== null) throw new Error('A fight is already active.')
  if (records.fight) throw new Error('That prospective fight id already exists.')
  const payload = command.payload as StartPayload
  requireStartInputs(payload, records)
  const placed = placeCombatFloor(payload.floor, records.items, command.envelope.id)
  assertLubecItemOwnership(placed.floor.map((record) => record.item))
  const combatants = withAllies(records.sheets.map(publicCombatant), payload.allies)
  const state: CombatState = {
    round: 0, phase: 'before-initiative', stageInstanceId: entropy.id('stage', 0),
    combatants, floor: placed.floor, attack: null, woundOutbox: [], woundAcknowledgements: [],
  }
  const participantUserIds = [...new Set(combatants.filter((actor) => actor.kind === 'character').map((actor) => actor.ownerUserId))]
  return {
    fight: { status: 'live', participantUserIds, state },
    control: command.envelope.fightId, items: placed.writes, logs: [{ event: 'Combat started. Before initiative.', actor: null }],
  }
}

export { settleCombatAttack }

/**
 * Closing the fight, once: one identified closing change per combatant, which the delivery service turns into each
 * sheet's after-combat cards and ended rest-of-combat steps. End waits for them; a second close changes nothing.
 */
const close: CombatHandler = (command, records, authority) => {
  requireGm(authority)
  const fight = requireLiveContext(command, records, authority)
  // A triggered GC4 Body Save is resolved normally, before the fight's closing ticks can be written.
  const waiting = fight.state.chokeSaves?.[0]
  if (waiting) throw new Error(`${fight.state.combatants.find((entry) => entry.key === waiting.heldKey)?.name ?? 'Someone'}'s Body Save for the choke comes first.`)
  if (fight.state.closing) return { fight, items: [], logs: [] }
  const round = fight.state.round
  const closings: CombatWound[] = fight.state.combatants.map((entry) => ({
    kind: 'close', tickRound: round, id: `close:${entry.key}`, target: { kind: entry.kind, sheetId: entry.sheetId },
    originatingRound: round, effectiveRound: round + 1, traumaDelta: 0, stressDelta: 0,
  }))
  const state = { ...fight.state, closing: true, woundOutbox: [...fight.state.woundOutbox, ...closings] }
  return { fight: { ...fight, state }, items: [], logs: [{ event: 'Closing the fight: rest-of-combat effects end, and running countdowns become after-combat cards.', actor: null }] }
}

const end: CombatHandler = (command, records, authority) => {
  requireGm(authority)
  const fight = requireLiveContext(command, records, authority)
  if (!fight.state.closing) throw new Error('Close the fight before it ends.')
  if (fight.state.woundOutbox.length) throw new Error('Wounds must be delivered before combat can end.')
  const state = settleCombatAttack(fight.state)
  const exported = lubecExportDetached(state.floor, records.items)
  // Every hold ends with the fight (R5.3); the GM narrates any restraint that goes on outside Combat.
  return {
    fight: { ...fight, status: 'ended', state: { ...state, floor: exported.floor, pairs: [] } },
    control: null, items: exported.drops.map((value) => ({ id: value.id, value })),
    logs: [{ event: 'Combat ended. Floor returned to GM Items.', actor: null }],
  }
}

const place: CombatHandler = (command, records, authority) => {
  requireGm(authority)
  const fight = requireLiveContext(command, records, authority)
  const placed = placeCombatFloor(command.payload.floor as StartPayload['floor'], records.items, command.envelope.id)
  const floor = [...fight.state.floor, ...placed.floor]
  assertLubecItemOwnership([...floor, ...(fight.state.attack?.detached ?? [])].map((record) => record.item))
  return { fight: { ...fight, state: { ...fight.state, floor } }, items: placed.writes, logs: [{ event: 'Items placed on Floor.', actor: null }] }
}

const interrupt: CombatHandler = (command, records, authority) => {
  requireGm(authority)
  const fight = requireLiveContext(command, records, authority)
  const attacker = fight.state.combatants.find((actor) => actor.key === fight.state.attack?.attackerKey)
  if (!attacker?.outReason) throw new Error('The attacker has not gone Out.')
  return { fight: { ...fight, state: settleCombatAttack(fight.state) }, items: [], logs: [{ event: 'Attack interrupted: attacker Out.', actor: attacker.key }] }
}

export const combatLifecycleHandlers: Readonly<Record<string, CombatHandler>> = { start, close, end, place, interrupt, ...combatSummaryHandlers, ...combatSneakAttackHandlers, ...combatInitiativeHandlers, ...combatMovementHandlers, ...combatMovementSettleHandlers, ...combatDeclareHandlers, ...combatChooseAgainHandlers, ...combatOutHandlers, ...combatResultsHandlers, ...combatSplitRepairHandlers, ...combatFloorDropHandlers, ...combatManeuverHandlers, ...combatHoldHandlers, ...combatStartHoldHandlers, ...combatChokeSaveHandlers }

/** A command that changes what someone holds publishes their hands with it, so a Disarm never names what has gone. */
function withHeldPublished(plan: CombatPlan): CombatPlan {
  if (!plan.sheets?.length) return plan
  const held = new Map(plan.sheets.map((entry) => [combatantKey(entry.selection), combatHeldItems(entry.gear)]))
  const combatants = plan.fight.state.combatants.map((entry) => (held.has(entry.key) ? { ...entry, held: held.get(entry.key)! } : entry))
  return { ...plan, fight: { ...plan.fight, state: { ...plan.fight.state, combatants } } }
}

/** Every hold the fight no longer allows ends in the same command that changed it, before anyone acts on it (R5.2, R5.3). */
function withPairsSettled(plan: CombatPlan): CombatPlan {
  const settled = settlePairs(plan.fight.state)
  if (settled.state === plan.fight.state) return plan
  return { ...plan, fight: { ...plan.fight, state: settled.state }, logs: [...plan.logs, ...settled.logs] }
}

/** Says, in the log, whose standing declaration a loss stopped during this command (before the round can move on). */
function withStoppedSaid(before: CombatState | null | undefined, plan: CombatPlan): CombatPlan {
  const said = stoppedDeclarationLogs(before, plan.fight.state)
  return said.length ? { ...plan, logs: [...plan.logs, ...said] } : plan
}

export function planCombatCommand(command: CombatCommand, records: CombatRecords, authority: Parameters<CombatHandler>[2], handlers = combatLifecycleHandlers, entropy = combatEntropy(command)): CombatPlan {
  const handler = handlers[command.payload.type]
  if (!handler) throw new Error('Unknown combat command.')
  const planned = withPairsSettled(withHeldPublished(handler(command, records, authority, entropy)))
  return withRoundFlow(withStoppedSaid(records.fight?.state, planned), entropy)
}
