import { lubecDetachedItem } from '../../../ruleSets/lubec/gear/detachedItems'
import { lubecDropPlan } from '../../../ruleSets/lubec/gear/drop'
import type { LubecGear, LubecItem } from '../../../ruleSets/lubec/gear/gearRecord'
import { assertLubecItemOwnership } from '../../../ruleSets/lubec/gear/itemIdentity'
import { closeAttack, stepRequest } from './attackFlow'
import { attackAt, attackRepair, combatantOf, combatSheetOf } from './attackParty'
import type { CombatLog } from './combatFeedback'
import { requireGm, requireLiveContext } from './context'
import { CLINCH_ROWS, HANDS, holdRow, holdWords, levelFor, rowsAt, tierOf, type CombatHoldRow } from './holdRows'
import { combatHands, type CombatInputRound } from './inputModifiers'
import type { LubecCharacterSheet } from '../../../ruleSets/lubec/characterRecord'
import { combatPairs, droppableHands, freeHands, pairOf } from './pairs'
import type { CombatAttack, CombatFight, CombatGripMode, CombatHand, CombatHandler, CombatManeuver, CombatPair, CombatPlan, CombatState } from './types'

// What a hold maneuver does once its rolls are in (R4.2, R4.5-R4.7). A new
// Clinch, and a Tighten or Break Free that lands in a different row, waits for
// the holder's grip: the row they take, any arm they pin, and any free drop the
// row's hands need (R2.3). A weaker row records the top of its band; a Tighten
// never lowers the hold. Everything else commits as the last roll lands.

/** One row the holder may take, the Hold Level it records, and what it needs dropped first (null: no usable hands for it). */
export type CombatGripOption = { row: string; label: string; level: number; pins: 0 | 1 | 2; drop: string[] | null }

type GripInput = { mode: CombatGripMode; rolled: number; current: CombatPair | null; free: CombatHand[]; droppable: { hand: CombatHand; itemId: string }[] }

/** The fewest held things to drop, left hand first, that free `missing` more usable hands; null when none would. */
function dropsFor(missing: number, free: CombatHand[], droppable: GripInput['droppable']): string[] | null {
  if (missing <= 0) return []
  const items: string[] = []
  const freed = new Set<CombatHand>()
  for (const entry of droppable) {
    if (free.includes(entry.hand) || freed.size >= missing) continue
    if (!items.includes(entry.itemId)) items.push(entry.itemId)
    for (const other of droppable) if (other.itemId === entry.itemId) freed.add(other.hand)
  }
  return freed.size >= missing ? items : null
}

/** The rows a grip may take: a new hold anything up to the rolled row; a Tighten nothing below its row; a step only the row now read. */
function gripRows({ mode, rolled, current }: GripInput): readonly CombatHoldRow[] {
  if (mode === 'step') return rowsAt('clinch', rolled)
  const top = tierOf(rowsAt('clinch', rolled)[0])
  const floor = mode === 'tighten' && current ? tierOf(holdRow(current.row)) : 0
  return CLINCH_ROWS.filter((row) => tierOf(row) <= top && tierOf(row) >= floor)
}

function gripLevel(input: GripInput, row: CombatHoldRow): number {
  if (input.mode === 'step') return input.rolled
  const level = levelFor(row, input.rolled)
  return input.mode === 'tighten' && input.current ? Math.max(input.current.level, level) : level
}

export function gripOptions(input: GripInput): CombatGripOption[] {
  return gripRows(input).map((row) => ({
    row: row.id, label: row.label, level: gripLevel(input, row), pins: row.pins,
    drop: dropsFor(row.holderHands - input.free.length, input.free, input.droppable),
  }))
}

/** The holding hands: those already holding first, then free ones left first, then the ones a drop freed. */
function holdingHands(row: CombatHoldRow, current: CombatPair | null, free: CombatHand[], freed: CombatHand[]): CombatHand[] {
  const order = [...(current?.holderHands ?? []), ...HANDS].filter((hand, index, all) => all.indexOf(hand) === index)
  const available = [...order.filter((hand) => free.includes(hand)), ...freed]
  return available.slice(0, row.holderHands)
}

/** The arms a row pins: the same arm while the row stays C2a, the holder's pick on a new C2a, both from C3. */
function pinnedArms(row: CombatHoldRow, current: CombatPair | null, pick: unknown): CombatHand[] {
  if (row.pins === 2) return [...HANDS]
  if (row.pins === 0) return []
  if (current?.row === row.id && current.pinned.length === 1) return current.pinned
  if (pick !== 'left' && pick !== 'right') throw new Error('Choose which arm to tie up.')
  return [pick]
}

const nameOf = (state: CombatState, key: string) => combatantOf(state, key).name

