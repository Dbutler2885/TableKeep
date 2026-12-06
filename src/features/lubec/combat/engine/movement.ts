import type { CombatRoll } from './combatFeedback'
import { rollDiceOf, valueBreakdownOf } from './rollBreakdown'
import { combatSkipsStages, combatIncapacity } from './inputs'
import type { LubecItem } from '../../../ruleSets/lubec/gear/gearRecord'
import { lubecNoHandWhy, place } from '../../../ruleSets/lubec/gear/placement'
import { attackRepair, combatantOf, combatantsIn as inRound, combatSheetOf } from './attackParty'
import type { CombatPendingAction } from './combatFeedback'
import { requireGm, requireLiveContext } from './context'
import { downCards, rollStand } from './down'
import type { CombatEntropy } from './commandEntropy'
import { requireDue } from './declare'
import { movementLost, withLostStages, withLostMovements } from './stages'
import type { Combatant, CombatFight, CombatHandler, CombatMovement, CombatMovementChoice, CombatPickupClaim, CombatPlan, CombatRecords, CombatSheet, CombatState } from './types'
import { combatMovementLimits, type CombatInputRound } from './inputModifiers'
import { combatFighterHands, holdMovementRefusal } from './pairs'

const CHOICES: readonly CombatMovementChoice[] = ['stay', 'run', 'evade', 'pickup', 'leave', 'stand']

function requireChoosing(state: CombatState) {
  if (state.phase !== 'movement') throw new Error('Movement is not open.')
  if (state.movementComplete) throw new Error('Movement is set; the GM is settling it.')
}

function readChoice(raw: unknown): CombatMovementChoice {
  if (!CHOICES.includes(raw as CombatMovementChoice)) throw new Error('Choose Move or stay, Run, Evasive, Pick up or Leave the fight.')
  return raw as CombatMovementChoice
}

const claimQty = (qty: unknown, available: number): number | null =>
  (Number.isSafeInteger(qty) && (qty as number) >= 1 && (qty as number) <= available ? qty as number : null)

/** The exact Floor record a pickup claims, still there in that quantity. */
function readClaim(state: CombatState, raw: unknown): { claim: CombatPickupClaim; item: LubecItem } {
  const { itemId, qty } = (raw ?? {}) as Record<string, unknown>
  const record = state.floor.find((entry) => entry.item.id === itemId)
  const taken = record ? claimQty(qty, record.item.qty) : null
  if (taken === null) throw new Error('That item is no longer on the Floor.')
  return { claim: { itemId: record!.item.id, qty: taken }, item: { ...record!.item, qty: taken } as LubecItem }
}

/** A pickup needs a free hand for the item now; settlement checks the hands again. */
function requireFreeHand(state: CombatState, combatant: Combatant, records: CombatRecords, item: LubecItem) {
  const record = combatSheetOf(records, combatant)
  const repair = attackRepair(combatant, record)
  if (repair) throw new Error(repair)
  const placed = place(record!.sheet.gear, 'hands', item, null, combatFighterHands(state, combatant.key, record!.sheet, null))
  if (!placed.ok) throw new Error(`${combatant.name} has no free hand for the ${item.name}.${lubecNoHandWhy(placed.msg)}`)
}

/** A player's Leave waits for the GM; the GM's own choice for an NPC needs no answer. */
const leaveOf = (combatant: Combatant, choice: CombatMovementChoice): CombatMovement['leave'] => {
  if (choice !== 'leave') return null
  return combatant.kind === 'npc' ? 'confirmed' : 'asked'
}

const LIMITED_WORDS = { run: 'run', evade: 'move evasively', stand: 'stand' } as const

/** A current card that forbids Run, Evasive or Stand refuses it while that step lasts, before anything is rolled. */
function requireAllowed(combatant: Combatant, record: CombatSheet | null, choice: CombatMovementChoice, context: CombatInputRound) {
  if (!record || (choice !== 'run' && choice !== 'evade' && choice !== 'stand')) return
  const blocked = combatMovementLimits(record.sheet, context)[choice]
  if (blocked) throw new Error(`${combatant.name} cannot ${LIMITED_WORDS[choice]}: ${blocked}.`)
}

function requireCanChoose(state: CombatState, combatant: Combatant) {
  if (combatant.outReason !== null) throw new Error(`${combatant.name} is Out.`)
  if (combatSkipsStages(combatant)) throw new Error(`${combatant.name} is ${combatIncapacity(combatant)}: unresolved stages are skipped.`)
  if (combatant.movement) throw new Error(`${combatant.name} has already confirmed Movement.`)
  if (movementLost(state, combatant.key)) throw new Error(`${combatant.name}'s Movement Stage is lost.`)
}

