import { useState } from 'react'
import { holdWords, rowsAt, type CombatHoldRow } from '../engine/holdRows'
import type { CombatHand, CombatPair, CombatState } from '../engine/types'
import type { AttackAct } from './attackCommands'
import { Refusal } from './ResultSteps'
import { useAct } from './useAct'

// The GM's Release / Adjust Hold (R1.3): one card per hold in the fight. It
// changes only that hold, named by its id, so a correction made from a stale
// view of a hold the fight has since replaced is refused.

export type HoldChange = { release: true } | { level: number; row: string; pin?: CombatHand }
export type AdjustHold = (pairId: string, change: HoldChange) => AttackAct

const ARMS: readonly { hand: CombatHand; label: string }[] = [{ hand: 'left', label: 'Left arm' }, { hand: 'right', label: 'Right arm' }]

const nameOf = (state: CombatState, key: string): string => state.combatants.find((entry) => entry.key === key)?.name ?? 'someone'

/** "Both hands · pins both arms": what a row takes. */
const rowWords = (row: CombatHoldRow): string =>
  [row.holderHands === 2 ? 'Both hands' : 'One hand', ...(row.pins === 2 ? ['pins both arms'] : row.pins === 1 ? ['ties up one arm'] : [])].join(' · ')

/** A whole Hold Level from 1 to 99, or the last good one. */
const levelOf = (raw: string, last: number): number => {
  const value = Number(raw)
  return Number.isSafeInteger(value) && value >= 1 && value <= 99 ? value : last
}

function HoldFix({ state, pair, onAdjust }: { state: CombatState; pair: CombatPair; onAdjust: AdjustHold }) {
  const act = useAct()
  const [level, setLevel] = useState(pair.level)
  const rows = rowsAt(pair.kind, level)
  const [picked, setPicked] = useState(pair.row)
  const row = rows.find((entry) => entry.id === picked) ?? (rows.length === 1 ? rows[0] : null)
  const [pin, setPin] = useState<CombatHand | null>(pair.pinned.length === 1 ? pair.pinned[0] : null)
  const asksArm = row?.pins === 1
  const held = nameOf(state, pair.heldKey)
  const set = () => act.run(() => onAdjust(pair.id, { level, row: row!.id, ...(asksArm && pin ? { pin } : {}) }))
  return (
    <div className="hold-fix grip-pick">
      <p className="hold-now"><b>{nameOf(state, pair.holderKey)} holding {held}</b> · {holdWords(pair)}</p>
      <label className="hold-level"><span className="label">Hold Level</span><input type="number" inputMode="numeric" min={1} max={99} value={level} disabled={act.busy} onChange={(event) => setLevel(levelOf(event.target.value, level))} /></label>
      <div className="modes" role="radiogroup" aria-label={`The hold at Hold Level ${level}`}>
        {rows.map((entry) => (
          <button className="mode" type="button" role="radio" key={entry.id} aria-checked={row?.id === entry.id} disabled={act.busy} onClick={() => setPicked(entry.id)}>
            <b>{entry.label}</b><small>{rowWords(entry)}</small>
          </button>
        ))}
      </div>
      {asksArm ? (
        <>
          <span className="label">Which of {held}&apos;s arms is tied up</span>
          <div className="modes arms" role="radiogroup" aria-label={`Which of ${held}'s arms is tied up`}>
            {ARMS.map((arm) => <button className="mode" type="button" role="radio" key={arm.hand} aria-checked={pin === arm.hand} disabled={act.busy} onClick={() => setPin(arm.hand)}><b>{arm.label}</b></button>)}
          </div>
        </>
      ) : null}
      <p className="hold-fix-actions">
        <button type="button" className="btn small" disabled={row === null || (asksArm && pin === null) || act.busy} onClick={set}>Set the hold</button>
        <button type="button" className="btn line small" disabled={act.busy} onClick={() => act.run(() => onAdjust(pair.id, { release: true }))}>Release</button>
      </p>
      <Refusal refusal={act.refusal} />
    </div>
  )
}

/** Every hold in the fight, each with its own correction. */
export function HoldCorrection({ state, onAdjust }: { state: CombatState; onAdjust: AdjustHold }) {
  const pairs = state.pairs ?? []
  if (!pairs.length) return <p className="note">Nobody is in a hold now.</p>
  return <>{pairs.map((pair) => <HoldFix key={pair.id} state={state} pair={pair} onAdjust={onAdjust} />)}</>
}
