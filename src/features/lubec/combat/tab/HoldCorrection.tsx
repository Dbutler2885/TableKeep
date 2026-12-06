import { useState } from 'react'
import { combatOpponent } from '../engine/attackParty'
import { holdingWords, holdRowWords, holdWords, rowsAt } from '../engine/holdRows'
import { freeToHold, startHoldOpen } from '../engine/startHolds'
import type { CombatHand, CombatPair, CombatPairKind, CombatState } from '../engine/types'
import type { AttackAct } from './attackCommands'
import { Refusal } from './ResultSteps'
import { useAct } from './useAct'

// The GM's Release / Adjust Hold (R1.3): one card per hold in the fight. It
// changes only that hold, named by its id, so a correction made from a stale
// view of a hold the fight has since replaced is refused.

export type HoldChange = { release: true } | { level: number; row: string; pin?: CombatHand }
export type AdjustHold = (pairId: string, change: HoldChange) => AttackAct
/** The GM's starting hold, before initiative (R5.4). */
export type HoldStart = { holderKey: string; heldKey: string; kind: CombatPairKind; level: number; row: string; pin?: CombatHand }
export type StartHold = (hold: HoldStart) => AttackAct

const ARMS: readonly { hand: CombatHand; label: string }[] = [{ hand: 'left', label: 'Left arm' }, { hand: 'right', label: 'Right arm' }]

