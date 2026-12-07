import { combatSkipsStages } from './inputs'
import { lubecEffectiveHandle } from '../../../ruleSets/lubec/derivations'
import { freeze, readCombatAim, readingFor, requireAimPeople, requireDefenseLine, requireHoldAllows, readingOrNull } from './attackAim'
import { fullDefenseRefusal, pairOf } from './pairs'
import { clampHandle } from './attackMath'
import { attackRepair, combatantOf, combatSheetOf } from './attackParty'
import type { CombatLog } from './combatFeedback'
import type { CombatEntropy } from './commandEntropy'
import { requireGm, requireLiveContext } from './context'
import { requireDelivered } from './initiative'
import { withLostActions } from './stages'
import { combatantKey } from './inputs'
import { combatInputModifiers } from './inputModifiers'
import { requirePostureAllows, combatMayKick } from './posture'
import type { CombatCommand, Combatant, CombatDeclaration, CombatFight, CombatHandler, CombatRecords, CombatSheet, CombatState } from './types'

/** Run's settled cost: the engine records an empty declaration, with no attack and no Defense. */
export const RAN: CombatDeclaration = { ran: true, full: false, aim: null, frozen: null, total: 0, lines: [], sourceRevision: 0 }

/** Evasive Movement's settled cost, the same empty declaration: the Action is spent, so the evader skips Declare. */
export const EVADED: CombatDeclaration = { ...RAN, ran: false, evaded: true }

/** An empty declaration Movement settled for someone: no attack, no Defense, nothing of it to show as a split. */
export const settledEmpty = (declaration: CombatDeclaration): boolean => declaration.ran || declaration.evaded === true

/** Everyone fastest first. Rounds begin only once initiative has set the order. */
export const combatOrdered = (state: CombatState): Combatant[] => state.order!.map((key) => combatantOf(state, key))

/** Declare runs slowest first: whoever is still in the fight with nothing declared yet. */
export const combatDeclarers = (state: CombatState): Combatant[] =>
  combatOrdered(state).reverse().filter((entry) => entry.outReason === null && !combatSkipsStages(entry) && !entry.declaration)

/** Attack runs fastest first, for everyone in the fight whose declaration has an attack. */
export const combatAttackers = (state: CombatState): Combatant[] =>
  combatOrdered(state).filter((entry) => entry.outReason === null && !combatSkipsStages(entry) && entry.declaration?.aim && !entry.declaration.stopped)

const attackWords = (state: CombatState): string => {
  const names = combatAttackers(state).map((entry) => entry.name)
  return names.length ? `Fastest first: ${names.join(', then ')}.` : 'Nobody declared an attack.'
}

/** The current choice must be approved before the next declarer or Attack can begin. */
export function withDeclareRequests(unfilled: CombatState, entropy: CombatEntropy): { state: CombatState; logs: CombatLog[] } {
  // A lost Action Stage is a stopped declaration, recorded unasked.
  const state = withLostActions(unfilled)
  const next = combatDeclarers(state)[0]
  if (next) {
    const action = next.proposedDeclaration ? 'reviewDeclaration' : 'declare'
    return { state: { ...state, pendingActions: [{ combatantKey: next.key, action }] }, logs: [] }
  }
  const attack: CombatState = { ...state, phase: 'attack', stageInstanceId: entropy.id('stage', 1), pendingActions: [] }
  return { state: attack, logs: [{ event: `Round ${state.round}, Attack. ${attackWords(state)}`, actor: null }] }
}

function requireDeclarer(state: CombatState, command: CombatCommand): Combatant {
  if (state.phase !== 'declare') throw new Error('Declaring is not open.')
  const next = combatDeclarers(state)[0]
  if (!next) throw new Error('Nobody is waiting to declare.')
  if (next.key !== command.envelope.actorKey) throw new Error(`It is ${next.name}'s turn to declare.`)
  if (next.proposedDeclaration) throw new Error('Waiting for the GM to approve or reject this declaration.')
  return next
}

/** Every wound due by this round is on the sheet, and this transaction read that sheet at or after its delivery. */
export function requireDue(state: CombatState, declarer: Combatant, record: CombatSheet) {
  const due = state.woundOutbox.some((wound) => combatantKey(wound.target) === declarer.key && wound.effectiveRound <= state.round)
  if (due) throw new Error('Waiting for wounds to reach the sheet')
  requireDelivered(state, record)
  requireHoldsCurrent(state, [declarer.key])
}

