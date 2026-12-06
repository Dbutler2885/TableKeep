import { holdMovementRefusal } from '../engine/pairs'
import { downCards } from '../engine/down'
import { useState } from 'react'
import type { Combatant, CombatMovement, CombatMovementChoice, CombatState } from '../engine/types'
import type { MovementPick } from './attackCommands'
import { combatFloorRows } from './combatFloorRows'
import { PhaseStepper } from './CombatMiddles'
import { CombatWindow } from './CombatParts'
import { CombatRefusal } from './CombatParts'
import { useCombatRun, type CombatRun } from './useCombatRun'
import { MOVEMENT_NAMES, movementSheetOf } from './movementModel'
import { MovementFloor, MoveWindow, type MovementProps } from './MovementParts'
import { combatMovementLimits } from '../engine/inputModifiers'
import { LUBEC_FREE_MOVEMENT, type LubecMovementLimits } from '../../../ruleSets/lubec/movementLimits'

const PICKUP = 'pickup:'

/** The GM's choices for an NPC: Pick up names its Floor row when there is more than one; a card or a hold that forbids a choice takes it off the list. */
function npcOptions(state: CombatState, key: string, down = false, limits: LubecMovementLimits = LUBEC_FREE_MOVEMENT): (readonly [string, string])[] {
  return allNpcOptions(state, down, limits).filter(([value]) => value.startsWith(PICKUP) || !holdMovementRefusal(state, key, value as CombatMovementChoice))
}

function allNpcOptions(state: CombatState, down: boolean, limits: LubecMovementLimits): (readonly [string, string])[] {
  const rows = combatFloorRows(state.floor)
  const pickups = rows.map((row) => [`${PICKUP}${row.recordIds[0]}`, rows.length === 1 ? 'Pick up' : `Pick up: ${row.item.name}`] as const)
  if (down) return [['stay', 'Stay down'], ...(limits.stand ? [] : [['stand', 'Stand'] as const]), ...pickups, ['leave', MOVEMENT_NAMES.leave]]
  const moving = (['run', 'evade'] as const).filter((choice) => !limits[choice]).map((choice) => [choice, MOVEMENT_NAMES[choice]] as const)
  return [['stay', MOVEMENT_NAMES.stay], ...moving, ...pickups, ['leave', MOVEMENT_NAMES.leave]]
}

const npcPick = (value: string): MovementPick =>
  (value.startsWith(PICKUP) ? { choice: 'pickup', pickup: { itemId: value.slice(PICKUP.length), qty: 1 } } : { choice: value as MovementPick['choice'], pickup: null })

const movementValue = (movement: CombatMovement): string => (movement.pickup ? `${PICKUP}${movement.pickup.itemId}` : movement.choice)

/** What the GM sees of a player's choice: all of it, once it is in. */
function playerBadge(movement: CombatMovement | null | undefined): readonly [string, string] {
  if (!movement) return ['Choosing...', 'gray']
  return [movement.leave === 'asked' ? 'Leave the fight (needs you)' : MOVEMENT_NAMES[movement.choice], 'pine']
}

function PlayerRow({ combatant, onActFor }: { combatant: Combatant; onActFor: (key: string) => void }) {
  const [words, tone] = playerBadge(combatant.movement)
  return (
    <li>
      <span className="row-line" title={combatant.name}>{combatant.name}</span>
      <span className={`badge ${tone}`} title={words}>{words}</span>
      {combatant.movement ? <span /> : <button type="button" className="btn line small rowbtn" title="Use this if the player is away from the table" aria-label={`Away: choose for ${combatant.name}`} onClick={() => onActFor(combatant.key)}>Choose for them</button>}
    </li>
  )
}

type NpcRowProps = { combatant: Combatant; options: (readonly [string, string])[]; value: string; onChoose: (value: string) => void }

function NpcRow({ combatant, options, value, onChoose }: NpcRowProps) {
  const shown = combatant.movement ? movementValue(combatant.movement) : value
  return (
    <li>
      <span className="row-line" title={combatant.name}>{combatant.name}</span>
      <select aria-label={`${combatant.name} movement`} value={shown} disabled={Boolean(combatant.movement)} onChange={(event) => onChoose(event.target.value)}>
        {options.map(([option, label]) => <option key={option} value={option}>{label}</option>)}
      </select>
    </li>
  )
}

function OutRow({ combatant }: { combatant: Combatant }) {
  return <li className="off"><span className="row-line">{combatant.name}</span><span className="badge rust">Out</span></li>
}

type LeaveProps = { combatant: Combatant; run: CombatRun; onAnswer: (confirm: boolean) => void }

/** A player asks to Leave: the stage waits on the GM's answer. */
function LeaveAsk({ combatant, run, onAnswer }: LeaveProps) {
  return (
    <div className="notice hot">
      <span>
        <b>{combatant.name} asks to Leave.</b> Confirm only if there is a way out.{' '}
        <button type="button" className="btn line small" disabled={run.busy} onClick={() => onAnswer(true)}>Confirm</button>{' '}
        <button type="button" className="btn line small" disabled={run.busy} onClick={() => onAnswer(false)}>Refuse</button>
      </span>
    </div>
  )
}