const nameOf = (state: CombatState, key: string): string => state.combatants.find((entry) => entry.key === key)?.name ?? 'someone'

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
  const armWords = `Which of ${held}'s arms is ${pair.kind === 'ground' ? 'trapped' : 'tied up'}`
  const set = () => act.run(() => onAdjust(pair.id, { level, row: row!.id, ...(asksArm && pin ? { pin } : {}) }))
  return (
    <div className="hold-fix grip-pick">
      <p className="hold-now"><b>{nameOf(state, pair.holderKey)} {holdingWords(pair.kind)} {held}</b> · {holdWords(pair)}</p>
      <label className="hold-level"><span className="label">Hold Level</span><input type="number" inputMode="numeric" min={1} max={99} value={level} disabled={act.busy} onChange={(event) => setLevel(levelOf(event.target.value, level))} /></label>
      <div className="modes" role="radiogroup" aria-label={`The hold at Hold Level ${level}`}>
        {rows.map((entry) => (
          <button className="mode" type="button" role="radio" key={entry.id} aria-checked={row?.id === entry.id} disabled={act.busy} onClick={() => setPicked(entry.id)}>
            <b>{entry.label}</b><small>{holdRowWords(entry)}</small>
          </button>
        ))}
      </div>
      {asksArm ? (
        <>
          <span className="label">{armWords}</span>
          <div className="modes arms" role="radiogroup" aria-label={armWords}>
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

const KIND_WORDS: readonly { kind: CombatPairKind; label: string }[] = [{ kind: 'clinch', label: 'Clinch' }, { kind: 'ground', label: 'Ground' }]

/** "Start in a hold": who holds whom, the kind, the Hold Level and the row it reads, and any arm the row takes. */
function HoldStartForm({ state, onStart }: { state: CombatState; onStart: StartHold }) {
  const act = useAct()
  const fighters = freeToHold(state)
  const [chosenHolder, setHolder] = useState('')
  // The first free fighter who has someone to hold, until the GM picks.
  const holder = fighters.find((entry) => entry.key === chosenHolder) ?? fighters.find((entry) => fighters.some((other) => combatOpponent(entry, other))) ?? null
  const holderKey = holder?.key ?? ''
  const targets = holder ? fighters.filter((entry) => combatOpponent(holder, entry)) : []
  const [chosenHeld, setHeld] = useState('')
  const heldKey = targets.some((entry) => entry.key === chosenHeld) ? chosenHeld : targets[0]?.key ?? ''
  const [kind, setKind] = useState<CombatPairKind>('clinch')
  const [level, setLevel] = useState(1)
  const rows = rowsAt(kind, level)
  const [picked, setPicked] = useState<string | null>(null)
  const row = rows.find((entry) => entry.id === picked) ?? (rows.length === 1 ? rows[0] : null)
  const [pin, setPin] = useState<CombatHand | null>(null)
  const asksArm = row?.pins === 1
  const held = state.combatants.find((entry) => entry.key === heldKey)?.name ?? 'them'
  const armWords = `Which of ${held}'s arms is ${kind === 'ground' ? 'trapped' : 'tied up'}`
  const ready = holder !== null && heldKey !== '' && row !== null && (!asksArm || pin !== null)
  const start = () => act.run(() => onStart({ holderKey, heldKey, kind, level, row: row!.id, ...(asksArm && pin ? { pin } : {}) }))
  return (
    <div className="hold-fix hold-start grip-pick">
      <p className="hold-now">The fight opens with them already in it, as the scene left them.</p>
      <div className="hold-who">
        <label><span className="label">Holding</span><select value={holderKey} disabled={act.busy} onChange={(event) => setHolder(event.target.value)}>{fighters.map((entry) => <option key={entry.key} value={entry.key}>{entry.name}</option>)}</select></label>
        <label><span className="label">Held</span><select value={heldKey} disabled={act.busy || !targets.length} onChange={(event) => setHeld(event.target.value)}>{targets.map((entry) => <option key={entry.key} value={entry.key}>{entry.name}</option>)}</select></label>
      </div>
      <div className="modes kinds" role="radiogroup" aria-label="The kind of hold">
        {KIND_WORDS.map((entry) => <button className="mode" type="button" role="radio" key={entry.kind} aria-checked={kind === entry.kind} disabled={act.busy} onClick={() => { setKind(entry.kind); setPicked(null) }}><b>{entry.label}</b></button>)}
      </div>
      <label className="hold-level"><span className="label">Hold Level</span><input type="number" inputMode="numeric" min={1} max={99} value={level} disabled={act.busy} onChange={(event) => { setLevel(levelOf(event.target.value, level)); setPicked(null) }} /></label>
      <div className="modes" role="radiogroup" aria-label={`The hold at Hold Level ${level}`}>
        {rows.map((entry) => (
          <button className="mode" type="button" role="radio" key={entry.id} aria-checked={row?.id === entry.id} disabled={act.busy} onClick={() => setPicked(entry.id)}>
            <b>{entry.label}</b><small>{holdRowWords(entry)}</small>
          </button>
        ))}
      </div>
      {asksArm ? (
        <>
          <span className="label">{armWords}</span>
          <div className="modes arms" role="radiogroup" aria-label={armWords}>
            {ARMS.map((arm) => <button className="mode" type="button" role="radio" key={arm.hand} aria-checked={pin === arm.hand} disabled={act.busy} onClick={() => setPin(arm.hand)}><b>{arm.label}</b></button>)}
          </div>
        </>
      ) : null}
      <p className="hold-fix-actions"><button type="button" className="btn small" disabled={!ready || act.busy} onClick={start}>Start the hold</button></p>
      <Refusal refusal={act.refusal} />
    </div>
  )
}

/** Every hold in the fight, each with its own correction, and before initiative a hold to start with. */
export function HoldCorrection({ state, onAdjust, onStart }: { state: CombatState; onAdjust: AdjustHold; onStart: StartHold }) {
  const pairs = state.pairs ?? []
  const starting = startHoldOpen(state)
  return (
    <>
      {starting ? <HoldStartForm state={state} onStart={onStart} /> : null}
      {pairs.map((pair) => <HoldFix key={pair.id} state={state} pair={pair} onAdjust={onAdjust} />)}
      {!pairs.length && !starting ? <p className="note">Nobody is in a hold now.</p> : null}
    </>
  )
}