/** Down by the fight, or by a Knocked down card on the sheet. */
const isKnockedDown = (combatant: Combatant, record: CombatSheet | null): boolean =>
  combatant.grounded === true || (record ? downCards(record.sheet, null).length > 0 : false)

/** The moves only someone on their feet can make. */
const UPRIGHT_MOVES: ReadonlySet<CombatMovementChoice> = new Set(['run', 'evade'])

function requireDownChoice(combatant: Combatant, record: CombatSheet | null, choice: CombatMovementChoice) {
  const down = isKnockedDown(combatant, record)
  if (down && UPRIGHT_MOVES.has(choice)) throw new Error(`${combatant.name} is knocked down: Stay down or Stand.`)
  if (choice === 'stand' && !down) throw new Error(`${combatant.name} is not knocked down.`)
}

function chosen(state: CombatState, combatant: Combatant, raw: Record<string, unknown>, records: CombatRecords, context: CombatInputRound): CombatMovement {
  requireCanChoose(state, combatant)
  const choice = readChoice(raw.choice)
  const record = combatSheetOf(records, combatant)
  requireDownChoice(combatant, record, choice)
  const held = holdMovementRefusal(state, combatant.key, choice)
  if (held) throw new Error(held)
  requireAllowed(combatant, record, choice, context)
  if (choice !== 'pickup') return { choice, pickup: null, leave: leaveOf(combatant, choice) }
  const { claim, item } = readClaim(state, raw.pickup)
  requireFreeHand(state, combatant, records, item)
  return { choice, pickup: claim, leave: null }
}

/** Who Movement still waits on: an unconfirmed choice, or a Leave the GM has not answered. */
function movementRequests(state: CombatState): CombatPendingAction[] {
  const choosing = inRound(state).filter((entry) => !entry.movement).map((entry) => ({ combatantKey: entry.key, action: 'movement' as const }))
  const asking = inRound(state).filter((entry) => entry.movement?.leave === 'asked').map((entry) => ({ combatantKey: entry.key, action: 'leave' as const }))
  return [...choosing, ...asking]
}

/** The requests that remain; with none, and someone still in the fight, the stage is complete and waits for the GM to settle it. */
export function withMovementRequests(state: CombatState): CombatState {
  // A lost Movement Stage is staying put, filled in unasked.
  const filled = withLostMovements(state)
  const pendingActions = movementRequests(filled)
  return { ...filled, pendingActions, movementComplete: pendingActions.length === 0 && inRound(filled).length > 0 }
}

function withMovement(fight: CombatFight, moved: ReadonlyMap<string, CombatMovement>): CombatFight {
  const combatants = fight.state.combatants.map((entry) => (moved.has(entry.key) ? { ...entry, movement: moved.get(entry.key)! } : entry))
  return { ...fight, state: withMovementRequests({ ...fight.state, combatants }) }
}

/** Roll a Stand and change its sheet in the same command receipt as the Movement choice. */
function finishMovements(fight: CombatFight, moved: Map<string, CombatMovement>, records: CombatRecords, fightId: string, entropy: CombatEntropy): CombatPlan {
  let state = fight.state
  const sheetEffects: NonNullable<CombatPlan['sheetEffects']> = []
  const logs: CombatPlan['logs'] = []
  for (const [key, movement] of moved) {
    const combatant = combatantOf(state, key)
    if (movement.choice !== 'stand') { logs.push(confirmedLog(combatant)); continue }
    const standing = finishStand(state, combatant, records, fightId, entropy)
    state = standing.state
    moved.set(key, { ...movement, stand: standing.stand })
    sheetEffects.push(...standing.sheetEffects)
    logs.push(standLog(combatant, standing.stand, standing.breakdown))
  }
  return { fight: withMovement({ ...fight, state }, moved), items: [], logs, sheetEffects }
}

type Standing = ReturnType<typeof rollStand>

/** A Stand ends a hold's grounding too, on either result (R8.2); the down cards go with the sheet change. */
function upFromTheGround(state: CombatState, key: string): CombatState {
  return { ...state, combatants: state.combatants.map((entry) => {
    if (entry.key !== key || !entry.grounded) return entry
    const rest = { ...entry }
    delete rest.grounded
    return rest
  }) }
}

