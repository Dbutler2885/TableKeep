import { onSnapshot, orderBy, query, type Firestore, type QuerySnapshot, type Timestamp } from 'firebase/firestore'
import { campaignCollectionRef, type CampaignScope } from '../../campaign/firestorePaths'
import type { CombatLog } from './engine/combatFeedback'

export type CombatLogEntry = CombatLog & { id: string; at: Timestamp | null; ordinal?: number }
export type CombatLogUpdate = { entries: CombatLogEntry[]; arriving: CombatLogEntry[] }

const logOrder = (a: CombatLogEntry, b: CombatLogEntry) =>
  (a.at!.toMillis() - b.at!.toMillis()) || ((a.ordinal ?? 0) - (b.ordinal ?? 0)) || a.id.localeCompare(b.id)

type LogDetail = Pick<CombatLog, 'event' | 'roll'>

/** The GM reads an NPC's private roll whole: the GM's own log holds what the table's entry leaves out (R6.2). */
function withDetail(entry: CombatLogEntry, details: Map<string, LogDetail>): CombatLogEntry {
  const detail = details.get(entry.id)
  if (!detail) return entry
  return { ...entry, event: detail.event, ...(detail.roll ? { roll: detail.roll } : {}) }
}

/** A table entry whose fuller record the GM has not received yet: held back from the GM until it arrives, so no card shows the table's copy. */
const awaitingDetail = (entry: CombatLogEntry, details: Map<string, LogDetail>): boolean => Boolean(entry.roll?.secret) && !details.has(entry.id)

/** What the table's log shows this viewer: the GM's details laid over the table's entries once they have arrived. */
function visibleEntries(shared: CombatLogEntry[], details: Map<string, LogDetail> | null): CombatLogEntry[] {
  if (!details) return shared
  return shared.filter((entry) => !awaitingDetail(entry, details)).map((entry) => withDetail(entry, details))
}

/** The committed entries with a server time, oldest first. */
const committedEntries = (snapshot: QuerySnapshot): CombatLogEntry[] =>
  snapshot.docs.filter((doc) => !doc.metadata.hasPendingWrites).map((doc) => ({ ...doc.data(), id: doc.id }) as CombatLogEntry).filter((entry) => entry.at != null).sort(logOrder)

/**
 * One viewer's log: what it has shown, and whether it has caught up with the server, so only entries that arrive after
 * that become cards. The GM's log waits for the GM's details too.
 */
class CombatLogFeed {
  private readonly seen = new Set<string>()
  private attached = false
  private shared: CombatLogEntry[] | null = null
  private readonly details: Map<string, LogDetail> | null
  private detailsRead: boolean
  private readonly receive: (update: CombatLogUpdate) => void

  constructor(receive: (update: CombatLogUpdate) => void, gm: boolean) {
    this.receive = receive
    this.details = gm ? new Map() : null
    this.detailsRead = !gm
  }

  /** Entries read before the first server snapshot are history; with the GM's details still unread, they wait as history too. */
  onShared(snapshot: QuerySnapshot): void {
    this.shared = committedEntries(snapshot)
    this.emit()
    if (!snapshot.metadata.fromCache) this.attached = true
  }

  /** The GM's first read of the details lets out the table history it held; it is history, not new cards. */
  onDetails(snapshot: QuerySnapshot): void {
    snapshot.docs.forEach((doc) => this.details!.set(doc.id, doc.data() as LogDetail))
    const first = !this.detailsRead
    this.detailsRead = true
    if (first) this.emitHistory()
    else this.emit()
  }

  private emitHistory(): void {
    const attached = this.attached
    this.attached = false
    this.emit()
    this.attached = attached
  }

  private emit(): void {
    if (!this.shared || !this.detailsRead) return
    const entries = visibleEntries(this.shared, this.details)
    const arriving = this.attached ? entries.filter((entry) => !this.seen.has(entry.id)) : []
    entries.forEach((entry) => this.seen.add(entry.id))
    this.receive({ entries, arriving })
  }
}

/** The initial server snapshot is history. Local writes become cards only after acknowledgement. */
export function subscribeCombatLog(db: Firestore, scope: CampaignScope, fightId: string, receive: (update: CombatLogUpdate) => void, error: (error: Error) => void, gm = false) {
  const feed = new CombatLogFeed(receive, gm)
  const ref = query(campaignCollectionRef(db, scope, 'combats', fightId, 'log'), orderBy('at'))
  const stopLog = onSnapshot(ref, { includeMetadataChanges: true }, (snapshot) => feed.onShared(snapshot), error)
  if (!gm) return stopLog
  const stopDetails = onSnapshot(campaignCollectionRef(db, scope, 'combats', fightId, 'gmLog'), (snapshot) => feed.onDetails(snapshot), error)
  return () => { stopLog(); stopDetails() }
}

export function combatLogText(entry: CombatLogEntry): string {
  const roll = entry.roll
  if (!roll) return entry.event
  return `${roll.who} - ${roll.what}: ${roll.roll} ${roll.target}. ${roll.result}.${roll.extra ? ` ${roll.extra}` : ''}`
}

export const combatLogTime = (entry: CombatLogEntry): string =>
  (entry.at ? entry.at.toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : '')
