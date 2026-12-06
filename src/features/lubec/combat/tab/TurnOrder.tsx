import { LUBEC_CONDITION_NAMES } from '../../../ruleSets/lubec/condition'
import { StageLossNotice } from './StageLossNotice'
import { byInitiative } from '../engine/initiative'
import { holdStatus } from '../engine/pairs'
import type { Combatant, CombatState } from '../engine/types'
import { combatantRole } from './combatPhases'
import { CombatPanel } from './CombatParts'
import { FighterEffects, FighterEffectsDialog } from './FighterEffects'
import type { CombatEffectsAccess } from './fighterEffectsModel'

const pad = (value: number) => String(value).padStart(2, '0')

const OUT_WORDS: Readonly<Record<string, string>> = { wound: 'wounded', caught: 'caught', left: 'left the fight', gm: 'taken out by the GM' }

/** "Out: caught", why someone is Out. */
const outWords = (combatant: Combatant): string => (combatant.outReason === null ? '' : ` · Out: ${OUT_WORDS[combatant.outReason]}`)

/** " · Evasive −20" for this round once the Speed roll is in, or that it failed. */
function evasiveWords(combatant: Combatant): string {
  const evasion = combatant.movement?.evasion
  if (!evasion) return ''
  return evasion.success ? ` · Evasive −${evasion.penalty}` : ' · Evasive failed'
}

/**
 * " · Holding Roy · Clinch 5 · Bear hug" for a fighter in a hold, or " · Down" for one the fight alone put on the
 * ground with nobody holding them (a wipeout, or Top left down): with no card on their sheet, no chip says so.
 */
function holdWordsOf(state: CombatState, combatant: Combatant): string {
  const status = holdStatus(state, combatant.key)
  if (status) return ` · ${status}`
  return combatant.grounded && !combatant.prone ? ' · Down' : ''
}

/** "Player · Holding Roy · Clinch 5 · Bear hug · Speed 52 · rolled 38 under": any hold first, then the roll once made, any Evasive Movement, and why they are Out. */
function rowWords(state: CombatState, combatant: Combatant, userId: string): string {
  const rolled = combatant.initiative
  const roll = rolled ? ` · rolled ${pad(rolled.roll)} ${rolled.success ? 'under' : 'over'}` : ''
  // A hold comes first: on one cut-short line it is what the table most needs to see.
  return `${combatantRole(combatant, userId)}${holdWordsOf(state, combatant)} · Speed ${combatant.speed}${roll}${evasiveWords(combatant)}${outWords(combatant)}${combatant.condition ? ` · ${LUBEC_CONDITION_NAMES[combatant.condition]}` : ''}`
}

function RowBadge({ out, now }: { out: boolean; now: boolean }) {
  // The row's own look says both (struck through, or lit), so the words are for a screen reader.
  if (out) return <span className="sr-only">Out</span>
  return now ? <span className="sr-only">Now</span> : null
}

type RowProps = { state: CombatState; combatant: Combatant; place: number | null; userId: string; now: boolean; onOut?: (combatant: Combatant) => void; effects?: CombatEffectsAccess; onEffects: (effectId: string) => void }

function ManageCombatant({ combatant, onOut }: { combatant: Combatant; onOut: (combatant: Combatant) => void }) {
  const label = combatant.outReason === null ? 'Take out' : 'Return'
  return <span className="combatant-action"><button type="button" className="btn line small" aria-label={`${label} ${combatant.name}`} onClick={() => onOut(combatant)}>{label}</button></span>
}

/** Each fighter keeps one line of the same height whatever they carry: the words cut short with their whole in the title, cards as chips. */
function TurnRow({ state, combatant, place, userId, now, onOut, effects, onEffects }: RowProps) {
  const out = combatant.outReason !== null
  const words = rowWords(state, combatant, userId)
  return (
    <li className={`${combatant.kind === 'character' || combatant.ally ? 'friend' : 'foe'}${out ? ' out' : now ? ' now' : ''}`} title={`${combatant.name} · ${words}`}>
      <span className="n">{place ?? '·'}</span>
      <span className="nm">{combatant.name}</span>
      <small className="words">{words}</small>
      <span className="tags">
        {onOut ? <ManageCombatant combatant={combatant} onOut={onOut} /> : <><RowBadge out={out} now={now} /><StageLossNotice state={state} combatantKey={combatant.key} chip /><FighterEffects combatant={combatant} access={effects} onOpen={onEffects} /></>}
      </span>
    </li>
  )
}

