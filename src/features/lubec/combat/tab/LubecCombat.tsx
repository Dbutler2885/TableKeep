import { useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Campaign } from '../../../../types/app'
import type { CampaignScope } from '../../../campaign/firestorePaths'
import { campaignTabPath } from '../../../navigation/tabs'
import { requestOpen } from '../../../navigation/openRequest'
import type { LubecGmItem } from '../../../ruleSets/lubec/gear/gmItem'
import type { RuleSetSheetProps } from '../../../ruleSets/RuleSetSheets'
import { useCombatErrors } from '../combatErrors'
import { CombatTicker } from '../CombatMessages'
import { gmCommandKey, gmEnvelope, startEnvelope } from '../combatEnvelopes'
import type { LubecLiveFight } from '../combatWatch'
import { useCombatReveal, useHeld } from '../useCombatReveal'
import { createCombatCommand } from '../commandJournal'
import type { Combatant, CombatOutcome, CombatState } from '../engine/types'
import { attackCommands } from './attackCommands'
import { useLubecCombatSend, type CombatSend } from '../useLubecCombatSend'
import { CombatEnded, CombatEndConfirm } from './CombatEnd'
import { CombatGmTools, type CombatGmTool } from './CombatGmTools'
import { CombatItemPicker } from './CombatItemPicker'
import { CombatHead } from './CombatParts'
import { NO_ROSTER, type CombatRosterRecords } from './combatFightCombatants'
import { CombatPhaseMiddle } from './CombatPhaseMiddle'
import { useCombatPlayerRoster } from './useCombatPlayerRoster'
import { combatPhaseView } from './combatPhases'
import { CombatFloorPanel } from './CombatRails'
import { TurnOrderPanel } from './TurnOrder'
import type { CombatViewer } from './attackWords'
import { DeclarationsPanel } from './DeclarationsPanel'
import { viewerHands } from './movementModel'
import { CombatSetup, type CombatSetupStart } from './CombatSetup'
import { combatFloorSelections, type CombatSetupIssue } from './combatSetupModel'
import { useCombatGmData } from './useCombatGmData'
import { CombatDeathReminders } from './CombatDeathReminders'
import { NO_SHEET_WRITERS, type CombatEffectsAccess, type CombatSheetWriters } from './fighterEffectsModel'
import './lubecCombat.css'
import './combatFrame.css'

/** Past this many fighters the rails tighten their lines so everyone still fits. */
const CROWD = 12

type LayoutProps = { state: CombatState; userId: string; role?: CombatViewer['role']; stage?: string; tools?: ReactNode; middle: ReactNode; onPlace?: (() => void) | null; hands?: readonly string[]; headerActions?: ReactNode; onOut?: (combatant: Combatant) => void; placement?: ReactNode; effects?: CombatEffectsAccess }

/** The live tab: everyone in the fight on the left, what to do now in the middle, the declarations and the Floor on the right. */
function CombatLayout({ state, userId, role = 'gm', stage, tools = null, middle, onPlace = null, hands = [], headerActions, onOut, placement, effects }: LayoutProps) {
  const view = combatPhaseView(state)
  return (
    <>
      <CombatHead round={view.round} stage={stage ?? view.stage} pips={view.pips} actions={headerActions} />
      <div className="ct framed" data-crowd={state.combatants.length > CROWD ? 'crowd' : undefined}>
        <CombatTicker />
        <div className="rail"><TurnOrderPanel state={state} userId={userId} onOut={onOut} effects={effects} /></div>
        <div className="mid">{tools}{middle}</div>
        <div className="rail"><DeclarationsPanel state={state} viewer={{ role, userId, actingFor: null }} /><CombatFloorPanel floor={state.floor} onPlace={onPlace} hands={hands} placement={placement} /></div>
      </div>
    </>
  )
}

const refusalOf = (outcome: CombatOutcome): string | null => (outcome.ok ? null : outcome.reason)

/** The GM's fight commands, each resent unchanged until answered. */
function gmCommands(scope: CampaignScope, send: CombatSend, items: readonly LubecGmItem[]) {
  const live = async (fight: LubecLiveFight, payload: { type: string; [key: string]: unknown }) =>
    refusalOf(await send(gmCommandKey(fight, payload), () => createCombatCommand(gmEnvelope(scope, crypto.randomUUID(), fight), payload)))
  return {
    start: async (setup: CombatSetupStart) => {
      const payload = { type: 'start', combatants: setup.combatants, floor: combatFloorSelections(setup.floor, items), allies: setup.allies, requireBody: true }
      return refusalOf(await send(JSON.stringify(payload), () => createCombatCommand(startEnvelope(scope, crypto.randomUUID(), crypto.randomUUID()), payload)))
    },
    place: (fight: LubecLiveFight, item: LubecGmItem, qty: number) =>
      live(fight, { type: 'place', floor: combatFloorSelections([{ itemId: item.id, status: item.status, qty }], items) }),
    end: (fight: LubecLiveFight) => live(fight, { type: 'end' }),
  }
}

