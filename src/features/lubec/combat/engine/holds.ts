import { lubecDetachedItem } from '../../../ruleSets/lubec/gear/detachedItems'
import { lubecDropPlan } from '../../../ruleSets/lubec/gear/drop'
import type { LubecGear, LubecItem } from '../../../ruleSets/lubec/gear/gearRecord'
import { assertLubecItemOwnership } from '../../../ruleSets/lubec/gear/itemIdentity'
import { closeAttack, stepRequest } from './attackFlow'
import { attackAt, attackRepair, combatantOf, combatSheetOf } from './attackParty'
import type { CombatLog } from './combatFeedback'
import { requireGm, requireLiveContext } from './context'
import type { CombatEntropy } from './commandEntropy'
import { HANDS, holdRow, holdWords, levelFor, rowsAt, rowsOf, tierOf, type CombatHoldRow } from './holdRows'
import { combatHands, type CombatInputRound } from './inputModifiers'
import type { LubecCharacterSheet } from '../../../ruleSets/lubec/characterRecord'
import { downByFight } from './grounded'
import { combatPairs, droppableHands, freeHands, pairOf, withoutPairBetween } from './pairs'
import { landSlam, slamWords } from './slam'
import type { CombatAttack, CombatChoke, CombatFight, CombatGripMode, CombatHand, CombatHandler, CombatManeuver, CombatPair, CombatPairKind, CombatPlan, CombatSlam, CombatState } from './types'

// What a hold maneuver does once its rolls are in (R4.2, R4.4-R4.7). A new
// Clinch or Pin / Mount, and a Tighten or Break Free that lands in a row asking
// something of its holder, waits for the holder's grip: the row they take, any
// arm they pin, and any free drop the row's hands need (R2.3). A weaker row
// records the top of its band; a Tighten never lowers the hold. A Break Free
// that takes a Ground hold below 0 waits for Bottom to Escape or Reverse. A
// landed Tackle waits for the tackler's grip at its Slam's adjusted number, and
// its Slam row lands as the grip is taken. Everything else commits as the last
// roll lands.

/** One row the holder may take, the Hold Level it records, and what it needs dropped first (null: no usable hands for it). */
export type CombatGripOption = { row: string; label: string; level: number; pins: 0 | 1 | 2; drop: string[] | null }

type GripInput = { kind: CombatPairKind; mode: CombatGripMode; rolled: number; current: CombatPair | null; free: CombatHand[]; droppable: { hand: CombatHand; itemId: string }[] }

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