/** "Hold Level 2 → 5", or the new hold's level. */
const levelWords = (hold: NonNullable<CombatManeuver['hold']>): string =>
  (hold.before === undefined ? `Hold Level ${hold.level}` : `Hold Level ${hold.before} → ${hold.level}`)

function heldKeyOf(attack: CombatAttack, mode: CombatGripMode): string {
  return mode === 'step' ? attack.attackerKey : attack.aim!.targetKey
}

function withPair(state: CombatState, pair: CombatPair): CombatState {
  return { ...state, pairs: [...(state.pairs ?? []).filter((entry) => entry.id !== pair.id), pair] }
}

const withoutPair = (state: CombatState, pair: CombatPair): CombatState => ({ ...state, pairs: (state.pairs ?? []).filter((entry) => entry.id !== pair.id) })

/** The open attack waiting on its holder's grip, with what the grip settles. */
function gripStep(state: CombatState, attack: CombatAttack, level: number, holderKey: string, mode: CombatGripMode, impact: number): CombatState {
  const maneuver: CombatManeuver = { ...attack.maneuver, impact, grip: { level, holderKey, mode } }
  return { ...state, attack: { ...attack, step: 'grip', maneuver, repair: null }, pendingActions: stepRequest(holderKey, 'grip') }
}

function closeWith(state: CombatState, attack: CombatAttack, outcome: 'succeeded' | 'failed' | 'released', extra: Partial<CombatManeuver>): CombatState {
  return closeAttack(state, { ...attack, maneuver: { ...attack.maneuver, grip: null, ...extra } }, outcome)
}

/** A Clinch's Impact (R4.2): at 1 or more the holder takes a grip at that level; otherwise the target slips it. */
export function settleClinch(state: CombatState, attack: CombatAttack, impact: number): { state: CombatState; logs: CombatLog[] } {
  const attacker = nameOf(state, attack.attackerKey)
  const target = nameOf(state, attack.aim!.targetKey)
  if (impact < 1) return { state: closeWith(state, attack, 'failed', { impact, result: `${target} slips ${attacker}'s grab.` }), logs: [] }
  return { state: gripStep(state, attack, impact, attack.attackerKey, 'new', impact), logs: [] }
}

/** A Tighten (R4.7): positive Impact adds to the Hold Level; nothing else changes the hold. A new row waits on the grip. */
export function settleTighten(state: CombatState, attack: CombatAttack, impact: number): { state: CombatState; logs: CombatLog[] } {
  const pair = pairOf(state, attack.attackerKey)!
  if (impact < 1) {
    const hold = { before: pair.level, level: pair.level, row: pair.row }
    return { state: closeWith(state, attack, 'failed', { impact, hold, result: `No tighter: ${holdWords(pair)} holds as it was.` }), logs: [] }
  }
  const level = pair.level + impact
  if (rowsAt('clinch', level).some((row) => row.id === pair.row)) {
    const hold = { before: pair.level, level, row: pair.row }
    const next = { ...pair, level }
    return { state: closeWith(withPair(state, next), attack, 'succeeded', { impact, hold, result: `${levelWords(hold)}, ${holdRow(pair.row).label}.` }), logs: [] }
  }
  return { state: gripStep(state, attack, level, attack.attackerKey, 'tighten', impact), logs: [] }
}

/**
 * Break Free (R4.5): Impact comes off the Hold Level. At 0 or below the Clinch ends; otherwise the weaker row holds at
 * once, keeping the holder's hands and pinned arm where the row still has them, and asking the holder only for a new C2.
 */
export function settleBreakFree(state: CombatState, attack: CombatAttack, impact: number): { state: CombatState; logs: CombatLog[] } {
  const pair = pairOf(state, attack.attackerKey)!
  const held = nameOf(state, pair.heldKey)
  const holder = nameOf(state, pair.holderKey)
  const level = pair.level - impact
  if (level <= 0) {
    const hold = { before: pair.level, level: 0, row: null }
    return { state: closeWith(withoutPair(state, pair), attack, 'succeeded', { impact, hold, result: `${held} broke free of ${holder}.` }), logs: [] }
  }
  const rows = rowsAt('clinch', level)
  const same = rows.find((row) => row.id === pair.row)
  if (rows.length > 1 && !same) return { state: gripStep(state, attack, level, pair.holderKey, 'step', impact), logs: [] }
  const row = same ?? rows[0]
  const next: CombatPair = { ...pair, level, row: row.id, holderHands: pair.holderHands.slice(0, row.holderHands), pinned: row.pins === 2 ? [...HANDS] : row.pins === 0 ? [] : pair.pinned }
  const hold = { before: pair.level, level, row: row.id }
  return { state: closeWith(withPair(state, next), attack, 'succeeded', { impact, hold, result: `${levelWords(hold)}, ${row.label}. ${held} is still held.` }), logs: [] }
}