/** Who acts now in the turn order: the declarer during Declare, the attacker whose turn it is during Attack. */
const ACTING: Readonly<Record<string, (state: CombatState) => string | undefined>> = {
  declare: (state) => state.pendingActions?.find((action) => action.action === 'declare' || action.action === 'reviewDeclaration')?.combatantKey,
  attack: (state) => state.attack?.attackerKey,
}

const actingKey = (state: CombatState): string | undefined => ACTING[state.phase]?.(state)

type Ordered = { title: string; sub: string; rows: { combatant: Combatant; place: number | null }[] }

/** Before initiative nobody has an order; while rolling it builds as people roll; then it is fastest first. */
function ordered(state: CombatState): Ordered {
  if (state.order) {
    const rows = state.order.map((key, index) => ({ combatant: state.combatants.find((entry) => entry.key === key)!, place: index + 1 }))
    const rest = state.combatants.filter((entry) => !state.order!.includes(entry.key)).map((combatant) => ({ combatant, place: null }))
    return { title: 'Turn order', sub: 'fastest first', rows: [...rows, ...rest] }
  }
  if (state.phase !== 'initiative') return { title: 'In the fight', sub: 'no order yet', rows: state.combatants.map((combatant) => ({ combatant, place: null })) }
  const rolled = byInitiative(state.combatants)
  const rows = [...rolled.map((combatant, index) => ({ combatant, place: index + 1 })), ...state.combatants.filter((entry) => !entry.initiative).map((combatant) => ({ combatant, place: null }))]
  return { title: 'Turn order', sub: 'as they roll', rows }
}

/** The card a player tapped, by its fighter and its id. */
type OpenedEffect = { key: string; effectId: string }
type OpenedProps = { state: CombatState; effects: CombatEffectsAccess | undefined; opened: OpenedEffect | null; onClose: () => void }

/** The tapped card's fighter's effects over the rail, opened on that card; nothing once they leave the fight or nothing is open. */
function OpenedEffects({ state, effects, opened, onClose }: OpenedProps) {
  const combatant = state.combatants.find((entry) => entry.key === opened?.key)
  if (!combatant || !effects) return null
  return <FighterEffectsDialog key={`${combatant.key}:${opened!.effectId}`} combatant={combatant} access={effects} effectId={opened!.effectId} onClose={onClose} />
}

/** The left rail: everyone in the fight, then the turn order as it builds and once it is set. */
export function TurnOrderPanel({ state, userId, onOut, effects }: { state: CombatState; userId: string; onOut?: (combatant: Combatant) => void; effects?: CombatEffectsAccess }) {
  const [managing, setManaging] = useState(false)
  const [effectsOf, setEffectsOf] = useState<OpenedEffect | null>(null)
  const id = useId()
  const view = ordered(state)
  const now = actingKey(state)
  return (
    <CombatPanel title={view.title} sub={view.sub}>
      {onOut ? <div className="panel-actions"><button type="button" className="btn line small" aria-expanded={managing} aria-controls={id} onClick={() => setManaging(!managing)}>{managing ? 'Done managing' : 'Manage combatants'}</button></div> : null}
      <ul className="turns" id={id}>{view.rows.map(({ combatant, place }) => <TurnRow key={combatant.key} state={state} combatant={combatant} place={place} userId={userId} now={combatant.key === now} onOut={managing ? onOut : undefined} effects={effects} onEffects={(effectId) => setEffectsOf({ key: combatant.key, effectId })} />)}</ul>
      <OpenedEffects state={state} effects={effects} opened={effectsOf} onClose={() => setEffectsOf(null)} />
    </CombatPanel>
  )
}
import { useId, useState } from 'react'
