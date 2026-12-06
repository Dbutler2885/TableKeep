import { combatOpponent, combatSheetOf } from './attackParty'
import { requireGm, requireLiveContext } from './context'
import { downByFight, isDown } from './grounded'
import { HANDS, holdWords, rowsAt, wholeHoldLevel, type CombatHoldRow } from './holdRows'
import { armOf, withChoke } from './holds'
import { combatHands } from './inputModifiers'
import { combatPairs, freeHands, pairOf } from './pairs'
import type { Combatant, CombatHand, CombatHandler, CombatPair, CombatPairKind, CombatState } from './types'

// The GM starts the fight with a hold already in place (R5.4), before initiative and before any Sneak Attack is
// granted: an established directed hold between two opponents, at a Hold Level and a row that level allows, held
// with hands the holder has free. Everything after reads it exactly as it would a hold made in a round.

const KINDS: readonly CombatPairKind[] = ['clinch', 'ground']

/** Whether the GM may start the fight in a hold now: before initiative, with no granted attack still open. */
export const canStartHold = (state: CombatState): boolean => state.phase === 'before-initiative' && !(state.attack && !state.attack.closed)

/** Who may be in a new hold: anyone in the fight, not Out, and not holding or held already. */
export const freeToHold = (state: CombatState) => state.combatants.filter((entry) => entry.outReason === null && !pairOf(state, entry.key))

/** Whether a starting hold is open now and two free opponents are left to be in it. */
export const startHoldOpen = (state: CombatState): boolean => {
  if (!canStartHold(state)) return false
  const free = freeToHold(state)
  return free.some((holder) => free.some((held) => combatOpponent(holder, held)))
}

/** Two opponents in the fight, neither Out nor in a hold already. */
function requireMembers(state: CombatState, holderKey: string, heldKey: string) {
  const { holder, held } = requireBoth(state, holderKey, heldKey)
  if (holder.key === held.key) throw new Error('Nobody holds themselves.')
  requireNone([holder, held], (fighter) => fighter.outReason !== null, 'is Out.')
  if (!combatOpponent(holder, held)) throw new Error(`${holder.name} and ${held.name} are on the same side.`)
  requireNone([holder, held], (fighter) => pairOf(state, fighter.key) !== null, 'is already in a hold.')
  return { holder, held }
}

function requireBoth(state: CombatState, holderKey: string, heldKey: string): { holder: Combatant; held: Combatant } {
  const holder = state.combatants.find((entry) => entry.key === holderKey)
  const held = state.combatants.find((entry) => entry.key === heldKey)
  if (!holder || !held) throw new Error('Both fighters in a hold must be in this fight.')
  return { holder, held }
}

/** Refuses the first fighter `is` holds for, holder first: "Wayne is Out." */
function requireNone(fighters: Combatant[], is: (fighter: Combatant) => boolean, words: string): void {
  const first = fighters.find(is)
  if (first) throw new Error(`${first.name} ${words}`)
}

/** The arms a started row pins: both, none, or the one the GM names. */
function startPins(pins: 0 | 1 | 2, pick: unknown): CombatHand[] {
  if (pins === 2) return [...HANDS]
  if (pins === 0) return []
  const arm = armOf(pick)
  if (!arm) throw new Error('Choose which arm the hold takes.')
  return [arm]
}

/** Before initiative, with no granted attack open, or why not. */
function requireStartOpen(state: CombatState): void {
  if (!canStartHold(state)) throw new Error(state.phase === 'before-initiative' ? 'Finish the granted attack first.' : 'A fight starts in a hold only before initiative.')
}

function requireKind(raw: unknown): CombatPairKind {
  if (!KINDS.includes(raw as CombatPairKind)) throw new Error('Choose a Clinch or a Ground hold.')
  return raw as CombatPairKind
}

function requireStartRow(kind: CombatPairKind, level: number, id: unknown): CombatHoldRow {
  const row = rowsAt(kind, level).find((entry) => entry.id === id)
  if (!row) throw new Error(`That row is not one Hold Level ${level} reads.`)
  return row
}

/** A Clinch is between standing fighters. */
function requireStanding(kind: CombatPairKind, fighters: Combatant[]): void {
  const down = kind === 'clinch' ? fighters.find(isDown) : undefined
  if (down) throw new Error(`${down.name} is down: a Clinch is between standing fighters.`)
}

/** The holder's free hands, enough for the row, or why not. */
function holdingHandsFor(records: Parameters<CombatHandler>[1], holder: Combatant, row: CombatHoldRow): CombatHand[] {
  const sheet = combatSheetOf(records, holder)
  if (!sheet) throw new Error(`${holder.name}'s sheet is not readable.`)
  const free = freeHands(sheet.sheet.gear, combatHands(sheet.sheet, null))
  if (free.length < row.holderHands) throw new Error(handsRefusal(row, holder, free))
  return free.slice(0, row.holderHands)
}

/** "Arm tied up takes one of Roy's hands, and Roy has none free." */
function handsRefusal(row: CombatHoldRow, holder: Combatant, free: CombatHand[]): string {
  const takes = row.holderHands === 2 ? 'both' : 'one'
  return `${row.label} takes ${takes} of ${holder.name}'s hands, and ${holder.name} has ${free.length || 'none'} free.`
}

/** The fight with the hold in it; on the ground both start down, as a Tackle leaves them. */
function startedState(state: CombatState, pair: CombatPair): CombatState {
  const placed = pair.kind === 'ground' ? downByFight(downByFight(state, pair.holderKey), pair.heldKey) : state
  return { ...placed, pairs: [...combatPairs(placed), pair] }
}

/** "The fight starts with Roy on top of Wayne: Ground 6 · Chokehold. The choke is due at the end of round 2 (d4 2)." */
function startWords(pair: CombatPair, holder: Combatant, held: Combatant): string {
  const choke = pair.choke ? ` The choke is due at the end of round ${pair.choke.due} (d4 ${pair.choke.roll}).` : ''
  const words = pair.kind === 'ground' ? `on top of ${held.name}` : `holding ${held.name}`
  return `The fight starts with ${holder.name} ${words}: ${holdWords(pair)}.${choke}`
}

const startHold: CombatHandler = (command, records, authority, entropy) => {
  requireGm(authority)
  const fight = requireLiveContext(command, records, authority)
  const { state } = fight
  requireStartOpen(state)
  const { payload } = command
  const kind = requireKind(payload.kind)
  const { holder, held } = requireMembers(state, String(payload.holderKey), String(payload.heldKey))
  const level = wholeHoldLevel(Number(payload.level))
  const row = requireStartRow(kind, level, payload.row)
  requireStanding(kind, [holder, held])
  const made: CombatPair = {
    id: `pair-${command.envelope.id}`, kind, holderKey: holder.key, heldKey: held.key, level, row: row.id,
    holderHands: holdingHandsFor(records, holder, row), pinned: startPins(row.pins, payload.pin),
  }
  const pair = withChoke(null, made, state.round, entropy)
  return { fight: { ...fight, state: startedState(state, pair) }, items: [], logs: [{ event: startWords(pair, holder, held), actor: null }] }
}

export const combatStartHoldHandlers: Readonly<Record<string, CombatHandler>> = { startHold }