function standLog(combatant: Combatant, stand: Standing, breakdown: Pick<CombatRoll, 'breakdown'>): CombatPlan['logs'][number] {
  return { event: `${combatant.name} ${stand.success ? 'stood, spending Movement only' : `stood after a failed Speed Check: Action + Defense lost, +${stand.stress} Stress`}.`, actor: combatant.key,
    roll: { who: combatant.name, what: 'Stand - Speed Check', roll: String(stand.result).padStart(2, '0'), target: `at or under ${stand.target}`, tone: stand.success ? 'ok' : 'bad', result: stand.success ? 'Standing' : 'Standing · Action + Defense lost', ...rollDiceOf(stand), ...breakdown } }
}

/** An eligible Stand always stands: the down cards go either way, and only a failure adds its Check Stress. */
function standSheetEffects(combatant: Combatant, down: ReturnType<typeof downCards>, stand: Standing): NonNullable<CombatPlan['sheetEffects']> {
  return [{ selection: { kind: combatant.kind, sheetId: combatant.sheetId }, removeEffects: down.map((card) => card.id), stressDelta: stand.stress }]
}

/** Resolve one Stand with its eligibility, lost Action and keyed sheet changes kept together; either result stands. */
function finishStand(state: CombatState, combatant: Combatant, records: CombatRecords, fightId: string, entropy: CombatEntropy) {
  const record = combatSheetOf(records, combatant)
  const repair = attackRepair(combatant, record)
  if (repair) throw new Error(repair)
  requireDue(state, combatant, record!)
  const context = { fightId, round: state.round }
  const down = downCards(record!.sheet, context)
  if (!down.length && !combatant.grounded) throw new Error(`${combatant.name} is not knocked down.`)
  const stand = rollStand(record!, context, entropy)
  const up = upFromTheGround(state, combatant.key)
  const next = stand.success ? up : withLostStages(up, combatant.key, { movement: [], action: [state.round] }, 'Failed Stand')
  return { state: next, stand, sheetEffects: standSheetEffects(combatant, down, stand), breakdown: valueBreakdownOf(record, 'Speed', stand.target, context) }
}

const confirmedLog = (combatant: Combatant) => ({ event: `${combatant.name} confirmed Movement.`, actor: combatant.key })

/** A player confirms their own combatant's choice; the GM may confirm it for an absent player. Others see only that it is in. */
const move: CombatHandler = (command, records, authority, entropy) => {
  const fight = requireLiveContext(command, records, authority)
  requireChoosing(fight.state)
  const combatant = combatantOf(fight.state, String(command.envelope.actorKey))
  const movement = chosen(fight.state, combatant, command.payload, records, { fightId: command.envelope.fightId, round: fight.state.round })
  return finishMovements(fight, new Map([[combatant.key, movement]]), records, command.envelope.fightId, entropy)
}

const npcsChoosing = (state: CombatState): Combatant[] => inRound(state).filter((entry) => entry.kind === 'npc' && !entry.movement)

/** The GM confirms every NPC's choice at once. */
const npcMovement: CombatHandler = (command, records, authority, entropy) => {
  requireGm(authority)
  const fight = requireLiveContext(command, records, authority)
  requireChoosing(fight.state)
  const npcs = npcsChoosing(fight.state)
  if (!npcs.length) throw new Error('No NPC is waiting to choose Movement.')
  const choices = (command.payload.choices ?? {}) as Record<string, Record<string, unknown>>
  const context = { fightId: command.envelope.fightId, round: fight.state.round }
  const moved = new Map(npcs.map((npc) => [npc.key, chosen(fight.state, npc, choices[npc.key] ?? {}, records, context)]))
  return finishMovements(fight, moved, records, command.envelope.fightId, entropy)
}

function asking(state: CombatState, key: unknown): Combatant {
  const combatant = combatantOf(state, String(key))
  if (combatant.movement?.leave !== 'asked') throw new Error(`${combatant.name} has not asked to Leave.`)
  return combatant
}

/** The GM confirms a Leave, which puts the player Out when the stage closes, or refuses it and the player chooses again. */
const answerLeave: CombatHandler = (command, records, authority): CombatPlan => {
  requireGm(authority)
  const fight = requireLiveContext(command, records, authority)
  requireChoosing(fight.state)
  const combatant = asking(fight.state, command.payload.combatantKey)
  const confirmed = command.payload.confirm === true
  const movement = confirmed ? { ...combatant.movement!, leave: 'confirmed' as const } : null
  const combatants = fight.state.combatants.map((entry) => (entry.key === combatant.key ? { ...entry, movement } : entry))
  const event = `The GM ${confirmed ? 'confirmed' : 'refused'} ${combatant.name}'s Leave.`
  return { fight: { ...fight, state: withMovementRequests({ ...fight.state, combatants }) }, items: [], logs: [{ event, actor: null }] }
}

export const combatMovementHandlers: Readonly<Record<string, CombatHandler>> = { move, npcMovement, answerLeave }
