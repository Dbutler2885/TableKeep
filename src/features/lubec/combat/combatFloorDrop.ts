import type { CampaignScope } from '../../campaign/firestorePaths'
import type { LubecRecordRef } from '../../ruleSets/lubec/gear/containers'
import type { LubecItem } from '../../ruleSets/lubec/gear/gearRecord'
import type { LubecGearDrop } from '../gear/lubecGearDrop'
import { lubecFloorDroppedToast } from '../gear/moveLabels'
import { createCombatCommand } from './commandJournal'
import { gmEnvelope } from './combatEnvelopes'
import type { LubecLiveFight } from './combatWatch'
import type { Combatant, CombatEnvelope } from './engine/types'
import type { CombatSend } from './useLubecCombatSend'

// Where a Gear drop goes (R7.2): while the sheet is someone still in the live
// fight, onto that fight's Floor through the combat command, which takes it off
// the sheet in the same commit; otherwise the ordinary drop to the GM's Items.
// A drop that loses a race with End is refused by the fight, says so, and the
// next press finds no live fight and takes the ordinary path.

export type CombatFloorDropContext = {
  live: LubecLiveFight | null
  scope: CampaignScope
  send: CombatSend
  /** Sends the sheet's waiting save, so the fight reads the gear the player sees. */
  settle: () => Promise<void>
}

/** The combatant key the fight gives this sheet, or null for a record that is not a sheet. */
export function sheetCombatantKey(sheet: LubecRecordRef): string | null {
  if (sheet.kind === 'character') return `character:${sheet.characterId}`
  return sheet.kind === 'npc' ? `npc:${sheet.npcId}` : null
}

/** The live fight's combatant for this sheet, while they are still in it. */
function fighting(live: LubecLiveFight | null, sheet: LubecRecordRef) {
  const key = sheetCombatantKey(sheet)
  const combatant = live?.fight.state.combatants.find((entry) => entry.key === key)
  return combatant && combatant.outReason === null ? combatant : null
}

/** A free drop binds to the fight's current stage and the dropper, not to an attack step: it is not part of one. */
function dropEnvelope(scope: CampaignScope, id: string, live: LubecLiveFight, actorKey: string, interactionSequence: number): CombatEnvelope {
  return { ...gmEnvelope(scope, id, live), actorKey, interactionSequence }
}

const LATE = 'The fight changed before the drop reached it. Nothing changed; drop it again.'

/** The sheet's drop, sent to the live fight's Floor while the sheet is in it, otherwise as it was. */
export function combatFloorDrop(ordinary: LubecGearDrop, sheet: LubecRecordRef, context: CombatFloorDropContext): LubecGearDrop {
  if (!ordinary) return null
  return async (item: LubecItem) => {
    const { live } = context
    const dropper = fighting(live, sheet)
    if (!live || !dropper) return ordinary(item)
    return dropOnFloor(item, live, dropper, context)
  }
}

/** The drop as a combat command, from exactly where the sheet shows the thing. */
async function dropOnFloor(item: LubecItem, live: LubecLiveFight, dropper: Combatant, context: CombatFloorDropContext) {
  await context.settle()
  const seen = { carrier: item.carrier, pocket: item.pocket ?? null, slot: item.slot ?? null }
  const payload = { type: 'drop', itemId: item.id, seen }
  const key = JSON.stringify([live.id, live.fight.state.stageInstanceId, dropper.key, 'drop', item.id])
  const outcome = await context.send(key, () => createCombatCommand(dropEnvelope(context.scope, crypto.randomUUID(), live, dropper.key, dropper.interactionSequence), payload))
  if (outcome.ok) return { ok: true as const, said: lubecFloorDroppedToast(item) }
  return { ok: false as const, msg: refusalWords(outcome.reason) }
}

/** A fight that moved on under the drop says so plainly; any other refusal as the fight gave it. */
const refusalWords = (reason: string): string => (LATE_REASONS.has(reason) ? LATE : reason)

const LATE_REASONS: ReadonlySet<string> = new Set(['That fight stage is stale.', 'That fight is not live.'])