/** Voluntary Release (R4.6): the holder's Action on their own turn; the hold ends and both fighters stand free. */
export function releaseState(state: CombatState, attack: CombatAttack): { state: CombatState; logs: CombatLog[] } {
  const pair = pairOf(state, attack.attackerKey)!
  const result = `${nameOf(state, pair.holderKey)} let go of ${nameOf(state, pair.heldKey)}.`
  const hold = { before: pair.level, level: 0, row: null }
  return { state: closeWith(withoutPair(state, pair), attack, 'released', { hold, result }), logs: [{ event: result, actor: attack.attackerKey }] }
}

/** The Floor record is written whole into the fight; a parsed field left undefined has no place in it. */
const storedRecord = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

/** Free drops to the Floor, in one commit with the grip they make room for (R2.3, R7.2). */
function dropAll(state: CombatState, gear: LubecGear, itemIds: readonly string[]): { state: CombatState; gear: LubecGear; names: string[] } {
  let current = gear
  const landed = []
  const names: string[] = []
  for (const itemId of itemIds) {
    const plan = lubecDropPlan(current, itemId)
    if (!plan) throw new Error('That is no longer in hand. Choose the grip again.')
    landed.push(storedRecord(lubecDetachedItem(plan.item as LubecItem, current.supplies)))
    names.push(plan.item.name)
    current = plan.gear
  }
  const floor = [...state.floor, ...landed]
  assertLubecItemOwnership([...floor, ...(state.attack?.detached ?? [])].map((entry) => entry.item))
  return { state: { ...state, floor }, gear: current, names }
}

const holderOfGrip = (attack: CombatAttack): string => attack.maneuver?.grip?.holderKey ?? ''

/**
 * What the holder's grip may take now, read from the hands on their sheet: the card offers these and the command
 * checks against them. A hold's own hands count as free, since the new grip replaces it.
 */
export function gripChoices(state: CombatState, attack: CombatAttack, sheet: LubecCharacterSheet, context: CombatInputRound) {
  const { level, holderKey, mode } = attack.maneuver!.grip!
  const current = mode === 'new' ? null : pairOf(state, holderKey)
  if (mode !== 'new' && !current) throw new Error('That hold has ended.')
  const limits = combatHands(sheet, context)
  const free = freeHands(sheet.gear, limits)
  return { mode, current, limits, free, options: gripOptions({ mode, rolled: level, current, free, droppable: droppableHands(sheet.gear, limits) }) }
}

const sameItems = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id))

/** The holder's grip: the row, the arm, and any free drop its hands need, checked against the hands as they are now. */
const grip: CombatHandler = (command, records, authority) => {
  const fight = requireLiveContext(command, records, authority)
  const attack = attackAt(fight.state, command, 'grip', holderOfGrip)
  const holder = combatantOf(fight.state, holderOfGrip(attack))
  const holderKey = holder.key
  const record = combatSheetOf(records, holder)
  const repair = attackRepair(holder, record)
  if (repair) throw new Error(repair)
  const { mode, current, limits, free, options } = gripChoices(fight.state, attack, record!.sheet, { fightId: command.envelope.fightId, round: fight.state.round })
  const chosen = options.find((option) => option.row === command.payload.row)
  if (!chosen) throw new Error('Choose one of the holds offered.')
  if (chosen.drop === null) throw new Error(`${holder.name} has no usable hands for that hold.`)
  const asked = Array.isArray(command.payload.drop) ? command.payload.drop.map(String) : []
  if (!sameItems(asked, chosen.drop)) throw new Error('The hands changed. Choose the grip again.')
  const row = holdRow(chosen.row)
  const dropped = dropAll(fight.state, record!.sheet.gear, chosen.drop)
  const freed = freeHands(dropped.gear, limits).filter((hand) => !free.includes(hand))
  const pair: CombatPair = {
    id: current?.id ?? `pair-${attack.id}`, kind: 'clinch', holderKey, heldKey: heldKeyOf(attack, mode), level: chosen.level, row: row.id,
    holderHands: holdingHands(row, current, free, freed), pinned: pinnedArms(row, current, command.payload.pin),
  }
  const hold = { ...(current ? { before: current.level } : {}), level: pair.level, row: pair.row }
  const held = nameOf(fight.state, pair.heldKey)
  const result = mode === 'new' ? `${holder.name} has ${held} in a Clinch: ${holdWords(pair)}.` : `${levelWords(hold)}: ${holdWords(pair)}.`
  // The grip stays on the closed attack, so the table can still read which choice it was.
  const state = closeWith(withPair(dropped.state, pair), attack, 'succeeded', { hold, result, grip: attack.maneuver!.grip })
  const dropLogs: CombatLog[] = dropped.names.map((name) => ({ event: `${holder.name} dropped the ${name} on the Floor, free, to take the hold.`, actor: holderKey }))
  const plan: CombatPlan = { fight: { ...fight, state } as CombatFight, items: [], logs: [...dropLogs, { event: result, actor: holderKey }] }
  return chosen.drop.length ? { ...plan, sheets: [{ selection: { kind: holder.kind, sheetId: holder.sheetId }, gear: dropped.gear }] } : plan
}

