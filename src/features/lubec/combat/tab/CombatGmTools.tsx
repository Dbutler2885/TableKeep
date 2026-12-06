import type { CombatState } from '../engine/types'
import { HoldCorrection, type AdjustHold } from './HoldCorrection'

export type CombatGmTool = '' | 'actfor' | 'place' | 'holds'

type GmToolsProps = {
  tool: CombatGmTool
  onTool: (tool: CombatGmTool) => void
  state: CombatState
  onAdjustHold: AdjustHold
  actingFor: string | null
  onActFor: (key: string) => void
  onStopActing: () => void
}

function ActingStatus({ state, actingFor, onStopActing }: Pick<GmToolsProps, 'state' | 'actingFor' | 'onStopActing'>) {
  if (!actingFor) return null
  return <><span className="acting-label">Acting for {state.combatants.find((entry) => entry.key === actingFor)?.name}</span><button className="btn line small" type="button" onClick={onStopActing}>Stop acting</button></>
}

/** Release / Adjust Hold, offered while anyone is in a hold or its card is open. */
function HoldsTool({ tool, onTool, state }: Pick<GmToolsProps, 'tool' | 'onTool' | 'state'>) {
  const open = tool === 'holds'
  if (!open && !state.pairs?.length) return null
  return <button className="btn line small" type="button" aria-expanded={open} aria-controls="combat-holds" onClick={() => onTool(open ? '' : 'holds')}>{open ? 'Close holds' : 'Release / Adjust hold'}</button>
}

/** Explicit player choices, with visible control of when the GM acts for someone. */
export function CombatGmTools({ tool, onTool, state, onAdjustHold, actingFor, onActFor, onStopActing }: GmToolsProps) {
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
    {tool === 'holds' ? <section className="gm-player-picker gm-holds" id="combat-holds" aria-label="Release / Adjust hold">
      <span className="label">Release / Adjust hold</span>
      <HoldCorrection state={state} onAdjust={onAdjustHold} />
    </section> : null}
  </>
}