/** The rows a grip may take: a new hold or Reversal anything up to the rolled row; a Tighten nothing below its row; a step only the row now read. */
function gripRows({ kind, mode, rolled, current }: GripInput): readonly CombatHoldRow[] {
  if (mode === 'step') return rowsAt(kind, rolled)
  const top = tierOf(rowsAt(kind, rolled)[0])
  const floor = mode === 'tighten' && current ? tierOf(holdRow(current.row)) : 0
  return rowsOf(kind).filter((row) => tierOf(row) <= top && tierOf(row) >= floor)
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

/** A hold's own id, through any GM corrections, which replace it under a new suffix. */
const holdIdentity = (pair: CombatPair) => pair.id.split('~')[0]

/**
 * A choke's countdown across a change of hold (the spec's choke countdown): the same choke kept on keeps its due round,
 * a new one rolls d4 from this round, and a hold that does not choke has none. A Reversal is a new hold.
 */
export function chokeAfter(before: CombatPair | null, after: CombatPair, round: number, entropy: CombatEntropy | null): CombatChoke | null {
  if (!holdRow(after.row).choke) return null
  const kept = before && holdIdentity(before) === holdIdentity(after) && before.holderKey === after.holderKey && holdRow(before.row).choke && before.choke
  if (kept) return before.choke!
  if (!entropy) throw new Error('A new choke needs its d4.')
  const roll = entropy.die('choke', 4)
  return { started: round, due: round + roll, roll }
}

/** The pair with its choke countdown as `chokeAfter` reads it; a pair without one carries none. */
export function withChoke(before: CombatPair | null, after: CombatPair, round: number, entropy: CombatEntropy | null): CombatPair {
  const choke = chokeAfter(before, after, round, entropy)
  const rest = { ...after }
  delete rest.choke
  return choke ? { ...rest, choke } : rest
}

/** "Wayne's choke on Roy is on: it is due at the end of round 4 (d4 2)." */
export function chokeLogs(before: CombatPair | null, after: CombatPair | null, state: CombatState): CombatLog[] {
  const was = before?.choke ?? null
  const now = after?.choke ?? null
  if (now && now !== was) return [{ event: `${nameOf(state, after!.holderKey)}'s choke on ${nameOf(state, after!.heldKey)} is on: it is due at the end of round ${now.due} (d4 ${now.roll}).`, actor: after!.holderKey }]
  if (was && !now) return [{ event: `${nameOf(state, before!.holderKey)}'s choke on ${nameOf(state, before!.heldKey)} is off.`, actor: null }]
  return []
}

/** "Hold Level 2 → 5", or the new hold's level. */
const levelWords = (hold: NonNullable<CombatManeuver['hold']>): string =>
  (hold.before === undefined ? `Hold Level ${hold.level}` : `Hold Level ${hold.before} → ${hold.level}`)

/** Held in the hold a grip makes: the one who broke free in a step, otherwise the attack's target (for a Reversal, the old Top). */
function heldKeyOf(attack: CombatAttack, mode: CombatGripMode): string {
  return mode === 'step' ? attack.attackerKey : attack.aim!.targetKey
}

function withPair(state: CombatState, pair: CombatPair): CombatState {
  return { ...state, pairs: [...(state.pairs ?? []).filter((entry) => entry.id !== pair.id), pair] }
}

const withoutPair = (state: CombatState, pair: CombatPair): CombatState => ({ ...state, pairs: (state.pairs ?? []).filter((entry) => entry.id !== pair.id) })

/** The open attack waiting on its holder's grip, with what the grip settles. */
function gripStep(state: CombatState, attack: CombatAttack, level: number, holderKey: string, mode: CombatGripMode, impact: number, kind: CombatPairKind): CombatState {
  const maneuver: CombatManeuver = { ...attack.maneuver, impact, grip: { level, holderKey, mode, kind } }
  return { ...state, attack: { ...attack, step: 'grip', maneuver, repair: null }, pendingActions: stepRequest(holderKey, 'grip') }
}

function closeWith(state: CombatState, attack: CombatAttack, outcome: 'succeeded' | 'failed' | 'released', extra: Partial<CombatManeuver>): CombatState {
  return closeAttack(state, { ...attack, maneuver: { ...attack.maneuver, grip: null, ...extra } }, outcome)
}

/**
 * A Clinch's or Pin / Mount's Impact (R4.2, R4.4): at 1 or more the holder takes a grip at that level, a Pin / Mount on
 * the ground with no Slam; otherwise the target slips it.
 */
export function settleNewHold(state: CombatState, attack: CombatAttack, impact: number): { state: CombatState; logs: CombatLog[] } {
  const attacker = nameOf(state, attack.attackerKey)
  const target = nameOf(state, attack.aim!.targetKey)
  const kind: CombatPairKind = attack.frozen?.choice.maneuver === 'pinMount' ? 'ground' : 'clinch'
  if (impact < 1) {
    const result = kind === 'ground' ? `${target} squirms out from under ${attacker}.` : `${target} slips ${attacker}'s grab.`
    return { state: closeWith(state, attack, 'failed', { impact, result }), logs: [] }
  }
  return { state: gripStep(state, attack, impact, attack.attackerKey, 'new', impact, kind), logs: [] }
}

/**
 * A landed Tackle (R4.3): the tackler's grip comes next, offered up to the Slam's adjusted number, which is also the
 * Ground Hold Level it starts at; a weaker grip records a lower level and leaves the Slam row as it was read.
 */
export function tackleGripStep(state: CombatState, attack: CombatAttack, impact: number, slam: CombatSlam): CombatState {
  return gripStep(state, { ...attack, maneuver: { ...attack.maneuver, slam } }, slam.adjusted, attack.attackerKey, 'new', impact, 'ground')
}

const isTackle = (attack: CombatAttack): boolean => attack.frozen?.choice.maneuver === 'tackle'

/** A Tighten (R4.7): positive Impact adds to the Hold Level; nothing else changes the hold. A new row waits on the grip. */
export function settleTighten(state: CombatState, attack: CombatAttack, impact: number): { state: CombatState; logs: CombatLog[] } {
  const pair = pairOf(state, attack.attackerKey)!
  if (impact < 1) {
    const hold = { before: pair.level, level: pair.level, row: pair.row }
    return { state: closeWith(state, attack, 'failed', { impact, hold, result: `No tighter: ${holdWords(pair)} holds as it was.` }), logs: [] }
  }
  const level = pair.level + impact
  if (rowsAt(pair.kind, level).some((row) => row.id === pair.row)) {
    const hold = { before: pair.level, level, row: pair.row }
    const next = { ...pair, level }
    return { state: closeWith(withPair(state, next), attack, 'succeeded', { impact, hold, result: `${levelWords(hold)}, ${holdRow(pair.row).label}.` }), logs: [] }
  }
  return { state: gripStep(state, attack, level, attack.attackerKey, 'tighten', impact, pair.kind), logs: [] }
}

/** Whether a step down to this row asks the holder something: which C2, which arm, or a hand the row needs that the hold did not hold. */
const stepAsks = (pair: CombatPair, rows: readonly CombatHoldRow[], row: CombatHoldRow, same: boolean) =>
  (rows.length > 1 && !same) || (row.pins === 1 && pair.pinned.length !== 1) || row.holderHands > pair.holderHands.length

/**
 * Break Free (R4.5): Impact comes off the Hold Level. A Clinch ends at 0 or below and a Ground hold at exactly 0, both
 * fighters then Down and unheld. Below 0 on the ground Bottom chooses Escape or Reverse at the overshoot. Otherwise
 * the weaker row holds at once, keeping the holder's hands and pinned arm where the row still has them.
 */
export function settleBreakFree(state: CombatState, attack: CombatAttack, impact: number, entropy: CombatEntropy): { state: CombatState; logs: CombatLog[] } {
  const pair = pairOf(state, attack.attackerKey)!
  const held = nameOf(state, pair.heldKey)
  const holder = nameOf(state, pair.holderKey)
  const level = pair.level - impact
  if (level < 0 && pair.kind === 'ground') return { state: gripStep(state, attack, -level, pair.heldKey, 'reverse', impact, 'ground'), logs: [] }
  if (level <= 0) {
    const hold = { before: pair.level, level: 0, row: null, kind: pair.kind }
    const result = pair.kind === 'ground' ? `${held} escaped from under ${holder}: both are down, unheld.` : `${held} broke free of ${holder}.`
    return { state: closeWith(withoutPair(state, pair), attack, 'succeeded', { impact, hold, result }), logs: chokeLogs(pair, null, state) }
  }
  const rows = rowsAt(pair.kind, level)
  const same = rows.find((row) => row.id === pair.row)
  const row = same ?? rows[0]
  if (stepAsks(pair, rows, row, Boolean(same))) return { state: gripStep(state, attack, level, pair.holderKey, 'step', impact, pair.kind), logs: [] }
  const moved: CombatPair = { ...pair, level, row: row.id, holderHands: pair.holderHands.slice(0, row.holderHands), pinned: row.pins === 2 ? [...HANDS] : row.pins === 0 ? [] : pair.pinned }
  const next = withChoke(pair, moved, state.round, entropy)
  const hold = { before: pair.level, level, row: row.id }
  const result = `${levelWords(hold)}, ${row.label}. ${held} is still ${pair.kind === 'ground' ? 'pinned' : 'held'}.`
  return { state: closeWith(withPair(state, next), attack, 'succeeded', { impact, hold, result }), logs: chokeLogs(pair, next, state) }
}

/** Voluntary Release (R4.6): the holder's Action on their own turn; the hold ends, a Clinch standing and a Ground hold with both still down. */
export function releaseState(state: CombatState, attack: CombatAttack): { state: CombatState; logs: CombatLog[] } {
  const pair = pairOf(state, attack.attackerKey)!
  const words = `${nameOf(state, pair.holderKey)} let go of ${nameOf(state, pair.heldKey)}`
  const result = pair.kind === 'ground' ? `${words}: both are down, unheld.` : `${words}.`
  const hold = { before: pair.level, level: 0, row: null, kind: pair.kind }
  return { state: closeWith(withoutPair(state, pair), attack, 'released', { hold, result }), logs: [{ event: result, actor: attack.attackerKey }, ...chokeLogs(pair, null, state)] }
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
  const kind = gripKind(attack)
  // The hold this grip changes; a Reversal replaces Bottom's old hold with a new one of their own.
  const existing = mode === 'new' ? null : pairOf(state, holderKey)
  if (mode !== 'new' && !existing) throw new Error('That hold has ended.')
  const current = mode === 'reverse' ? null : existing
  const limits = combatHands(sheet, context)
  const free = freeHands(sheet.gear, limits)
  const options = gripOptions({ kind, mode, rolled: level, current, free, droppable: droppableHands(sheet.gear, limits) })
  // Escape: always Bottom's other branch of an overshoot, and the way out of a step down or a Tackle no hand can take (R2.3, R4.5).
  const escape = mode === 'reverse' || ((mode === 'step' || isTackle(attack)) && options.every((option) => option.drop === null))
  return { mode, kind, current, existing, limits, free, options, escape }
}

/** The kind of hold a grip makes: a Ground one for Pin / Mount and anything already on the ground. */
export const gripKind = (attack: CombatAttack): CombatPairKind => attack.maneuver?.grip?.kind ?? 'clinch'

/** What letting a grip go does: a Reversal's Escape, or a step down no hand can take. Both leave everyone where they are, unheld. */
function escaped(state: CombatState, attack: CombatAttack, pair: CombatPair, holderKey: string): CombatPlan['fight']['state'] {
  const mode = attack.maneuver!.grip!.mode
  const result = mode === 'reverse'
    ? `${nameOf(state, pair.heldKey)} escaped from under ${nameOf(state, pair.holderKey)}: both are down, unheld.`
    : `${nameOf(state, holderKey)} has no hand to keep the hold: ${pair.kind === 'ground' ? 'both are down, unheld' : `${nameOf(state, pair.heldKey)} is free`}.`
  const hold = { before: pair.level, level: 0, row: null, kind: pair.kind }
  return closeWith(withoutPair(state, pair), attack, 'succeeded', { hold, result, grip: attack.maneuver!.grip })
}

const sameItems = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id))