type RowsProps = { roster: MovementProps['roster']; state: CombatState; choices: Record<string, string>; onChoose: (key: string, value: string) => void; onActFor: (key: string) => void }

function MovementRows(props: RowsProps) {
  const { state } = props
  const row = (combatant: Combatant) => <MovementRow key={combatant.key} {...props} combatant={combatant} />
  const npcs = state.combatants.filter((entry) => entry.kind === 'npc')
  const players = state.combatants.filter((entry) => entry.kind !== 'npc')
  return (
    <div className="two-col">
      <div><span className="label">You choose for the NPCs</span><ul className="roster spaced lines">{npcs.map(row)}</ul></div>
      <div><span className="label">Players choose for themselves</span><ul className="roster spaced lines">{players.map(row)}</ul></div>
    </div>
  )
}

function MovementRow({ roster, state, choices, onChoose, onActFor, combatant }: RowsProps & { combatant: Combatant }) {
  if (combatant.outReason !== null) return <OutRow combatant={combatant} />
  if (combatant.kind === 'character') return <PlayerRow combatant={combatant} onActFor={onActFor} />
  const sheet = movementSheetOf(combatant, roster)
  const options = npcOptions(state, combatant.key, npcDown(combatant, sheet), sheet ? combatMovementLimits(sheet, null) : LUBEC_FREE_MOVEMENT)
  return <NpcRow combatant={combatant} options={options} value={choices[combatant.key] ?? 'stay'} onChoose={(value) => onChoose(combatant.key, value)} />
}

/** An NPC is down when the fight grounded them or their sheet carries a Down card. */
const npcDown = (combatant: Combatant, sheet: ReturnType<typeof movementSheetOf>): boolean =>
  combatant.grounded === true || Boolean(sheet && downCards(sheet, null).length)

const choosingNpcs = (state: CombatState): Combatant[] => state.combatants.filter((entry) => entry.kind === 'npc' && entry.outReason === null && !entry.movement)

function GmFoot({ state, run, onConfirm }: { state: CombatState; run: CombatRun; onConfirm: () => void }) {
  return <button type="button" className="btn rust" disabled={run.busy || choosingNpcs(state).length === 0} onClick={onConfirm}>Confirm the NPCs&apos; movement</button>
}

type NpcPicks = { choices: Record<string, string>; setChoices: (choices: Record<string, string>) => void }

/** Moment 4 for the GM: everyone's choice, each NPC's choice to set, and every Leave to answer. */
function GmMovementList({ state, commands, onActFor, roster, choices, setChoices }: MovementProps & NpcPicks) {
  const run = useCombatRun()
  const confirmNpcs = () => run.run(() => commands.npcMovement(Object.fromEntries(choosingNpcs(state).map((npc) => [npc.key, npcPick(choices[npc.key] ?? 'stay')]))))
  const asking = state.combatants.filter((entry) => entry.movement?.leave === 'asked')
  return (
    <CombatWindow title="Movement" stepper={<PhaseStepper state={state} />} foot={<GmFoot state={state} run={run} onConfirm={confirmNpcs} />}>
      <CombatRefusal refusal={run.refusal} />
      <MovementRows roster={roster} state={state} choices={choices} onChoose={(key, value) => setChoices({ ...choices, [key]: value })} onActFor={onActFor} />
      <div className="leave-asks">{asking.map((combatant) => <LeaveAsk key={combatant.key} combatant={combatant} run={run} onAnswer={(confirm) => run.run(() => commands.answerLeave(combatant.key, confirm))} />)}</div>
      <MovementFloor state={state} />
    </CombatWindow>
  )
}

/** The player the GM is choosing for while they are away, until that choice is in. */
const actingFor = (state: CombatState, key: string | null): Combatant | undefined =>
  state.combatants.find((entry) => entry.key === key && entry.kind === 'character' && entry.outReason === null && !entry.movement)

/** The GM's NPC picks live here, so choosing for an away player and coming back keeps them; a new stage starts fresh. */
export function GmMovement(props: MovementProps) {
  const [picks, setPicks] = useState<{ stage: string; choices: Record<string, string> }>({ stage: props.state.stageInstanceId, choices: {} })
  const choices = picks.stage === props.state.stageInstanceId ? picks.choices : {}
  const setChoices = (next: Record<string, string>) => setPicks({ stage: props.state.stageInstanceId, choices: next })
  const away = actingFor(props.state, props.viewer.actingFor)
  if (!away) return <GmMovementList {...props} choices={choices} setChoices={setChoices} />
  return <MoveWindow key={away.key} state={props.state} combatant={away} sheet={movementSheetOf(away, props.roster)} commands={props.commands} named />
}
