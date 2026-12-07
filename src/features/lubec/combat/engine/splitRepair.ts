import { lubecEffectiveHandle } from '../../../ruleSets/lubec/derivations'
import { readingOrNull } from './attackAim'
import { clampHandle } from './attackMath'
import { attackRepair, combatantOf, combatSheetOf } from './attackParty'
import type { CombatLog } from './combatFeedback'
import { requireLiveContext } from './context'
import { combatInputModifiers } from './inputModifiers'
import type { CombatAttack, Combatant, CombatDeclaration, CombatFight, CombatHandler, CombatSheet, CombatState } from './types'

// A declaration's numbers stay frozen while they still fit. When the sheet
// changes under them so that the Handle pool is now smaller than the attack
// and Defense declared from it, the declaration is repaired before its owner's
// next unresolved roll: before either part is used the owner chooses a legal
// Defense and the attack takes the rest; once one part is used it is locked
// and the other is what remains, or 0. The weapon, the use and the target stay;
// nothing is rerolled and there is no Check or penalty.

/** The split a repair waits on: whose it is, the pool now and before, and the Defense line it guards with. */
export type CombatSplitRepair = { combatantKey: string; pool: number; was: number; against: string; attackSpent: boolean; secret?: string }

/**
 * The Handle pool the declaration draws on now: the sum of the use it will roll, or Handle for Full Defense. Null when
 * that use cannot be read any more (its weapon has gone): the owner chooses again before rolling, so nothing is repaired yet.
 */
function poolNow(fight: CombatFight, combatant: Combatant, record: CombatSheet, fightId: string): number | null {
  const declaration = combatant.declaration!
  const aim = aimToRoll(fight.state, combatant.key) ?? declaration.aim
  // The right to kick was settled when the attack was declared; only the pool can change here.
  if (aim && !declaration.full) return readingOrNull(record, aim, fight, fightId, true)?.total ?? null
  return clampHandle(lubecEffectiveHandle(record.sheet, combatInputModifiers(record.sheet, { fightId, round: fight.state.round }))!)
}

/** The use this combatant's own open, unrolled attack will roll: what they declared, or what they chose again. */
const aimToRoll = (state: CombatState, key: string) => (state.attack?.attackerKey === key && !state.attack.roll ? state.attack.aim : null)

const lineOf = (declaration: CombatDeclaration) => declaration.lines[0] ?? null

/** Whether this combatant's own attack has been rolled this round. */
export const attackSpent = (state: CombatState, key: string): boolean =>
  (state.attacked ?? []).includes(key) && !(state.attack?.attackerKey === key && !state.attack.roll)

/** The declaration with a new split: Defense on its one line, the attack the rest of the pool, or a spent attack kept as it was. */
function withSplit(declaration: CombatDeclaration, pool: number, defense: number, spentAttack: number | null = null): CombatDeclaration {
  const line = lineOf(declaration)
  // A Defense of 0 is no line at all: nothing is left to guard with.
  const lines = line && defense > 0 ? [{ against: line.against, amount: defense }] : []
  const frozen = declaration.frozen ? { ...declaration.frozen, total: pool, attack: spentAttack ?? Math.max(0, pool - defense) } : null
  const aim = splitAim(declaration, defense)
  return { ...declaration, aim, total: pool, frozen, lines, repaired: true }
}

function splitAim(declaration: CombatDeclaration, defense: number): CombatDeclaration['aim'] {
  if (!declaration.aim) return null
  const aimDefense = declaration.aim.defense && defense > 0 ? { ...declaration.aim.defense, amount: defense } : null
  return { ...declaration.aim, defense: aimDefense }
}

type Broken = { declaration: CombatDeclaration; pool: number }
const repairable = (declaration: CombatDeclaration, round: number) => !declaration.ran && !declaration.evaded && !declaration.stopped && round >= 1

/** The declaration of `combatant` when its frozen split no longer fits the pool, with the pool now; null while it fits. */
function broken(fight: CombatFight, combatant: Combatant, record: CombatSheet | null, fightId: string): Broken | null {
  const declaration = combatant.declaration
  if (!record || !declaration) return null
  if (!repairable(declaration, fight.state.round)) return null
  const pool = poolNow(fight, combatant, record, fightId)
  return pool !== null && pool < declaration.total ? { declaration, pool } : null
}

/**
 * The repaired declaration when nothing is left to choose, or null when the owner must choose: Full Defense guards
 * with the whole new pool; with no Defense line the attack takes it all; with one part used, the other takes what is left.
 */
function automatic(state: CombatState, key: string, { declaration, pool }: Broken): CombatDeclaration | null {
  const line = lineOf(declaration)
  if (declaration.full) return withSplit(declaration, pool, pool)
  if (!line) return withSplit(declaration, pool, 0)
  const spentAttack = attackSpent(state, key)
  if (spentAttack) return withSplit(declaration, pool, Math.max(0, pool - declaration.frozen!.attack), declaration.frozen!.attack)
  if (declaration.defenseRolled) return withSplit(declaration, pool, line.amount, Math.max(0, pool - line.amount))
  return null
}

const replaced = (state: CombatState, key: string, declaration: CombatDeclaration): CombatState => ({
  ...state,
  combatants: state.combatants.map((entry) => (entry.key === key ? { ...entry, declaration } : entry)),
  attack: state.attack && state.attack.attackerKey === key && !state.attack.roll && declaration.frozen
    ? withRepairedSplit(state.attack, declaration)
    : state.attack,
})