/** The holder's grip: the row, the arm, and any free drop its hands need, checked against the hands as they are now. */
/** "Wayne has Roy pinned: Ground 3 · Mounted (left arm trapped).", in the words of the grip's own move. */
function gripResult(state: CombatState, mode: CombatGripMode, pair: CombatPair, hold: NonNullable<CombatManeuver['hold']>): string {
  const holder = nameOf(state, pair.holderKey)
  const held = nameOf(state, pair.heldKey)
  if (mode === 'reverse') return `${holder} reversed onto ${held}: ${holdWords(pair)}.`
  if (mode !== 'new') return `${levelWords(hold)}: ${holdWords(pair)}.`
  return pair.kind === 'ground' ? `${holder} has ${held} pinned: ${holdWords(pair)}.` : `${holder} has ${held} in a Clinch: ${holdWords(pair)}.`
}

const grip: CombatHandler = (command, records, authority, entropy) => {
  const fight = requireLiveContext(command, records, authority)
  const attack = attackAt(fight.state, command, 'grip', holderOfGrip)
  const holder = combatantOf(fight.state, holderOfGrip(attack))
  const holderKey = holder.key
  const record = combatSheetOf(records, holder)
  const repair = attackRepair(holder, record)
  if (repair) throw new Error(repair)
  const { mode, kind, current, existing, limits, free, options, escape } = gripChoices(fight.state, attack, record!.sheet, { fightId: command.envelope.fightId, round: fight.state.round })
  if (command.payload.row === 'escape') {
    if (!escape) throw new Error('Choose one of the holds offered.')
    if (isTackle(attack)) return tackleLanding(fight, attack, null, [], entropy)
    const state = escaped(fight.state, attack, existing!, holderKey)
    return { fight: { ...fight, state } as CombatFight, items: [], logs: [{ event: state.attack!.maneuver!.result!, actor: holderKey }, ...chokeLogs(existing, null, fight.state)] }
  }
  const chosen = options.find((option) => option.row === command.payload.row)
  if (!chosen) throw new Error('Choose one of the holds offered.')
  if (chosen.drop === null) throw new Error(`${holder.name} has no usable hands for that hold.`)
  const asked = Array.isArray(command.payload.drop) ? command.payload.drop.map(String) : []
  if (!sameItems(asked, chosen.drop)) throw new Error('The hands changed. Choose the grip again.')
  const row = holdRow(chosen.row)
  const dropped = dropAll(fight.state, record!.sheet.gear, chosen.drop)
  const freed = freeHands(dropped.gear, limits).filter((hand) => !free.includes(hand))
  const made: CombatPair = {
    id: current?.id ?? `pair-${attack.id}`, kind, holderKey, heldKey: heldKeyOf(attack, mode), level: chosen.level, row: row.id,
    holderHands: holdingHands(row, current, free, freed), pinned: pinnedArms(row, current, command.payload.pin),
  }
  const pair = withChoke(current, made, fight.state.round, entropy)
  const hold = { ...(existing ? { before: existing.level } : {}), level: pair.level, row: pair.row }
  const dropLogs: CombatLog[] = dropped.names.map((name) => ({ event: `${holder.name} dropped the ${name} on the Floor, free, to take the hold.`, actor: holderKey }))
  if (isTackle(attack)) {
    const plan = tackleLanding({ ...fight, state: dropped.state } as CombatFight, attack, pair, dropLogs, entropy)
    return chosen.drop.length ? { ...plan, sheets: [{ selection: { kind: holder.kind, sheetId: holder.sheetId }, gear: dropped.gear }] } : plan
  }
  const result = gripResult(fight.state, mode, pair, hold)
  // A Reversal ends Bottom's old hold in the same commit; a Ground hold puts Top down with Bottom.
  const unpaired = mode === 'reverse' ? withoutPair(dropped.state, existing!) : dropped.state
  const placed = kind === 'ground' ? downByFight(unpaired, holderKey) : unpaired
  // The grip stays on the closed attack, so the table can still read which choice it was.
  const state = closeWith(withPair(placed, pair), attack, 'succeeded', { hold, result, grip: attack.maneuver!.grip })
  const plan: CombatPlan = { fight: { ...fight, state } as CombatFight, items: [], logs: [...dropLogs, { event: result, actor: holderKey }, ...chokeLogs(existing, pair, fight.state)] }
  return chosen.drop.length ? { ...plan, sheets: [{ selection: { kind: holder.kind, sheetId: holder.sheetId }, gear: dropped.gear }] } : plan
}