/**
 * A hold reads its fighters' hands and condition, so a wound due to anyone in the hold these fighters are in reaches
 * the sheet, and may end the hold, before anyone acts on it (R5.2).
 */
export function requireHoldsCurrent(state: CombatState, keys: readonly string[]) {
  const members = new Set(keys.flatMap((key) => {
    const pair = pairOf(state, key)
    return pair ? [pair.holderKey, pair.heldKey] : []
  }))
  if (state.woundOutbox.some((wound) => members.has(combatantKey(wound.target)) && wound.effectiveRound <= state.round)) throw new Error('Waiting for wounds to reach the sheet')
}

function canonicalSheet(state: CombatState, declarer: Combatant, records: Parameters<CombatHandler>[1]): CombatSheet {
  const record = combatSheetOf(records, declarer)
  const repair = attackRepair(declarer, record)
  if (repair) throw new Error(repair)
  requireDue(state, declarer, record!)
  return record!
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0

/**
 * The pool Full Defense puts on its one line: the chosen weapon's attack Handle, as the window sums it, otherwise Handle
 * itself. Full Defense makes no attack, so a use the fighter cannot make now (no free hand, a hand that cannot grip) is
 * no refusal: the pool is Handle.
 */
function fullPool(fight: CombatFight, record: CombatSheet, raw: unknown, fightId: string): number {
  const { weaponItemId, attackId } = (raw ?? {}) as Record<string, unknown>
  const reading = isText(weaponItemId) && isText(attackId) ? readingOrNull(record, { targetKey: '', weaponItemId, attackId, defense: null }, fight, fightId, true) : null
  if (reading) return reading.total
  return clampHandle(lubecEffectiveHandle(record.sheet, combatInputModifiers(record.sheet, { fightId, round: fight.state.round }))!)
}

/** Full Defense: no attack, and the whole pool on one line naming one person. Its +10 belongs to the roll, not the pool. */
function fullDefense(fight: CombatFight, declarer: Combatant, record: CombatSheet, command: CombatCommand): CombatDeclaration {
  const against = command.payload.against
  if (!isText(against)) throw new Error('Full Defense names the one person you guard against.')
  requireDefenseLine(fight.state, declarer, against)
  const held = fullDefenseRefusal(fight.state, declarer)
  if (held) throw new Error(held)
  const total = fullPool(fight, record, command.payload.aim, command.envelope.fightId)
  return { ran: false, full: true, aim: null, frozen: null, total, lines: [{ against, amount: total }], sourceRevision: record.revision ?? 0 }
}

/** An attack and at most one named Defense line, split from the same pool in tens and frozen now. */
function attackDeclaration(fight: CombatFight, declarer: Combatant, record: CombatSheet, command: CombatCommand, records: CombatRecords): CombatDeclaration {
  const aim = readCombatAim(command.payload.aim)
  requireAimPeople(fight.state, declarer, aim)
  const context = { fightId: command.envelope.fightId, round: fight.state.round }
  const frozen = freeze(record, aim, readingFor(record, aim, fight, command.envelope.fightId, combatMayKick(records, fight.state, record.sheet, aim.targetKey, context)))
  requirePostureAllows(records, fight.state, declarer, aim.targetKey, frozen.choice, context)
  requireHoldAllows(fight.state, declarer, aim, frozen.choice, record, context)
  return { ran: false, full: false, aim, frozen, total: frozen.total, lines: aim.defense ? [aim.defense] : [], sourceRevision: frozen.sourceRevision }
}

const nameOf = (state: CombatState, key: string): string => combatantOf(state, key).name

/** "Slash at Roy", or a hold maneuver as the table says it: "Clinch Roy", "Break Free of Roy". */
const HOLD_USES: Readonly<Record<string, string>> = { clinch: 'Clinch', tackle: 'Tackle', tripThrow: 'Trip / Throw', pinMount: 'Pin / Mount', tighten: 'Tighten on', release: 'Release', breakFree: 'Break Free of' }
const usedOn = (choice: { name: string; maneuver?: string }, target: string): string =>
  (choice.maneuver && HOLD_USES[choice.maneuver] ? `${HOLD_USES[choice.maneuver]} ${target}` : `${choice.name} at ${target}`)

function declaredLog(state: CombatState, declarer: Combatant, declaration: CombatDeclaration): CombatLog {
  const line = declaration.lines[0]
  const defense = line ? `Defense ${line.amount} against ${nameOf(state, line.against)}` : 'no Defense'
  if (declaration.full) return { event: `${declarer.name} declared Full Defense, no attack: ${defense}.`, actor: declarer.key }
  const { aim, frozen } = declaration
  const use = usedOn(frozen!.choice, nameOf(state, aim!.targetKey))
  // Release rolls nothing (R4.6), so it has no attack number to name.
  if (frozen!.choice.maneuver === 'release') return { event: `${declarer.name} declared: ${use}, ${defense}.`, actor: declarer.key }
  const event = `${declarer.name} declared: ${use}, ATK ${frozen!.attack}, ${defense}.`
  // An NPC's maneuver numbers are the GM's (R6.2): the table hears what was declared, the GM's log keeps the attack number.
  if (declarer.kind !== 'npc' || !frozen!.choice.maneuver) return { event, actor: declarer.key }
  return { event: `${declarer.name} declared: ${use}, ${defense}.`, actor: declarer.key, detail: { event } }
}

/** The GM's NPC choice is final; player choices keep their turn while awaiting approval. */
const declare: CombatHandler = (command, records, authority, entropy) => {
  const fight = requireLiveContext(command, records, authority)
  const declarer = requireDeclarer(fight.state, command)
  const record = canonicalSheet(fight.state, declarer, records)
  const declaration = command.payload.full === true ? fullDefense(fight, declarer, record, command) : attackDeclaration(fight, declarer, record, command, records)
  if (declarer.kind === 'npc') {
    requireGm(authority)
    return finishDeclaration(fight, declarer, declaration, entropy)
  }
  const combatants = fight.state.combatants.map((entry) => (entry.key === declarer.key ? { ...entry, proposedDeclaration: declaration, declarationRejected: false } : entry))
  const next = withDeclareRequests({ ...fight.state, combatants, stageInstanceId: entropy.id('declaration-stage', 0) }, entropy)
  return { fight: { ...fight, state: next.state }, items: [], logs: [{ event: `${declarer.name} submitted a declaration for GM approval.`, actor: declarer.key }] }
}

function requireProposal(state: CombatState, command: CombatCommand): Combatant {
  if (state.phase !== 'declare') throw new Error('Declaring is not open.')
  if (typeof command.payload.approve !== 'boolean') throw new Error('Approve or reject the declaration.')
  const declarer = combatDeclarers(state)[0]
  if (!declarer?.proposedDeclaration || declarer.key !== command.payload.combatantKey) throw new Error('That declaration is not waiting for approval.')
  return declarer
}

/** Accept the chosen action or return it to its owner, then ask whoever the order still waits on. */
function finishDeclaration(fight: CombatFight, declarer: Combatant, declaration: CombatDeclaration | null, entropy: CombatEntropy) {
  const combatants = fight.state.combatants.map((entry) => (entry.key === declarer.key
    ? { ...entry, declaration, proposedDeclaration: null, declarationRejected: declaration === null }
    : entry))
  const next = withDeclareRequests({ ...fight.state, combatants, stageInstanceId: entropy.id('declaration-stage', 0) }, entropy)
  const log = declaration ? declaredLog(fight.state, declarer, declaration) : { event: `The GM rejected ${declarer.name}'s declaration. Choose again.`, actor: declarer.key }
  return { fight: { ...fight, state: next.state }, items: [], logs: [log, ...next.logs] }
}

/** Only GM approval advances a player's turn; rejection returns that same choice. */
const answerDeclaration: CombatHandler = (command, records, authority, entropy) => {
  requireGm(authority)
  const fight = requireLiveContext(command, records, authority)
  const declarer = requireProposal(fight.state, command)
  return finishDeclaration(fight, declarer, command.payload.approve ? declarer.proposedDeclaration! : null, entropy)
}

export const combatDeclareHandlers: Readonly<Record<string, CombatHandler>> = { declare, answerDeclaration }