/** The open attack takes the repaired numbers and Defense, and keeps the use it will roll, declared or chosen again. */
const withRepairedSplit = (attack: CombatAttack, declaration: CombatDeclaration): CombatAttack => ({
  ...attack,
  frozen: { ...attack.frozen!, total: declaration.frozen!.total, attack: declaration.frozen!.attack },
  aim: attack.aim ? { ...attack.aim, defense: declaration.aim?.defense ?? null } : declaration.aim,
})

/** Whether this combatant's Handle pool is the GM's: an NPC's declared maneuver keeps its numbers private (R6.2). */
export const poolIsPrivate = (combatant: Combatant): boolean =>
  combatant.kind === 'npc' && Boolean(combatant.declaration?.frozen?.choice.maneuver)

/** The table's line and, for a private pool, the GM's fuller one beside it: the table hears that it fell, never the numbers. */
function poolLog(combatant: Combatant, full: string, shared: string): CombatLog {
  return poolIsPrivate(combatant) ? { event: shared, actor: combatant.key, detail: { event: full } } : { event: full, actor: combatant.key }
}

function repairLog(combatant: Combatant, declaration: CombatDeclaration, was: number): CombatLog {
  const line = lineOf(declaration)
  const defense = line ? `Defense ${line.amount}` : 'no Defense'
  const attack = declaration.frozen ? `, ATK ${declaration.frozen.attack}` : ''
  const split = `the split is now ${defense}`
  return poolLog(combatant, `${combatant.name}'s Handle pool fell from ${was} to ${declaration.total}: ${split}${attack}.`, `${combatant.name}'s Handle pool fell: ${split}.`)
}

const chooseLog = (combatant: Combatant, was: number, pool: number): CombatLog =>
  poolLog(combatant, `${combatant.name}'s Handle pool fell from ${was} to ${pool}. They choose a new Defense before the next roll.`, `${combatant.name}'s Handle pool fell. They choose a new Defense before the next roll.`)

export type SplitCheck =
  | { kind: 'fits' }
  | { kind: 'repaired'; state: CombatState; log: CombatLog }
  | { kind: 'choose'; state: CombatState; log: CombatLog }

/**
 * Before `key`'s next unresolved roll: their split still fits, was repaired with nothing to choose, or now waits on the
 * owner's choice of Defense, with the attack held and the owner asked.
 */
export function checkSplit(fight: CombatFight, key: string, records: Parameters<CombatHandler>[1], fightId: string): SplitCheck {
  const combatant = combatantOf(fight.state, key)
  const record = combatSheetOf(records, combatant)
  if (attackRepair(combatant, record)) return { kind: 'fits' }
  const found = broken(fight, combatant, record, fightId)
  if (!found) return { kind: 'fits' }
  const was = found.declaration.total
  const done = automatic(fight.state, key, found)
  if (done) return { kind: 'repaired', state: replaced(fight.state, key, done), log: repairLog(combatant, done, was) }
  const splitRepair: CombatSplitRepair = { combatantKey: key, pool: found.pool, was, against: lineOf(found.declaration)!.against, attackSpent: false }
  const attack: CombatAttack = { ...fight.state.attack!, splitRepair }
  const state = { ...fight.state, attack, pendingActions: [{ combatantKey: key, action: 'repairSplit' as const }] }
  return { kind: 'choose', state, log: chooseLog(combatant, was, found.pool) }
}

/** A Defense amount the owner may choose: tens from 0, leaving at least 10 for the attack. */
function readDefense(raw: unknown, pool: number): number {
  if (!Number.isSafeInteger(raw) || (raw as number) < 0 || (raw as number) % 10 !== 0 || (raw as number) >= pool) {
    throw new Error(`Keep Defense in tens, below ${pool}, so the attack keeps some of the pool.`)
  }
  return raw as number
}

function requireSplitRepair(state: CombatState, actorKey: string | null): CombatSplitRepair {
  const repair = state.attack?.splitRepair
  if (!repair || repair.combatantKey !== actorKey) throw new Error('No split is waiting for that repair.')
  return repair
}

/** The owner (the GM for an NPC) chooses the new Defense; the attack takes the rest, and the held roll may go on. */
const repairSplit: CombatHandler = (command, records, authority) => {
  const fight = requireLiveContext(command, records, authority)
  const repair = requireSplitRepair(fight.state, command.envelope.actorKey)
  const combatant = combatantOf(fight.state, repair.combatantKey)
  const found = broken(fight, combatant, combatSheetOf(records, combatant), command.envelope.fightId)
  const pool = found?.pool ?? repair.pool
  const declaration = withSplit(combatant.declaration!, pool, readDefense(command.payload.defense, pool))
  const repaired = replaced(fight.state, combatant.key, declaration)
  const combatants = advanceRepairSequence(repaired, combatant.key)
  const attack = { ...repaired.attack!, splitRepair: null }
  const pendingActions = attack.step === 'aim'
    ? [{ combatantKey: attack.attackerKey, action: 'attack' as const }]
    : [{ combatantKey: combatant.key, action: 'defense' as const }]
  return { fight: { ...fight, state: { ...repaired, combatants, attack, pendingActions } }, items: [], logs: [repairLog(combatant, declaration, repair.was)] }
}

const advanceRepairSequence = (state: CombatState, key: string) =>
  state.combatants.map((entry) => (entry.key === key ? { ...entry, interactionSequence: entry.interactionSequence + 1 } : entry))

export const combatSplitRepairHandlers: Readonly<Record<string, CombatHandler>> = { repairSplit }
