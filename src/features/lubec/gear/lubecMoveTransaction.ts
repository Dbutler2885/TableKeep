import { hasMoveReceipt, prepareMovedSheet, withMoveSheetRetries, writeMovedSheets } from './lubecMoveSheets'
// The safe move between two records (spec 4.7): one Firestore transaction that
// reads both records, plans the move with the pure rules against what it read
// (`lubecMovePlan`), and writes both, or nothing. Two players moving things
// into one carrier at once cannot both pass the same room check, because
// Firestore retries the loser against the new contents.
//
// A sheet's store keeps a local copy and holds a save for half a second, and
// a save is a merge of the whole local copy, so a save that lands after the
// transaction would put back what the move took away. The move first sends
// the sheet's waiting save and waits until every save of the sheet the store
// has sent has settled, not only the latest: two saves can be in flight at
// once, and a transaction that went ahead when the first of them settled could
// be overwritten by the second. A save that fails counts as settled. The wait
// covers this page's store only: a save another tab or device sends is not
// waited for, and Firestore retries the transaction only when such a save
// lands between its read and its commit. Afterwards the move waits for the
// sheet's snapshot that carries it, so the store's copy has it before the
// page takes another edit.

import {
  doc as childDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type DocumentData,
  type DocumentReference,
  type Firestore,
  type Transaction,
} from 'firebase/firestore'
import {
  campaignDocRef,
  campaignGmItemRef,
  campaignSharedCarrierRef,
  characterHiddenCarrierRef,
  npcSheetRef,
  type CampaignScope,
} from '../../campaign/firestorePaths'
import { lubecCharacterVersioning } from '../../ruleSets/characterMigrations'
import { assertCharacterAtCurrentVersion } from '../../ruleSets/characterSchemaStamp'
import type { StoredCharacter } from '../../ruleSets/storedCharacter'
import {
  lubecMovePlan,
  type LubecMove,
  type LubecMoveRecord,
  type LubecRecordRef,
} from '../../ruleSets/lubec/gear/containers'
import { parseLubecCarrierRecord, parseLubecGear, type LubecCarrierRecord } from '../../ruleSets/lubec/gear/gearRecord'
import { parseLubecGmItem, type LubecGmItem } from '../../ruleSets/lubec/gear/gmItem'
import { sheetPayload } from '../../character/characterStore/sheetIntentionEdits'

/** The store that saves the sheets a move writes, as `useCharacterStore` gives it. */
export type LubecMoveStore = {
  /** Sends the sheet's waiting save now, and resolves once every save of the sheet has settled. */
  settleSaves: (sheetId: string) => Promise<void>
}

export type LubecMoveRequest = {
  scope: CampaignScope
  from: LubecRecordRef
  to: LubecRecordRef
  move: LubecMove
  store: LubecMoveStore
  /** Retain the same id when retrying an uncertain acknowledgement. */
  operationId?: string
}

/** A move's answer: done, with its own words when it went somewhere other than the caller expects, or refused with why. */
export type LubecMoveResult = { ok: true; said?: string } | { ok: false; msg: string }

type Ref = DocumentReference<DocumentData>

/** A record as the transaction read it, and the save time it carried. */
type Read = { record: LubecMoveRecord; updatedAt: unknown; raw: DocumentData }

type Moved = { ok: true; sheets: { ref: Ref; updatedAt: unknown }[] } | { ok: false; msg: string }

const sheetIdOf = (ref: LubecRecordRef): string | null => {
  if (ref.kind === 'character') return ref.characterId
  return ref.kind === 'npc' ? ref.npcId : null
}

// A GM item's document is the item's own id, whether it is dropped there or given from there.
function recordRef(db: Firestore, scope: CampaignScope, ref: LubecRecordRef, itemId: string): Ref {
  switch (ref.kind) {
    case 'character': return campaignDocRef(db, scope, 'characters', ref.characterId)
    case 'npc': return npcSheetRef(db, scope, ref.npcId)
    case 'shared': return campaignSharedCarrierRef(db, scope, ref.carrierId)
    case 'hidden': return characterHiddenCarrierRef(db, scope, ref.characterId, ref.carrierId)
    case 'gm-items': return campaignGmItemRef(db, scope, itemId)
  }
}

/** A sheet's gear, refusing a sheet that is not at the current version, as every character writer does. */
function sheetGear(data: DocumentData) {
  assertCharacterAtCurrentVersion(data as StoredCharacter, lubecCharacterVersioning)
  return parseLubecGear(data.lubec?.gear)
}

function recordFrom(ref: LubecRecordRef, data: DocumentData | null, id: string): LubecMoveRecord {
  if (ref.kind === 'gm-items') return { kind: ref.kind, item: data && parseLubecGmItem(data, id) }
  if (ref.kind === 'character' || ref.kind === 'npc') return { kind: ref.kind, gear: data && sheetGear(data) }
  return { kind: ref.kind, carrier: data && parseLubecCarrierRecord(data, id) }
}

// Legacy player drops cannot read GM Items. Physical combat exports are GM commands and check conflicts.
const unreadDrop = (ref: LubecRecordRef, isSource: boolean, physical: boolean) => ref.kind === 'gm-items' && !isSource && !physical

async function readRecord(tx: Transaction, doc: Ref, ref: LubecRecordRef, isSource: boolean, physical = false): Promise<Read> {
  if (unreadDrop(ref, isSource, physical)) return { record: { kind: 'gm-items', item: null }, updatedAt: null, raw: {} }
  const snap = await tx.get(doc)
  const data = snap.exists() ? snap.data() : null
  return { record: recordFrom(ref, data, snap.id), updatedAt: data?.updatedAt, raw: data ?? {} }
}