type Closing = { live: LubecLiveFight; done: boolean }

/** The fight End is closing, while it is still the one shown: a new live fight replaces it. */
const shownClosing = (closing: Closing | null, live: LubecLiveFight | null): Closing | null =>
  (closing && (!live || live.id === closing.live.id) ? { ...closing, live: live ?? closing.live } : null)

type GmProps = { campaign: Campaign; userId: string; setError: (message: string) => void }
/** The fight as far as its roll cards have revealed it, and whether one is still revealing. */
type Reveal = { live: LubecLiveFight | null; revealing: boolean }

function useGmCombat({ campaign, userId, setError }: GmProps) {
  const scope = useMemo(() => ({ groupId: campaign.groupId, campaignId: campaign.id }), [campaign.groupId, campaign.id])
  const send = useLubecCombatSend(userId)
  const data = useCombatGmData({ campaign, userId, setError })
  const commands = useMemo(() => gmCommands(scope, send, data.items), [scope, send, data.items])
  const navigate = useNavigate()
  const repair = (issue: CombatSetupIssue) => {
    requestOpen(issue.selection.kind, issue.selection.sheetId)
    void navigate(campaignTabPath(campaign.groupId, campaign.id, issue.selection.kind === 'npc' ? 'npcs' : 'character'))
  }
  return { commands, repair, data, send }
}

type ClosingProps = { shown: Closing; userId: string; onEnd: () => Promise<string | null>; onPlaceInstead: () => void; onCancel: () => void; onNew: (() => void) | null }

/** Moment 12: the End confirmation, then its result once End has committed. */
function CombatClosing({ shown, userId, onEnd, onPlaceInstead, onCancel, onNew }: ClosingProps) {
  const { state } = shown.live.fight
  if (shown.done) return <CombatLayout state={state} userId={userId} stage="Ending" middle={<CombatEnded state={state} onNew={onNew} />} />
  return <CombatLayout state={state} userId={userId} stage="Ending" middle={<CombatEndConfirm state={state} onEnd={onEnd} onCancel={onCancel} />} onPlace={onPlaceInstead} />
}

type ActingFor = { attackId: string | null; stage: string; key: string }

/** Acting for an absent player lasts for the one attack or stage it was chosen for. */
const actingNow = (actingFor: ActingFor | null, attackId: string | null, stage: string): string | null =>
  (actingFor?.attackId === attackId && actingFor.stage === stage ? actingFor.key : null)

type GmLiveProps = {
  campaign: Campaign
  live: LubecLiveFight
  userId: string
  roster: CombatRosterRecords
  writers: CombatSheetWriters
  send: CombatSend
  tool: CombatGmTool
  onTool: (tool: CombatGmTool) => void
  items: readonly LubecGmItem[]
  place: (item: LubecGmItem, qty: number) => Promise<string | null>
  onEnd: () => void
  setError: (message: string) => void
}

/** Take out or return: whichever way round the combatant stands now, with the table's refusal shown. */
function useOutTool(campaign: Campaign, live: LubecLiveFight, send: CombatSend, setError: (message: string) => void) {
  const commands = attackCommands({ groupId: campaign.groupId, campaignId: campaign.id }, live, send)
  return (combatant: Combatant) => {
    const act = combatant.outReason === null ? commands.takeOut : commands.returnIn
    void act(combatant.key).then((refusal) => { if (refusal) setError(refusal) })
  }
}

/** The GM's live fight: tools over the middle, Before initiative's grants, and placement onto the Floor. */
function CombatGmLive({ campaign, live, userId, roster, writers, send, tool, onTool, items, place, onEnd, setError }: GmLiveProps) {
  const [placing, setPlacing] = useState(false)
  const [actingFor, setActingFor] = useState<ActingFor | null>(null)
  const { state } = live.fight
  const placeOnFloor = async (item: LubecGmItem, qty: number) => {
    setPlacing(true)
    const refusal = await place(item, qty)
    setPlacing(false)
    if (refusal) setError(refusal)
    else onTool('')
  }
  const attackId = state.attack?.id ?? null
  const viewer = { role: 'gm' as const, userId, actingFor: actingNow(actingFor, attackId, state.stageInstanceId) }
  const actFor = (key: string) => setActingFor({ attackId, stage: state.stageInstanceId, key })
  const people = useOutTool(campaign, live, send, setError)
  const { adjustHold, startHold } = attackCommands({ groupId: campaign.groupId, campaignId: campaign.id }, live, send)
  const tools = <CombatGmTools tool={tool} onTool={onTool} state={state} onAdjustHold={adjustHold} onStartHold={startHold} actingFor={viewer.actingFor} onActFor={actFor} onStopActing={() => setActingFor(null)} />
  const middle = <CombatPhaseMiddle campaign={campaign} live={live} viewer={viewer} roster={roster} send={send} onActFor={actFor} />
  const placement = tool === 'place' ? <div className="floor-placement"><CombatItemPicker items={items} onPlace={(item, qty) => void placeOnFloor(item, qty)} withCount busy={placing} /><button type="button" className="btn line small" disabled={placing} onClick={() => onTool('')}>Cancel placement</button></div> : null
  const effects: CombatEffectsAccess = { roster, writers, scope: { groupId: campaign.groupId, campaignId: campaign.id }, viewer: { role: 'gm', userId } }
  const endButton = <button type="button" className="btn line small end-combat" onClick={onEnd}>End combat</button>
  return (
    <>
      <CombatLayout state={state} userId={userId} tools={tools} middle={middle} onPlace={() => onTool('place')} placement={placement} onOut={people} headerActions={endButton} effects={effects} />
      <CombatDeathReminders combatants={state.combatants} roster={roster} scope={{ groupId: campaign.groupId, campaignId: campaign.id }} />
    </>
  )
}

