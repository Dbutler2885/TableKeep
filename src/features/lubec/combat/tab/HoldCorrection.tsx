import { useState } from 'react'
import { combatOpponent } from '../engine/attackParty'
import { holdingWords, holdRowWords, holdWords, rowsAt, type CombatHoldRow } from '../engine/holdRows'
import { combatPairs } from '../engine/pairs'
import { freeToHold, startHoldOpen } from '../engine/startHolds'
import type { Combatant, CombatHand, CombatPair, CombatPairKind, CombatState } from '../engine/types'
import type { AttackAct } from './attackCommands'
import { ArmPick } from './GripStep'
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

const nameOf = (state: CombatState, key: string, nobody = 'someone'): string => state.combatants.find((entry) => entry.key === key)?.name ?? nobody

/** A whole Hold Level from 1 to 99, or the last good one. */
function levelOf(raw: string, last: number): number {
  const value = Number(raw)
  if (!Number.isSafeInteger(value)) return last
  return value >= 1 && value <= 99 ? value : last
}

/** The row picked, or the only row the level reads; null while the GM has still to choose. */
function pickedRow(rows: CombatHoldRow[], picked: string | null): CombatHoldRow | null {
  const row = rows.find((entry) => entry.id === picked)
  if (row) return row
  return rows.length === 1 ? rows[0] : null
}

/** The arm a row takes, sent only when the row takes one and it is named. */
const pinOf = (asksArm: boolean, pin: CombatHand | null): { pin?: CombatHand } => (asksArm && pin ? { pin } : {})

/** "Which of Wayne's arms is trapped". */
const armQuestion = (held: string, kind: CombatPairKind): string => `Which of ${held}'s arms is ${kind === 'ground' ? 'trapped' : 'tied up'}`

/** Whether the hold can be set: a row, and its arm when it takes one. */
const rowReady = (row: CombatHoldRow | null, asksArm: boolean, pin: CombatHand | null): boolean => row !== null && (!asksArm || pin !== null)

type LevelProps = { level: number; busy: boolean; onLevel: (level: number) => void }

function LevelInput({ level, busy, onLevel }: LevelProps) {
  return <label className="hold-level"><span className="label">Hold Level</span><input type="number" inputMode="numeric" min={1} max={99} value={level} disabled={busy} onChange={(event) => onLevel(levelOf(event.target.value, level))} /></label>
}

function RowPick({ level, rows, row, busy, onPick }: { level: number; rows: CombatHoldRow[]; row: CombatHoldRow | null; busy: boolean; onPick: (id: string) => void }) {
  return (
    <div className="modes" role="radiogroup" aria-label={`The hold at Hold Level ${level}`}>
      {rows.map((entry) => (
        <button className="mode" type="button" role="radio" key={entry.id} aria-checked={row?.id === entry.id} disabled={busy} onClick={() => onPick(entry.id)}>
          <b>{entry.label}</b><small>{holdRowWords(entry)}</small>
        </button>
      ))}
    </div>
  )
}

function HoldFix({ state, pair, onAdjust }: { state: CombatState; pair: CombatPair; onAdjust: AdjustHold }) {
  const act = useAct()
  const [level, setLevel] = useState(pair.level)
  const rows = rowsAt(pair.kind, level)
  const [picked, setPicked] = useState<string | null>(pair.row)
  const row = pickedRow(rows, picked)
  const [pin, setPin] = useState<CombatHand | null>(pair.pinned.length === 1 ? pair.pinned[0] : null)
  const asksArm = row?.pins === 1
  const held = nameOf(state, pair.heldKey)
  const set = () => act.run(() => onAdjust(pair.id, { level, row: row!.id, ...pinOf(asksArm, pin) }))
  return (
    <div className="hold-fix grip-pick">
      <p className="hold-now"><b>{nameOf(state, pair.holderKey)} {holdingWords(pair.kind)} {held}</b> · {holdWords(pair)}</p>
      <LevelInput level={level} busy={act.busy} onLevel={setLevel} />
      <RowPick level={level} rows={rows} row={row} busy={act.busy} onPick={setPicked} />
      {asksArm ? <ArmPick words={armQuestion(held, pair.kind)} pin={pin} busy={act.busy} onPin={setPin} /> : null}
      <p className="hold-fix-actions">
        <button type="button" className="btn small" disabled={!rowReady(row, asksArm, pin) || act.busy} onClick={set}>Set the hold</button>
        <button type="button" className="btn line small" disabled={act.busy} onClick={() => act.run(() => onAdjust(pair.id, { release: true }))}>Release</button>
      </p>
      <Refusal refusal={act.refusal} />
    </div>
  )
}

const KIND_WORDS: readonly { kind: CombatPairKind; label: string }[] = [{ kind: 'clinch', label: 'Clinch' }, { kind: 'ground', label: 'Ground' }]

