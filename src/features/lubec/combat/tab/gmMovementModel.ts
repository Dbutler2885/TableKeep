import type { LubecCharacterSheet } from '../../../ruleSets/lubec/characterRecord'
import { LUBEC_FREE_MOVEMENT, type LubecMovementLimits } from '../../../ruleSets/lubec/movementLimits'
import { combatOrdered } from '../engine/declare'
import { holdMovementRefusal } from '../engine/pairs'
import type { Combatant, CombatMovement, CombatMovementChoice, CombatState } from '../engine/types'
import type { MovementPick } from './attackCommands'
import { combatFloorRows, type CombatFloorRow } from './combatFloorRows'
import { MOVEMENT_NAMES, pickupBlocked } from './movementModel'

// What the GM sees and chooses at Movement for the NPCs: every Pick up names
// its item and says when the NPC has no hand for it, as a player's Floor does,
// and two fighters reaching for one thing are told apart before anyone confirms.

export const PICKUP = 'pickup:'

/** One choice in an NPC's list; a blocked Pick up is shown, with why, but cannot be chosen. */
export type NpcOption = { value: string; label: string; blocked?: string }

type NpcFor = { state: CombatState; key: string; sheet: LubecCharacterSheet | null; down?: boolean; limits?: LubecMovementLimits }

/** "Pick up: Baseball bat", and "2 × Dart" for a stack, closed with the reason when no hand is free for it. */
function pickupOption(row: CombatFloorRow, { state, key, sheet }: NpcFor): NpcOption {
  const name = row.count > 1 ? `${row.count} × ${row.item.name}` : row.item.name
  const blocked = pickupBlocked(sheet, row, state, key)
  return { value: `${PICKUP}${row.recordIds[0]}`, label: `Pick up: ${name}${blocked ? ' (no free hand)' : ''}`, ...(blocked ? { blocked } : {}) }
}

function moveOptions(down: boolean, limits: LubecMovementLimits): NpcOption[] {
  const option = (value: string, label: string): NpcOption => ({ value, label })
  if (down) return [option('stay', 'Stay down'), ...(limits.stand ? [] : [option('stand', 'Stand')])]
  const moving = (['run', 'evade'] as const).filter((choice) => !limits[choice]).map((choice) => option(choice, MOVEMENT_NAMES[choice]))
  return [option('stay', MOVEMENT_NAMES.stay), ...moving]
}

/** The GM's choices for an NPC: a card or a hold that forbids a choice takes it off the list, and each Floor row is its own Pick up. */
export function npcOptions(npc: NpcFor): NpcOption[] {
  const { down = false, limits = LUBEC_FREE_MOVEMENT, state, key } = npc
  const allowed = (option: NpcOption) => !holdMovementRefusal(state, key, option.value as CombatMovementChoice)
  const pickups = combatFloorRows(state.floor).map((row) => pickupOption(row, npc))
  return [...moveOptions(down, limits), ...pickups, { value: 'leave', label: MOVEMENT_NAMES.leave }].filter((option) => option.value.startsWith(PICKUP) || allowed(option))
}

export const npcPick = (value: string): MovementPick =>
  (value.startsWith(PICKUP) ? { choice: 'pickup', pickup: { itemId: value.slice(PICKUP.length), qty: 1 } } : { choice: value as MovementPick['choice'], pickup: null })

export const movementValue = (movement: CombatMovement): string => (movement.pickup ? `${PICKUP}${movement.pickup.itemId}` : movement.choice)

const floorName = (state: CombatState, itemId: string): string => state.floor.find((entry) => entry.item.id === itemId)?.item.name ?? 'something'

/** What the GM sees of a player's choice: all of it, once it is in, a Pick up naming its item. */
export function playerBadge(state: CombatState, movement: CombatMovement | null | undefined): readonly [string, string] {
  if (!movement) return ['Choosing...', 'gray']
  if (movement.leave === 'asked') return ['Leave the fight (needs you)', 'pine']
  return [movement.pickup ? `Pick up: ${floorName(state, movement.pickup.itemId)}` : MOVEMENT_NAMES[movement.choice], 'pine']
}

/** Who reaches for which Floor record, in the order Movement settles them: what each has confirmed, else the GM's pick for an NPC still to confirm. */
function claims(state: CombatState, choices: Readonly<Record<string, string>>): Map<string, Combatant[]> {
  const byItem = new Map<string, Combatant[]>()
  for (const combatant of combatOrdered(state).filter((entry) => entry.outReason === null)) {
    const itemId = claimOf(combatant, choices)
    if (itemId) byItem.set(itemId, [...(byItem.get(itemId) ?? []), combatant])
  }
  return byItem
}

const pickedItem = (value: string | undefined): string | null => (value?.startsWith(PICKUP) ? value.slice(PICKUP.length) : null)

function claimOf(combatant: Combatant, choices: Readonly<Record<string, string>>): string | null {
  if (combatant.movement) return combatant.movement.pickup?.itemId ?? null
  return combatant.kind === 'npc' ? pickedItem(choices[combatant.key]) : null
}

const names = (list: readonly Combatant[]): string => list.map((entry) => entry.name).join(list.length > 2 ? ', ' : ' and ')

/** "Roy comes away empty-handed.": who gets the item, in initiative order, and who does not. */
function clashWords(reaching: readonly Combatant[], qty: number, item: string): string {
  const winners = reaching.slice(0, qty)
  const losers = reaching.slice(qty)
  const one = (list: readonly Combatant[], single: string, many: string) => (list.length === 1 ? single : many)
  const got = winners.length ? `${names(winners)} ${one(winners, 'is', 'are')} faster and ${one(winners, 'gets', 'get')} it; ` : ''
  return `${names(reaching)} ${reaching.length === 2 ? 'both' : 'all'} reach for the ${item}. ${got}${names(losers)} ${one(losers, 'comes', 'come')} away empty-handed.`
}

/**
 * "Wayne and Roy both reach for the Baseball bat. Wayne is faster and gets it; Roy comes away empty-handed.": each
 * Floor record more fighters reach for than it has, settled as Movement will settle it, in initiative order.
 */
export function pickupClashes(state: CombatState, choices: Readonly<Record<string, string>>): string[] {
  const qtyOf = (itemId: string) => state.floor.find((entry) => entry.item.id === itemId)?.item.qty ?? 0
  return [...claims(state, choices)].filter(([itemId, reaching]) => reaching.length > qtyOf(itemId)).map(([itemId, reaching]) => clashWords(reaching, qtyOf(itemId), floorName(state, itemId)))
}