/** The GM's tab: set up a fight, run Before initiative and place items, and end it. */
function CombatGm({ reveal, ...props }: GmProps & { reveal: Reveal }) {
  const { live, revealing } = reveal
  const { commands, repair, data, send } = useGmCombat(props)
  // Sheets can change while a card reveals (a wound reaching one); hold them with the fight.
  const roster = useHeld(data.roster, revealing)
  const [closing, setClosing] = useState<Closing | null>(null)
  const [tool, setTool] = useState<CombatGmTool>('')
  const shown = shownClosing(closing, live)
  if (shown) {
    const end = async () => {
      const refusal = await commands.end(shown.live)
      if (!refusal) setClosing({ live: shown.live, done: true })
      return refusal
    }
    // Setup opens once the watch has dropped the ended fight, so the old fight can never reappear behind it.
    const onNew = live ? null : () => setClosing(null)
    return <CombatClosing shown={shown} userId={props.userId} onEnd={end} onPlaceInstead={() => { setClosing(null); setTool('place') }} onCancel={() => setClosing(null)} onNew={onNew} />
  }
  if (!live) return <CombatSetup {...data} onStart={commands.start} onRepair={repair} />
  return (
    <CombatGmLive
      campaign={props.campaign} live={live} userId={props.userId} roster={roster} writers={data.writers ?? NO_SHEET_WRITERS} send={send} tool={tool} onTool={setTool} items={data.items} setError={props.setError}
      place={(item, qty) => commands.place(live, item, qty)}
      onEnd={() => { setTool(''); setClosing({ live, done: false }) }}
    />
  )
}

type ViewerProps = { campaign: Campaign; userId: string; setError: (message: string) => void }

/** A player's tab, in the fight or watching it: the rails, their own controls when something waits on them, and who the fight is waiting on. */
function CombatPlayer({ campaign, userId, setError, reveal }: ViewerProps & { reveal: Reveal }) {
  const { live, revealing } = reveal
  const send = useLubecCombatSend(userId)
  const inFight = Boolean(live?.fight.state.combatants.some((combatant) => combatant.ownerUserId === userId))
  const { roster: current, writer } = useCombatPlayerRoster({ campaign, userId, setError, enabled: inFight })
  const roster = useHeld(current, revealing)
  if (!live) return null
  const viewer = { role: 'player' as const, userId, actingFor: null }
  const middle = <CombatPhaseMiddle campaign={campaign} live={live} viewer={viewer} roster={inFight ? roster : NO_ROSTER} send={send} onActFor={() => undefined} />
  const effects: CombatEffectsAccess = { roster: inFight ? roster : NO_ROSTER, writers: { characters: writer ?? null, npcSheets: null }, scope: { groupId: campaign.groupId, campaignId: campaign.id }, viewer: { role: 'player', userId } }
  return <CombatLayout state={live.fight.state} userId={userId} role="player" middle={middle} hands={viewerHands(live.fight.state, viewer, roster)} effects={effects} />
}

/** Lubec's Combat tab. Players have it only while a fight is live; the route gate sends them away otherwise. */
export function LubecCombat({ campaign, role, user }: RuleSetSheetProps) {
  const { message, report: setError, dismiss } = useCombatErrors()
  const reveal = useCombatReveal()
  // While a roll card reveals, the tab shows the fight as it stood and takes no input, so nobody acts on the old screen.
  return (
    <div className="lubec-combat" inert={reveal.revealing}>
      {message ? <div className="notice hot" role="alert"><span>{message}</span><button type="button" className="btn line small" onClick={dismiss}>Dismiss</button></div> : null}
      {role === 'gm' ? <CombatGm campaign={campaign} userId={user.uid} setError={setError} reveal={reveal} /> : <CombatPlayer campaign={campaign} userId={user.uid} setError={setError} reveal={reveal} />}
    </div>
  )
}