/** Who would be in the starting hold: the GM's picks while they stand, else the first free fighter with someone to hold, and their first opponent. */
function startPair(fighters: Combatant[], chosenHolder: string, chosenHeld: string): { holderKey: string; targets: Combatant[]; heldKey: string } {
  const holder = fighters.find((entry) => entry.key === chosenHolder) ?? fighters.find((entry) => fighters.some((other) => combatOpponent(entry, other)))
  if (!holder) return { holderKey: '', targets: [], heldKey: '' }
  const targets = fighters.filter((entry) => combatOpponent(holder, entry))
  return { holderKey: holder.key, targets, heldKey: heldKeyOf(targets, chosenHeld) }
}

/** Both fighters named and the row ready. */
const startReady = (holderKey: string, heldKey: string, rowIsReady: boolean): boolean => holderKey !== '' && heldKey !== '' && rowIsReady

const heldKeyOf = (targets: Combatant[], chosen: string): string => (targets.some((entry) => entry.key === chosen) ? chosen : targets[0]?.key ?? '')

type WhoProps = { fighters: Combatant[]; targets: Combatant[]; holderKey: string; heldKey: string; busy: boolean; onHolder: (key: string) => void; onHeld: (key: string) => void }

function WhoPick({ fighters, targets, holderKey, heldKey, busy, onHolder, onHeld }: WhoProps) {
  return (
    <div className="hold-who">
      <label><span className="label">Holding</span><select value={holderKey} disabled={busy} onChange={(event) => onHolder(event.target.value)}>{fighters.map((entry) => <option key={entry.key} value={entry.key}>{entry.name}</option>)}</select></label>
      <label><span className="label">Held</span><select value={heldKey} disabled={busy || !targets.length} onChange={(event) => onHeld(event.target.value)}>{targets.map((entry) => <option key={entry.key} value={entry.key}>{entry.name}</option>)}</select></label>
    </div>
  )
}

function KindPick({ kind, busy, onKind }: { kind: CombatPairKind; busy: boolean; onKind: (kind: CombatPairKind) => void }) {
  return (
    <div className="modes kinds" role="radiogroup" aria-label="The kind of hold">
      {KIND_WORDS.map((entry) => <button className="mode" type="button" role="radio" key={entry.kind} aria-checked={kind === entry.kind} disabled={busy} onClick={() => onKind(entry.kind)}><b>{entry.label}</b></button>)}
    </div>
  )
}

/** "Start in a hold": who holds whom, the kind, the Hold Level and the row it reads, and any arm the row takes. */
function HoldStartForm({ state, onStart }: { state: CombatState; onStart: StartHold }) {
  const act = useAct()
  const fighters = freeToHold(state)
  const [chosenHolder, setHolder] = useState('')
  const [chosenHeld, setHeld] = useState('')
  const { holderKey, targets, heldKey } = startPair(fighters, chosenHolder, chosenHeld)
  const [kind, setKind] = useState<CombatPairKind>('clinch')
  const [level, setLevel] = useState(1)
  const rows = rowsAt(kind, level)
  const [picked, setPicked] = useState<string | null>(null)
  const row = pickedRow(rows, picked)
  const [pin, setPin] = useState<CombatHand | null>(null)
  const asksArm = row?.pins === 1
  const ready = startReady(holderKey, heldKey, rowReady(row, asksArm, pin))
  const start = () => act.run(() => onStart({ holderKey, heldKey, kind, level, row: row!.id, ...pinOf(asksArm, pin) }))
  return (
    <div className="hold-fix hold-start grip-pick">
      <p className="hold-now">The fight opens with them already in it, as the scene left them.</p>
      <WhoPick fighters={fighters} targets={targets} holderKey={holderKey} heldKey={heldKey} busy={act.busy} onHolder={setHolder} onHeld={setHeld} />
      <KindPick kind={kind} busy={act.busy} onKind={(next) => { setKind(next); setPicked(null) }} />
      <LevelInput level={level} busy={act.busy} onLevel={(next) => { setLevel(next); setPicked(null) }} />
      <RowPick level={level} rows={rows} row={row} busy={act.busy} onPick={setPicked} />
      {asksArm ? <ArmPick words={armQuestion(nameOf(state, heldKey, 'them'), kind)} pin={pin} busy={act.busy} onPin={setPin} /> : null}
      <p className="hold-fix-actions"><button type="button" className="btn small" disabled={!ready || act.busy} onClick={start}>Start the hold</button></p>
      <Refusal refusal={act.refusal} />
    </div>
  )
}

/** Every hold in the fight, each with its own correction, and before initiative a hold to start with. */
export function HoldCorrection({ state, onAdjust, onStart }: { state: CombatState; onAdjust: AdjustHold; onStart: StartHold }) {
  const pairs = combatPairs(state)
  const starting = startHoldOpen(state)
  return (
    <>
      {starting ? <HoldStartForm state={state} onStart={onStart} /> : null}
      {pairs.map((pair) => <HoldFix key={pair.id} state={state} pair={pair} onAdjust={onAdjust} />)}
      {!pairs.length && !starting ? <p className="note">Nobody is in a hold now.</p> : null}
    </>
  )
}