/**
 * A Tackle's grip taken (R4.3): any Clinch between the two gives way to the Ground hold, or to nothing when no hand
 * could take one, both go down, and the Slam row read at the Tackle's Impact lands on the target as a wound.
 */
function tackleLanding(fight: CombatFight, attack: CombatAttack, pair: CombatPair | null, dropLogs: CombatLog[], entropy: CombatEntropy): CombatPlan {
  const { holderKey } = attack.maneuver!.grip!
  const heldKey = attack.aim!.targetKey
  const slam = attack.maneuver!.slam!
  const unpaired = withoutPairBetween(fight.state, holderKey, heldKey)
  const down = downByFight(downByFight(pair ? withPair(unpaired, pair) : unpaired, holderKey), heldKey)
  const holder = nameOf(fight.state, holderKey)
  const held = nameOf(fight.state, heldKey)
  const hold = pair ? { level: pair.level, row: pair.row, kind: pair.kind } : { level: 0, row: null, kind: 'ground' as const }
  // The grip's words are the hold; the Slam has its own card and line.
  const result = pair ? `${holder} tackled ${held}: ${holdWords(pair)}.` : `${holder} took ${held} down with no hand to hold on: both are down, unheld.`
  const tackled: CombatAttack = { ...attack, repair: null, maneuver: { ...attack.maneuver, hold, grip: attack.maneuver!.grip } }
  const landed = landSlam({ ...fight, state: down }, tackled, slam, result, entropy)
  const logs: CombatLog[] = [...dropLogs, { event: result, actor: holderKey }, { event: `Taken down: ${slamWords(slam)}.`, actor: holderKey }, ...chokeLogs(null, pair, fight.state)]
  return { fight: landed, items: [], logs }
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
const adjustHold: CombatHandler = (command, records, authority, entropy) => {
  requireGm(authority)
  const fight = requireLiveContext(command, records, authority)
  const pair = combatPairs(fight.state).find((entry) => entry.id === command.payload.pairId)
  if (!pair) throw new Error('That hold has changed. Look at it again.')
  const busy = busyWith(fight.state, pair)
  if (busy) throw new Error(busy)
  const holder = nameOf(fight.state, pair.holderKey)
  const held = nameOf(fight.state, pair.heldKey)
  if (command.payload.release === true) {
    return { fight: { ...fight, state: withoutPair(fight.state, pair) }, items: [], logs: [{ event: `The GM released ${holder}'s hold on ${held}.`, actor: null }, ...chokeLogs(pair, null, fight.state)] }
  }
  const fixed = corrected(fight.state, pair, records, command)
  if (sameHold(pair, fixed)) throw new Error('That is the hold already.')
  const next = withChoke(pair, fixed, fight.state.round, entropy)
  const state = withPair(withoutPair(fight.state, pair), next)
  const logs = [{ event: `The GM corrected ${holder}'s hold on ${held}: ${holdWords(pair)} → ${holdWords(next)}.`, actor: null }, ...chokeLogs(pair, next, fight.state)]
  return { fight: { ...fight, state }, items: [], logs }
}

/**
 * Top's choice at Total lockdown, at the start of their own Action before its first roll, once a turn: the choke, with
 * both hands and no Attack, or one hand free. Choking again starts a fresh countdown; letting go of it ends the old one.
 */
const chokeMode: CombatHandler = (command, records, authority, entropy) => {
  const fight = requireLiveContext(command, records, authority)
  const attack = attackAt(fight.state, command, 'aim')
  const top = combatantOf(fight.state, attack.attackerKey)
  const pair = pairOf(fight.state, top.key)
  if (!pair || pair.kind !== 'ground' || pair.holderKey !== top.key || pair.level < 7) throw new Error(`${top.name} is not on top in Total lockdown.`)
  if (attack.chokeSwitched) throw new Error(`${top.name} has already chosen this turn.`)
  const choke = command.payload.choke === true
  const row = holdRow(choke ? 'G5c' : 'G5')
  if (pair.row === row.id) throw new Error(choke ? 'The choke is already on.' : 'The choke is already off.')
  if (choke && !attack.frozen!.choice.maneuver) throw new Error(`The choke takes both of ${top.name}'s hands: no Attack this turn. Choose again to choke.`)
  const record = combatSheetOf(records, top)
  const repair = attackRepair(top, record)
  if (repair) throw new Error(repair)
  const free = freeHands(record!.sheet.gear, combatHands(record!.sheet, { fightId: command.envelope.fightId, round: fight.state.round }))
  const holderHands = holdingHands(row, pair, free, [])
  if (holderHands.length < row.holderHands) throw new Error(`${top.name} needs both hands free to choke.`)
  const next = withChoke(pair, { ...pair, row: row.id, holderHands }, fight.state.round, entropy)
  const state = { ...withPair(fight.state, next), attack: { ...attack, chokeSwitched: true as const } }
  const event = choke ? `${top.name} puts the choke on ${nameOf(fight.state, pair.heldKey)}.` : `${top.name} lets the choke go and keeps a hand free.`
  return { fight: { ...fight, state }, items: [], logs: [{ event, actor: top.key }, ...chokeLogs(pair, next, fight.state)] }
}

export const combatHoldHandlers: Readonly<Record<string, CombatHandler>> = { grip, adjustHold, chokeMode }