/** The hold maneuvers whose rolls read the hold their attacker is in. */
const ON_A_HOLD = new Set(['tighten', 'breakFree', 'release'])

/** Why the GM cannot correct this hold now: the open attack's next roll or grip still reads it. */
function busyWith(state: CombatState, pair: CombatPair): string | null {
  const attack = state.attack
  if (!attack || attack.closed || attack.step === 'aim') return null
  const members = [pair.holderKey, pair.heldKey]
  const grip = attack.maneuver?.grip
  const reads = (grip && grip.mode !== 'new' && members.includes(grip.holderKey)) || (ON_A_HOLD.has(attack.frozen?.choice.maneuver ?? '') && members.includes(attack.attackerKey))
  return reads ? `Finish ${nameOf(state, attack.attackerKey)}'s ${attack.frozen!.choice.name} first, then correct the hold.` : null
}

/** The replacement's id: the hold's own, with this correction's command id, so a correction of the one before it is stale. */
const replacementId = (pair: CombatPair, commandId: string) => `${pair.id.split('~')[0]}~${commandId}`

/** The corrected hold: the level and row the GM sets, the holder's hands and Held's pinned arms as that row has them. */
function corrected(state: CombatState, pair: CombatPair, records: Parameters<CombatHandler>[1], command: Parameters<CombatHandler>[0]): CombatPair {
  const { level, row: rowId, pin } = command.payload
  if (!Number.isSafeInteger(level) || (level as number) < 1 || (level as number) > 99) throw new Error('A Hold Level is a whole number from 1 to 99.')
  const row = rowsAt(pair.kind, level as number).find((entry) => entry.id === rowId)
  if (!row) throw new Error(`Choose a hold that Hold Level ${level} reads.`)
  const holder = combatantOf(state, pair.holderKey)
  const record = combatSheetOf(records, holder)
  if (!record) throw new Error(`${holder.name}'s sheet is not loaded.`)
  const free = freeHands(record.sheet.gear, combatHands(record.sheet, { fightId: command.envelope.fightId, round: state.round }))
  const hands = holdingHands(row, pair, free, [])
  if (hands.length < row.holderHands) throw new Error(`${holder.name} has no free ${row.holderHands === 2 ? 'hands' : 'hand'} for ${row.label}.`)
  // A C2a keeps its pinned arm unless the GM names the other one.
  const pinned: CombatHand[] = row.pins === 1 && (pin === 'left' || pin === 'right') ? [pin] : pinnedArms(row, pair, pin)
  return { ...pair, id: replacementId(pair, command.envelope.id), level: level as number, row: row.id, holderHands: hands, pinned }
}

const sameHold = (a: CombatPair, b: CombatPair) =>
  a.level === b.level && a.row === b.row && sameItems(a.holderHands, b.holderHands) && sameItems(a.pinned, b.pinned)

/**
 * The GM's Release / Adjust Hold (R1.3): changes only the current hold, named by its id, and its dependent state.
 * Settled dice, wounds and gear stay as they are; the restrictions the new hold sets are read from it from now on.
 */
const adjustHold: CombatHandler = (command, records, authority) => {
  requireGm(authority)
  const fight = requireLiveContext(command, records, authority)
  const pair = combatPairs(fight.state).find((entry) => entry.id === command.payload.pairId)
  if (!pair) throw new Error('That hold has changed. Look at it again.')
  const busy = busyWith(fight.state, pair)
  if (busy) throw new Error(busy)
  const holder = nameOf(fight.state, pair.holderKey)
  const held = nameOf(fight.state, pair.heldKey)
  if (command.payload.release === true) {
    return { fight: { ...fight, state: withoutPair(fight.state, pair) }, items: [], logs: [{ event: `The GM released ${holder}'s hold on ${held}.`, actor: null }] }
  }
  const next = corrected(fight.state, pair, records, command)
  if (sameHold(pair, next)) throw new Error('That is the hold already.')
  const state = withPair(withoutPair(fight.state, pair), next)
  return { fight: { ...fight, state }, items: [], logs: [{ event: `The GM corrected ${holder}'s hold on ${held}: ${holdWords(pair)} → ${holdWords(next)}.`, actor: null }] }
}

export const combatHoldHandlers: Readonly<Record<string, CombatHandler>> = { grip, adjustHold }
