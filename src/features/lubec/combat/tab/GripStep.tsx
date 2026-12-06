import { useState } from 'react'
import { holdRow, holdRowWords } from '../engine/holdRows'
import { gripChoices, type CombatGripOption } from '../engine/holds'
import type { CombatAttack, CombatHand, CombatState } from '../engine/types'
import { ActFor, Refusal } from './ResultSteps'
import { nameOf, sheetOf, working, type StepControls, type StepProps } from './resultStepReads'
import { useAct } from './useAct'

// The holder's grip (R2.3, R4.2, R4.4, R4.5, R4.7): the rows the Hold Level
// allows, each with the Hold Level it records, the arms it pins and anything it
// needs dropped to the Floor first. Below 0 on the ground, Bottom chooses Escape
// or a Reversal's hold. The card offers what the command will accept.

const ARMS: readonly { hand: CombatHand; label: string }[] = [{ hand: 'left', label: 'Left arm' }, { hand: 'right', label: 'Right arm' }]

/** What the grip settles, said once over the rows. */
function gripWhy(state: CombatState, attack: CombatAttack): string {
  const { level, holderKey, mode } = attack.maneuver!.grip!
  const holder = nameOf(state, holderKey)
  if (mode === 'reverse') return `Break Free went ${level} past 0. ${holder} escapes, leaving both down and unheld, or reverses onto ${nameOf(state, attack.aim!.targetKey)} at Hold Level ${level} or a weaker hold.`
  if (mode === 'step') return `Break Free left Hold Level ${level}. ${holder} picks which hold it is now.`
  if (mode === 'tighten') return `Tighten reached Hold Level ${level}. ${holder} picks the hold; it never gets weaker.`
  const slam = attack.maneuver!.slam
  if (slam) return `Slam ${level}. ${holder} lands on top at Hold Level ${level}, or takes a weaker hold, which records a lower Hold Level. ${slam.row} stands either way.`
  return `Impact ${level}. ${holder} takes that hold, or a weaker one, which records a lower Hold Level.`
}

/** "Both hands · pins both arms · drops the Bat", in the row's own terms. */
function optionWords(option: CombatGripOption, names: (itemId: string) => string): string {
  const parts = [holdRowWords(holdRow(option.row))]
  if (option.drop === null) parts.push('no free hands for it')
  else if (option.drop.length) parts.push(`drops ${option.drop.map((id) => `the ${names(id)}`).join(' and ')}, free`)
  return parts.join(' · ')
}

/** The grip command's word for letting the hold go instead of taking one. */
const ESCAPE = 'escape'

type PickProps = { props: StepProps & { controls: StepControls }; holderKey: string }

function GripPick({ props, holderKey }: PickProps) {
  const { state, attack, controls } = props
  const act = useAct()
  const read = sheetOf(state, holderKey, controls)
  const choices = read ? gripChoices(state, attack, read.sheet, { fightId: controls.fightId, round: state.round }) : null
  const options = choices?.options ?? []
  const [picked, setPicked] = useState<string | null>(options.length === 1 && !choices?.escape ? options[0].row : null)
  const [pin, setPin] = useState<CombatHand | null>(null)
  if (!read || !choices) return <p className="note">Reading {nameOf(state, holderKey)}&apos;s sheet...</p>
  const names = (itemId: string) => read.sheet.gear.items.find((item) => item.id === itemId)?.name ?? 'held item'
  const option = options.find((entry) => entry.row === picked) ?? null
  const escaping = picked === ESCAPE
  // A row already holding one arm keeps that arm; a new Arm tied up or Mounted asks which.
  const asksArm = option?.pins === 1 && choices.current?.row !== option.row
  const ready = escaping || (option !== null && option.drop !== null && (!asksArm || pin !== null))
  const held = nameOf(state, attack.maneuver!.grip!.mode === 'step' ? attack.attackerKey : attack.aim!.targetKey)
  const ground = choices.kind === 'ground'
  const armWords = `Which of ${held}'s arms to ${ground ? 'trap under a knee' : 'tie up'}`
  const take = () => act.run(() => controls.commands.grip(holderKey, escaping ? { row: ESCAPE, drop: [] } : { row: option!.row, ...(asksArm ? { pin: pin! } : {}), drop: option!.drop! }))
  return (
    <div className="grip-pick">
      <div className="modes" role="radiogroup" aria-label="The hold">
        {choices.escape ? (
          <button className="mode" type="button" role="radio" aria-checked={escaping} disabled={act.busy} onClick={() => setPicked(ESCAPE)}>
            <b>Escape</b><small>{ground ? 'Both down, unheld' : 'Nobody holds anybody'}</small>
          </button>
        ) : null}
        {options.map((entry) => (
          <button className="mode" type="button" role="radio" key={entry.row} aria-checked={picked === entry.row} disabled={entry.drop === null || act.busy} onClick={() => setPicked(entry.row)}>
            <b>{holdRow(entry.row).label}</b><small>{ground ? 'Ground' : 'Clinch'} {entry.level} · {optionWords(entry, names)}</small>
          </button>
        ))}
      </div>
      {option ? <p className="note">{holdRow(option.row).effect}</p> : null}
      {asksArm ? (
        <>
          <span className="label">{armWords}</span>
          <div className="modes arms" role="radiogroup" aria-label={armWords}>
            {ARMS.map((arm) => <button className="mode" type="button" role="radio" key={arm.hand} aria-checked={pin === arm.hand} disabled={act.busy} onClick={() => setPin(arm.hand)}><b>{arm.label}</b></button>)}
          </div>
        </>
      ) : null}
      <p className="grip-take"><button type="button" className="btn" disabled={!ready || act.busy} onClick={take}>{escaping ? 'Escape' : 'Take the hold'}</button></p>
      <Refusal refusal={act.refusal} />
    </div>
  )
}

/** The holder chooses the hold; everyone else reads the choice once it is made. */
export function GripStep(props: StepProps) {
  const { state, attack } = props
  const grip = attack.maneuver!.grip!
  const holder = nameOf(state, grip.holderKey)
  if (attack.closed) return <p className="verdict ok">{attack.maneuver!.result}</p>
  return (
    <>
      <p className="check-why">{gripWhy(state, attack)}</p>
      {working(props, grip.holderKey) ? <GripPick props={props} holderKey={grip.holderKey} /> : <p className="say">Waiting for {state.combatants.find((entry) => entry.key === grip.holderKey)!.kind === 'npc' ? `the GM to choose ${holder}'s hold` : `${holder} to choose the hold`}.</p>}
      {props.active && !working(props, grip.holderKey) ? <ActFor state={state} controls={props.controls} owner={grip.holderKey} verb="Choose" /> : null}
    </>
  )
}
