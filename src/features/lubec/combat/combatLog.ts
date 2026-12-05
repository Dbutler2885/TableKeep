import { onSnapshot, orderBy, query, type Firestore, type Timestamp } from 'firebase/firestore'
import { campaignCollectionRef, type CampaignScope } from '../../campaign/firestorePaths'
import type { CombatLog } from './engine/combatFeedback'

export type CombatLogEntry = CombatLog & { id: string; at: Timestamp | null; ordinal?: number }
export type CombatLogUpdate = { entries: CombatLogEntry[]; arriving: CombatLogEntry[] }

const logOrder = (a: CombatLogEntry, b: CombatLogEntry) =>
  (a.at!.toMillis() - b.at!.toMillis()) || ((a.ordinal ?? 0) - (b.ordinal ?? 0)) || a.id.localeCompare(b.id)

type LogDetail = Pick<CombatLog, 'event' | 'roll'>

/** The GM reads an NPC's private roll whole: the GM's own log holds what the table's entry leaves out (R6.2). */
const withDetail = (entry: CombatLogEntry, details: Map<string, LogDetail>): CombatLogEntry => {
  const detail = details.get(entry.id)
  return detail ? { ...entry, event: detail.event, ...(detail.roll ? { roll: detail.roll } : {}) } : entry
}

/** A table entry whose fuller record the GM has not received yet: held back from the GM until it arrives, so no card shows the table's copy. */
const awaitingDetail = (entry: CombatLogEntry, details: Map<string, LogDetail> | null): boolean =>
  details !== null && Boolean(entry.roll?.secret) && !details.has(entry.id)

/** The initial server snapshot is history. Local writes become cards only after acknowledgement. */
export function subscribeCombatLog(db: Firestore, scope: CampaignScope, fightId: string, receive: (update: CombatLogUpdate) => void, error: (error: Error) => void, gm = false) {
  const seen = new Set<string>()
  let attached = false
  let shared: CombatLogEntry[] | null = null
  const details: Map<string, LogDetail> | null = gm ? new Map() : null
  let detailsRead = !gm
  const emit = () => {
    if (!shared || !detailsRead) return
    const entries = shared.filter((entry) => !awaitingDetail(entry, details)).map((entry) => (details ? withDetail(entry, details) : entry))
    const arriving = attached ? entries.filter((entry) => !seen.has(entry.id)) : []
    entries.forEach((entry) => seen.add(entry.id))
    receive({ entries, arriving })
  }
  const ref = query(campaignCollectionRef(db, scope, 'combats', fightId, 'log'), orderBy('at'))
  const stopLog = onSnapshot(ref, { includeMetadataChanges: true }, (snapshot) => {
    const committed = snapshot.docs.filter((doc) => !doc.metadata.hasPendingWrites)
    shared = committed.map((doc) => ({ ...doc.data(), id: doc.id }) as CombatLogEntry).filter((entry) => entry.at != null).sort(logOrder)
    // Entries read before the first server snapshot are history; with the GM's details still unread, they wait as history too.
    const fresh = !snapshot.metadata.fromCache
    emit()
    if (fresh) attached = true
  }, error)
  if (!gm) return stopLog
  const stopDetails = onSnapshot(campaignCollectionRef(db, scope, 'combats', fightId, 'gmLog'), (snapshot) => {
    snapshot.docs.forEach((doc) => details!.set(doc.id, doc.data() as LogDetail))
    const first = !detailsRead
    detailsRead = true
    // The GM's first read of the details lets out the table history it held; it is history, not new cards.
    if (first) { const wasAttached = attached; attached = false; emit(); attached = wasAttached } else emit()
  }, error)
  return () => { stopLog(); stopDetails() }
}

export function combatLogText(entry: CombatLogEntry): string {
  const roll = entry.roll
  if (!roll) return entry.event
  return `${roll.who} - ${roll.what}: ${roll.roll} ${roll.target}. ${roll.result}.${roll.extra ? ` ${roll.extra}` : ''}`
}

export const combatLogTime = (entry: CombatLogEntry): string =>
  (entry.at ? entry.at.toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : '')
