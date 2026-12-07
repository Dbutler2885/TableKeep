import { useCallback, useMemo, useEffect, useRef, useState } from 'react'
import type { NavigateFunction } from 'react-router-dom'
import { db } from '../../../firebase'
import type { CampaignScope } from '../../campaign/firestorePaths'
import { campaignTabPath, type GameSystem } from '../../navigation/tabs'
import { campaignTabEnabled } from '../../shell/shellTabs'
import type { Campaign, Role } from '../../../types/app'
import { subscribeCombat } from './combatSubscription'
import { arrivingFightId, LUBEC_COMBAT_OFF, liveFightOf, lubecCombatTabAccess, type LubecCombatWatch, type LubecLiveFight } from './combatWatch'

type Seen = { key: string; live: LubecLiveFight | null }

// The GM follows the fight with the GM's secrets put back, so the key names the role too.
const scopeKey = (scope: CampaignScope | null, gm: boolean) => (scope ? `${scope.groupId}/${scope.campaignId}/${gm ? 'gm' : 'table'}` : null)

/** What the workspace knows of the fight followed under `key`: off, still being read, or read. */
function watchOf(key: string | null, seen: Seen | null): LubecCombatWatch {
  if (!key) return LUBEC_COMBAT_OFF
  if (seen?.key !== key) return { enabled: true, ready: false, live: null }
  return { enabled: true, ready: true, live: liveFightOf(seen.live) }
}

/** One subscription to the campaign's control and the fight it names, for as long as the workspace shows a Lubec campaign. */
export function useLubecCombatWatch(scope: CampaignScope | null, setError: (message: string) => void, gm = false): LubecCombatWatch {
  const key = scopeKey(scope, gm)
  const [seen, setSeen] = useState<Seen | null>(null)
  useEffect(() => {
    if (!key) return undefined
    // Firestore ids never contain a slash, so the key splits back into the scope it was made from.
    const [groupId, campaignId, view] = key.split('/')
    return subscribeCombat(db, { groupId, campaignId }, (live) => setSeen({ key, live }), () => setError('Could not follow the fight.'), view === 'gm')
  }, [key, setError])
  return watchOf(key, seen)
}

/** A viewer with a combatant in a live fight is taken to it once per fight in this session, and is then free to leave. */
export function useLubecCombatArrival(live: LubecLiveFight | null, userId: string, arrive: () => void) {
  const moved = useRef(new Set<string>())
  useEffect(() => {
    const fightId = arrivingFightId(live, userId, moved.current)
    if (!fightId) return
    moved.current.add(fightId)
    arrive()
  }, [live, userId, arrive])
}

type ShellOptions = {
  campaign: Campaign | null
  gameSystem: GameSystem
  role: Role | null
  userId: string
  navigate: NavigateFunction
  setError: (message: string) => void
}

// Only a Lubec campaign whose tab settings turn Combat on follows its fight.
const followed = (campaign: Campaign | null, gameSystem: GameSystem): CampaignScope | null =>
  (campaign && gameSystem === 'lubec' && campaignTabEnabled(gameSystem, campaign.enabledTabs, 'combat') ? { groupId: campaign.groupId, campaignId: campaign.id } : null)

/** Where the Combat tab is for this campaign; nowhere outside one. */
export const combatPath = (campaign: Campaign | null): string => (campaign ? campaignTabPath(campaign.groupId, campaign.id, 'combat') : '')

/** The workspace's fight: the shared watch, what the nav offers, and the once-per-fight move to the Combat tab. */
export function useLubecCombatShell({ campaign, gameSystem, role, userId, navigate, setError }: ShellOptions) {
  const watch = useLubecCombatWatch(followed(campaign, gameSystem), setError, role === 'gm')
  const path = combatPath(campaign)
  const arrive = useCallback(() => { void navigate(path) }, [navigate, path])
  useLubecCombatArrival(watch.live, userId, arrive)
  const shared = useMemo(() => ({ ...watch, openCombat: arrive }), [watch, arrive])
  return { watch: shared, access: lubecCombatTabAccess(watch, role) }
}
