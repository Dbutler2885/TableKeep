import { onSnapshot, type DocumentSnapshot, type Firestore } from 'firebase/firestore'
import { campaignDocRef, type CampaignScope } from '../../campaign/firestorePaths'
import { revealCombatState } from './engine/privacy'
import type { CombatFight, CombatSecrets } from './engine/types'

type Receive = (fight: { id: string; fight: CombatFight } | null) => void

function receiveSnapshot(snapshot: DocumentSnapshot, id: string, receive: Receive) {
  receive(snapshot.exists() ? { id, fight: snapshot.data() as CombatFight } : null)
}

/**
 * The GM's view of a fight: the shared document with the GM's secrets put back (R6.2). Both documents are
 * written in one commit but arrive as two snapshots; the fight is shown once the secrets have been read, and a
 * secret the GM's copy does not hold yet stays as the table sees it until the next snapshot brings it.
 */
function followGmFight(db: Firestore, scope: CampaignScope, id: string, receive: Receive, error: (error: Error) => void) {
  const feed: GmFeed = {}
  const stopFight = onSnapshot(campaignDocRef(db, scope, 'combats', id), (snapshot) => {
    receiveSnapshot(snapshot, id, (fight) => { feed.shared = fight })
    emitGmFight(feed, id, receive)
  }, error)
  const stopSecrets = onSnapshot(campaignDocRef(db, scope, 'combats', id, 'gmState', 'current'), (snapshot) => {
    feed.secrets = secretsOf(snapshot)
    emitGmFight(feed, id, receive)
  }, error)
  return () => { stopFight(); stopSecrets() }
}

/** What the GM's two listeners have read so far; undefined until each has had its first snapshot. */
type GmFeed = { shared?: { id: string; fight: CombatFight } | null; secrets?: CombatSecrets | null }

function emitGmFight(feed: GmFeed, id: string, receive: Receive): void {
  if (feed.shared === undefined || feed.secrets === undefined) return
  receive(feed.shared && { id, fight: { ...feed.shared.fight, state: revealCombatState(feed.shared.fight.state, feed.secrets) } })
}

const secretsOf = (snapshot: DocumentSnapshot): CombatSecrets | null =>
  (snapshot.exists() ? { entries: (snapshot.data().entries ?? {}) as Record<string, unknown> } : null)

/** One control subscription owns the identified fight subscription, including ended documents; the GM's also follows the GM's secrets. */
export function subscribeCombat(db: Firestore, scope: CampaignScope, receive: Receive, error: (error: Error) => void, gm = false) {
  let stopFight: (() => void) | undefined
  const stopControl = onSnapshot(campaignDocRef(db, scope, 'combatControl', 'current'), (control) => {
    stopFight?.()
    const id = control.data()?.activeFightId as string | null | undefined
    if (!id) { stopFight = undefined; receive(null); return }
    stopFight = gm
      ? followGmFight(db, scope, id, receive, error)
      : onSnapshot(campaignDocRef(db, scope, 'combats', id), (snapshot) => receiveSnapshot(snapshot, id, receive), error)
  }, error)
  return () => { stopControl(); stopFight?.() }
}
