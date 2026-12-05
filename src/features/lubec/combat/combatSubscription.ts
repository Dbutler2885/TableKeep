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
  let shared: { id: string; fight: CombatFight } | null | undefined
  let secrets: CombatSecrets | null | undefined
  const emit = () => {
    if (shared === undefined || secrets === undefined) return
    receive(shared && { id, fight: { ...shared.fight, state: revealCombatState(shared.fight.state, secrets) } })
  }
  const stopFight = onSnapshot(campaignDocRef(db, scope, 'combats', id), (snapshot) => {
    receiveSnapshot(snapshot, id, (fight) => { shared = fight })
    emit()
  }, error)
  const stopSecrets = onSnapshot(campaignDocRef(db, scope, 'combats', id, 'gmState', 'current'), (snapshot) => {
    secrets = snapshot.exists() ? { entries: (snapshot.data().entries ?? {}) as Record<string, unknown> } : null
    emit()
  }, error)
  return () => { stopFight(); stopSecrets() }
}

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
