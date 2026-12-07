import type { CombatState } from '../engine/types'
import { combatPairs } from '../engine/pairs'
import { startHoldOpen } from '../engine/startHolds'
import { HoldCorrection, type AdjustHold, type StartHold } from './HoldCorrection'

export type CombatGmTool = '' | 'actfor' | 'place' | 'holds'

type GmToolsProps = {
  tool: CombatGmTool
  onTool: (tool: CombatGmTool) => void
  state: CombatState
  onAdjustHold: AdjustHold
  onStartHold: StartHold
  actingFor: string | null
  onActFor: (key: string) => void
  onStopActing: () => void
}

function ActingStatus({ state, actingFor, onStopActing }: Pick<GmToolsProps, 'state' | 'actingFor' | 'onStopActing'>) {
  if (!actingFor) return null
  return <><span className="acting-label">Acting for {state.combatants.find((entry) => entry.key === actingFor)?.name}</span><button className="btn line small" type="button" onClick={onStopActing}>Stop acting</button></>
}

/** The holds card's name: starting one before initiative, and correcting any there are. */
function holdsTitle(state: CombatState): string {
  if (!startHoldOpen(state)) return 'Release / Adjust hold'
  return combatPairs(state).length ? 'Start in a hold · Release / Adjust hold' : 'Start in a hold'
}

/** Start in a hold before initiative, and Release / Adjust Hold while anyone is in one, or while its card is open. */
function HoldsTool({ tool, onTool, state }: Pick<GmToolsProps, 'tool' | 'onTool' | 'state'>) {
  const open = tool === 'holds'
  const held = combatPairs(state).length > 0
  if (!open && !held && !startHoldOpen(state)) return null
  return <button className="btn line small" type="button" aria-expanded={open} aria-controls="combat-holds" onClick={() => onTool(open ? '' : 'holds')}>{holdsButton(open, held)}</button>
}

function holdsButton(open: boolean, held: boolean): string {
  if (open) return 'Close holds'
  return held ? 'Release / Adjust hold' : 'Start in a hold'
}

/** Explicit player choices, with visible control of when the GM acts for someone. */
export function CombatGmTools({ tool, onTool, state, onAdjustHold, onStartHold, actingFor, onActFor, onStopActing }: GmToolsProps) {
  const open = tool === 'actfor'
  const players = state.combatants.filter((entry) => entry.kind === 'character')
  return <>
    <div className="gm-action-row">
      <ActingStatus state={state} actingFor={actingFor} onStopActing={onStopActing} />
      <HoldsTool tool={tool} onTool={onTool} state={state} />
      <button className="btn line small" type="button" aria-expanded={open} aria-controls="combat-player-picker" onClick={() => onTool(open ? '' : 'actfor')}>{open ? 'Cancel' : actingFor ? 'Change player' : 'Act for a player'}</button>
    </div>
    {open ? <section className="gm-player-picker" id="combat-player-picker" aria-label="Act for a player">
      <span className="label">Who is away from the table?</span>
      <div className="gm-player-list">{players.map((entry) => <button className="btn line small" type="button" key={entry.key} aria-label={`Act for ${entry.name}`} onClick={() => { onActFor(entry.key); onTool('') }}>{entry.name}</button>)}</div>
    </section> : null}
    {tool === 'holds' ? <section className="gm-player-picker gm-holds" id="combat-holds" aria-label={holdsTitle(state)}>
      <span className="label">{holdsTitle(state)}</span>
      <HoldCorrection state={state} onAdjust={onAdjustHold} onStart={onStartHold} />
    </section> : null}
  </>
}
