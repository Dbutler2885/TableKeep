import { combatOpponent, combatSheetOf } from './attackParty'
import { requireGm, requireLiveContext } from './context'
import { downByFight, isDown } from './grounded'
import { HANDS, holdWords, rowsAt } from './holdRows'
import { withChoke } from './holds'
import { combatHands } from './inputModifiers'
import { freeHands, pairOf } from './pairs'
import type { CombatHand, CombatHandler, CombatPair, CombatPairKind, CombatState } from './types'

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

/** A whole Hold Level from 1 to 99, or why not. */
function requireLevel(raw: unknown): number {
  const level = Number(raw)
  if (!Number.isSafeInteger(level) || level < 1 || level > 99) throw new Error('A Hold Level is a whole number from 1 to 99.')
  return level
}

/** Two opponents in the fight, neither Out nor in a hold already. */
function requireMembers(state: CombatState, holderKey: string, heldKey: string) {
  const holder = state.combatants.find((entry) => entry.key === holderKey)
  const held = state.combatants.find((entry) => entry.key === heldKey)
  if (!holder || !held) throw new Error('Both fighters in a hold must be in this fight.')
  if (holder.key === held.key) throw new Error('Nobody holds themselves.')
  for (const fighter of [holder, held]) if (fighter.outReason !== null) throw new Error(`${fighter.name} is Out.`)
  if (!combatOpponent(holder, held)) throw new Error(`${holder.name} and ${held.name} are on the same side.`)
  for (const fighter of [holder, held]) if (pairOf(state, fighter.key)) throw new Error(`${fighter.name} is already in a hold.`)
  return { holder, held }
}

/** The arms a started row pins: both, none, or the one the GM names. */
function startPins(pins: 0 | 1 | 2, pick: unknown): CombatHand[] {
  if (pins === 2) return [...HANDS]
  if (pins === 0) return []
  if (pick !== 'left' && pick !== 'right') throw new Error('Choose which arm the hold takes.')
  return [pick]
}

const startHold: CombatHandler = (command, records, authority, entropy) => {
  requireGm(authority)
  const fight = requireLiveContext(command, records, authority)
  const { state } = fight
  if (!canStartHold(state)) throw new Error(state.phase === 'before-initiative' ? 'Finish the granted attack first.' : 'A fight starts in a hold only before initiative.')
  const { payload } = command
  const kind = payload.kind as CombatPairKind
  if (!KINDS.includes(kind)) throw new Error('Choose a Clinch or a Ground hold.')
  const { holder, held } = requireMembers(state, String(payload.holderKey), String(payload.heldKey))
  const level = requireLevel(payload.level)
  const row = rowsAt(kind, level).find((entry) => entry.id === payload.row)
  if (!row) throw new Error(`That row is not one Hold Level ${level} reads.`)
  if (kind === 'clinch') for (const fighter of [holder, held]) if (isDown(fighter)) throw new Error(`${fighter.name} is down: a Clinch is between standing fighters.`)
  const sheet = combatSheetOf(records, holder)
  if (!sheet) throw new Error(`${holder.name}'s sheet is not readable.`)
  const free = freeHands(sheet.sheet.gear, combatHands(sheet.sheet, null))
  if (free.length < row.holderHands) throw new Error(`${row.label} takes ${row.holderHands === 2 ? 'both' : 'one'} of ${holder.name}'s hands, and ${holder.name} has ${free.length || 'none'} free.`)
  const made: CombatPair = {
    id: `pair-${command.envelope.id}`, kind, holderKey: holder.key, heldKey: held.key, level, row: row.id,
    holderHands: free.slice(0, row.holderHands), pinned: startPins(row.pins, payload.pin),
  }
  const pair = withChoke(null, made, state.round, entropy)
  // On the ground both start down, as a Tackle leaves them.
  const placed = kind === 'ground' ? downByFight(downByFight(state, holder.key), held.key) : state
  const choke = pair.choke ? ` The choke is due at the end of round ${pair.choke.due} (d4 ${pair.choke.roll}).` : ''
  const words = kind === 'ground' ? `on top of ${held.name}` : `holding ${held.name}`
  return {
    fight: { ...fight, state: { ...placed, pairs: [...(placed.pairs ?? []), pair] } }, items: [],
    logs: [{ event: `The fight starts with ${holder.name} ${words}: ${holdWords(pair)}.${choke}`, actor: null }],
  }
}

export const combatStartHoldHandlers: Readonly<Record<string, CombatHandler>> = { startHold }