/** A value as Firestore stores it: no `undefined` anywhere in it. */
export const stored = <T>(value: T): T => JSON.parse(JSON.stringify(value))

function writeGmItem(tx: Transaction, doc: Ref, before: LubecGmItem | null, after: LubecGmItem | null) {
  if (!after) {
    if (before) tx.delete(doc)
    return
  }
  if (!before) tx.set(doc, { ...stored(after), createdAt: serverTimestamp() })
  else if (sheetPayload(before) !== sheetPayload(after)) tx.set(doc, { ...stored(after), updatedAt: serverTimestamp() })
}

function physicalDestination(doc: Ref, source: LubecMoveRecord, request: LubecMoveRequest): Ref {
  if (!request.move.physical || request.to.kind !== 'gm-items') return doc
  const plan = lubecMovePlan(source, { kind: 'gm-items', item: null }, request.move)
  return plan.ok ? childDoc(doc.parent, plan.item.id) : doc
}

async function readMoveRecords(tx: Transaction, docs: readonly [Ref, Ref], request: LubecMoveRequest) {
  const source = await readRecord(tx, docs[0], request.from, true)
  const targetDoc = physicalDestination(docs[1], source.record, request)
  const target = await readRecord(tx, targetDoc, request.to, false, Boolean(request.move.physical))
  return { docs: [docs[0], targetDoc] as const, reads: [source, target] as const }
}

// A sheet's write carries the version stamp and merges, so the rest of `lubec` is left alone and the arrays go whole.
function writeRecord(tx: Transaction, doc: Ref, before: LubecMoveRecord, after: LubecMoveRecord) {
  const at = serverTimestamp()
  if ('gear' in after) {
    return // Sheet intentions are prepared and written together before the non-sheet records.
  } else if ('carrier' in after) {
    tx.set(doc, { items: stored((after.carrier as LubecCarrierRecord).items), updatedAt: at }, { merge: true })
  } else {
    writeGmItem(tx, doc, (before as typeof after).item, after.item)
  }
}

async function moveInTransaction(tx: Transaction, docs: readonly [Ref, Ref], request: LubecMoveRequest, revisions: Map<string, number>): Promise<Moved> {
  revisions.clear()
  if (await hasMoveReceipt(tx, docs, request)) return { ok: true, sheets: [] }
  const read = await readMoveRecords(tx, docs, request)
  const { reads } = read
  const plan = lubecMovePlan(reads[0].record, reads[1].record, request.move)
  if (!plan.ok) return plan
  const prepared = await Promise.all([
    prepareMovedSheet(read.docs[0], reads[0].raw, plan.from, request),
    prepareMovedSheet(read.docs[1], reads[1].raw, plan.to, request),
  ])
  prepared.forEach((entry) => { if (entry?.mutation) revisions.set(entry.sheetRef.path, entry.mutation.receipt.outcome.revision) })
  writeMovedSheets(tx, prepared)
  writeRecord(tx, read.docs[0], reads[0].record, plan.from)
  writeRecord(tx, read.docs[1], reads[1].record, plan.to)
  const sheets = [request.from, request.to].flatMap((ref, n) => (sheetIdOf(ref) ? [{ ref: docs[n], updatedAt: reads[n].updatedAt }] : []))
  return { ok: true, sheets }
}

/** Sends each sheet's waiting save, and waits until every save of each sheet has settled. */
export async function quietSheets(store: LubecMoveStore, sheetIds: readonly string[]) {
  await Promise.all(sheetIds.map((id) => store.settleSaves(id)))
}

type Stamp = { seconds: number; nanoseconds: number }

const isStamp = (value: unknown): value is Stamp =>
  typeof (value as Stamp | null)?.seconds === 'number' && typeof (value as Stamp).nanoseconds === 'number'

// Every write to a sheet stamps the server time, so a save time later than the one the move read is the move's or newer.
const isLater = (at: unknown, before: unknown): boolean =>
  isStamp(at) && (!isStamp(before) || at.seconds > before.seconds || (at.seconds === before.seconds && at.nanoseconds > before.nanoseconds))

/** Resolves on the first snapshot of `doc` that carries a save later than `before`. */
export function snapshotAfter(doc: Ref, before: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = onSnapshot(doc, (snap) => {
      if (snap.metadata.hasPendingWrites || !isLater(snap.get('updatedAt'), before)) return
      stop()
      resolve()
    }, reject)
  })
}

/**
 * Moves `request.move.itemId` from one record to another in one transaction.
 * Resolves with the reason when the move is refused, in which case nothing was
 * written. Rejects when Firestore refuses a write, which also writes nothing.
 */
export async function lubecMoveBetween(db: Firestore, request: LubecMoveRequest): Promise<LubecMoveResult> {
  request.operationId ??= crypto.randomUUID()
  const { scope, from, to, move } = request
  const docs = [recordRef(db, scope, from, move.itemId), recordRef(db, scope, to, move.itemId)] as const
  if (docs[0].path === docs[1].path) throw new Error('A move between records needs two records.')
  await quietSheets(request.store, [from, to].flatMap((ref) => sheetIdOf(ref) ?? []))
  const revisions = new Map<string, number>()
  const moved = await withMoveSheetRetries(docs, () => runTransaction(db, (tx) => moveInTransaction(tx, docs, request, revisions)), revisions)
  if (!moved.ok) return moved
  await Promise.all(moved.sheets.map(({ ref, updatedAt }) => snapshotAfter(ref, updatedAt)))
  return { ok: true }
}
