import { lubecIsWhereSeen, LUBEC_STALE_MOVE, type LubecSeenPlace } from '../../../ruleSets/lubec/gear/containers'
import { lubecDetachedItem } from '../../../ruleSets/lubec/gear/detachedItems'
import { lubecDropPlan } from '../../../ruleSets/lubec/gear/drop'
import type { LubecItem } from '../../../ruleSets/lubec/gear/gearRecord'
import { assertLubecItemOwnership } from '../../../ruleSets/lubec/gear/itemIdentity'
import { combatantOf, combatSheetOf } from './attackParty'
import { requireLiveContext } from './context'
import type { CombatHandler } from './types'

// A free drop from Gear by someone in the live fight (R7.2): the thing leaves
// the sheet and lands on this fight's Floor in the one commit, and no Action
// is spent. Outside a live fight the Gear page keeps its ordinary drop to the
// GM's Items. A drop that loses a race with End is refused here, as the fight
// is no longer live, so the item stays on the sheet and is never on both.

/** The Floor record is written whole into the fight; a parsed field left undefined has no place in it. */
const storedRecord = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

const seenOf = (raw: unknown): LubecSeenPlace | undefined => (typeof raw === 'object' && raw !== null ? raw as LubecSeenPlace : undefined)

const drop: CombatHandler = (command, records, authority) => {
  const fight = requireLiveContext(command, records, authority)
  const dropper = combatantOf(fight.state, command.envelope.actorKey ?? '')
  if (dropper.outReason !== null) throw new Error(`${dropper.name} is out of the fight: their drops go to the GM's Items.`)
  const record = combatSheetOf(records, dropper)
  if (!record) throw new Error(`${dropper.name}'s sheet is missing or unreadable.`)
  const plan = lubecDropPlan(record.sheet.gear, String(command.payload.itemId))
  if (!plan || !lubecIsWhereSeen(plan.from, seenOf(command.payload.seen))) throw new Error(LUBEC_STALE_MOVE)
  const landed = storedRecord(lubecDetachedItem(plan.item as LubecItem, record.sheet.gear.supplies))
  const floor = [...fight.state.floor, landed]
  assertLubecItemOwnership([...floor, ...(fight.state.attack?.detached ?? [])].map((entry) => entry.item))
  return {
    fight: { ...fight, state: { ...fight.state, floor } }, items: [],
    logs: [{ event: `${dropper.name} dropped the ${plan.item.name} on the Floor, free.`, actor: dropper.key }],
    sheets: [{ selection: { kind: dropper.kind, sheetId: dropper.sheetId }, gear: plan.gear }],
  }
}

export const combatFloorDropHandlers: Readonly<Record<string, CombatHandler>> = { drop }
