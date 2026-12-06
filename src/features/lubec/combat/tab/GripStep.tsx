import { useState } from 'react'
import { holdRow, holdRowWords } from '../engine/holdRows'
import { gripChoices, type CombatGripOption } from '../engine/holds'
import type { LubecCharacterSheet } from '../../../ruleSets/lubec/characterRecord'
import type { CombatAttack, CombatGripMode, CombatHand, CombatSlam, CombatState } from '../engine/types'
import { ActFor, Refusal } from './ResultSteps'
import { combatantOf, nameOf, sheetOf, working, type StepControls, type StepProps } from './resultStepReads'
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
  if (mode === 'new') return newGripWhy(holder, level, attack.maneuver!.slam)
  return GRIP_WHY[mode](holder, level, nameOf(state, attack.aim!.targetKey))
}

/** A changed hold's grip, by how it changed. */
const GRIP_WHY: Readonly<Record<Exclude<CombatGripMode, 'new'>, (holder: string, level: number, target: string) => string>> = {
  reverse: (holder, level, target) => `Break Free went ${level} past 0. ${holder} escapes, leaving both down and unheld, or reverses onto ${target} at Hold Level ${level} or a weaker hold.`,
  step: (holder, level) => `Break Free left Hold Level ${level}. ${holder} picks which hold it is now.`,
  tighten: (holder, level) => `Tighten reached Hold Level ${level}. ${holder} picks the hold; it never gets weaker.`,
}

/** A new hold's grip: a grab's Impact, or a Tackle's Slam, whose row stands whatever the hold. */
function newGripWhy(holder: string, level: number, slam: CombatSlam | null | undefined): string {
  if (slam) return `Slam ${level}. ${holder} lands on top at Hold Level ${level}, or takes a weaker hold, which records a lower Hold Level. ${slam.row} stands either way.`
  return `Impact ${level}. ${holder} takes that hold, or a weaker one, which records a lower Hold Level.`
}

/** "Both hands · pins both arms · drops the Bat", in the row's own terms. */
function optionWords(option: CombatGripOption, names: (itemId: string) => string): string {
  return [holdRowWords(holdRow(option.row)), ...dropWords(option.drop, names)].join(' · ')
}

function dropWords(drop: string[] | null, names: (itemId: string) => string): string[] {
  if (drop === null) return ['no free hands for it']
  return drop.length ? [`drops ${drop.map((id) => `the ${names(id)}`).join(' and ')}, free`] : []
}

/** The grip command's word for letting the hold go instead of taking one. */
const ESCAPE = 'escape'

type PickProps = { props: StepProps & { controls: StepControls }; holderKey: string }
type Choices = ReturnType<typeof gripChoices>

/** The holder's sheet first: the rows it can take depend on what is in their hands. */
function GripPick({ props, holderKey }: PickProps) {
  const read = sheetOf(props.state, holderKey, props.controls)
  if (!read) return <p className="note">Reading {nameOf(props.state, holderKey)}&apos;s sheet...</p>
  return <GripForm props={props} holderKey={holderKey} sheet={read.sheet} />
}

/** The one row offered, picked already, unless Escape is the other way out. */
const firstPick = (choices: Choices): string | null => (choices.options.length === 1 && !choices.escape ? choices.options[0].row : null)

/** A row already holding one arm keeps that arm; a new Arm tied up or Mounted asks which. */
const asksForArm = (option: CombatGripOption | null, choices: Choices): boolean => option?.pins === 1 && choices.current?.row !== option.row

/** Whether the pick can be taken: Escape, or a row with hands for it and its arm named when it asks one. */
function gripReady(escaping: boolean, option: CombatGripOption | null, asksArm: boolean, pin: CombatHand | null): boolean {
  if (escaping) return true
  return option !== null && option.drop !== null && (!asksArm || pin !== null)
}

/** An item's name on the holder's sheet, for what a row drops. */
const itemNames = (sheet: LubecCharacterSheet) => (itemId: string): string => sheet.gear.items.find((item) => item.id === itemId)?.name ?? 'held item'

/** "Which of Wayne's arms to tie up", or to trap under a knee on the ground. */
const armQuestion = (state: CombatState, attack: CombatAttack, ground: boolean): string =>
  `Which of ${heldName(state, attack)}'s arms to ${ground ? 'trap under a knee' : 'tie up'}`

/** Who a row's pins land on: the attacker held after a Break Free steps the hold down, else the target. */
const heldName = (state: CombatState, attack: CombatAttack): string =>
  nameOf(state, attack.maneuver!.grip!.mode === 'step' ? attack.attackerKey : attack.aim!.targetKey)

type GripPayload = Parameters<StepControls['commands']['grip']>[1]

function gripPayload(escaping: boolean, option: CombatGripOption | null, asksArm: boolean, pin: CombatHand | null): GripPayload {
  if (escaping) return { row: ESCAPE, drop: [] }
  return { row: option!.row, ...(asksArm ? { pin: pin! } : {}), drop: option!.drop! }
}

function GripForm({ props, holderKey, sheet }: PickProps & { sheet: LubecCharacterSheet }) {
  const { state, attack, controls } = props
  const act = useAct()
  const choices = gripChoices(state, attack, sheet, { fightId: controls.fightId, round: state.round })
  const [picked, setPicked] = useState<string | null>(firstPick(choices))
  const [pin, setPin] = useState<CombatHand | null>(null)
  const names = itemNames(sheet)
  const option = choices.options.find((entry) => entry.row === picked) ?? null
  const escaping = picked === ESCAPE
  const asksArm = asksForArm(option, choices)
  const ground = choices.kind === 'ground'
  const armWords = armQuestion(state, attack, ground)
  const take = () => act.run(() => controls.commands.grip(holderKey, gripPayload(escaping, option, asksArm, pin)))
  return (
    <div className="grip-pick">
      <div className="modes" role="radiogroup" aria-label="The hold">
        <EscapeChoice shown={choices.escape} ground={ground} checked={escaping} busy={act.busy} onPick={() => setPicked(ESCAPE)} />
        {choices.options.map((entry) => <GripChoice key={entry.row} option={entry} ground={ground} checked={picked === entry.row} busy={act.busy} names={names} onPick={() => setPicked(entry.row)} />)}
      </div>
      {option ? <p className="note">{holdRow(option.row).effect}</p> : null}
      {asksArm ? <ArmPick words={armWords} pin={pin} busy={act.busy} onPin={setPin} /> : null}
      <p className="grip-take"><button type="button" className="btn" disabled={!gripReady(escaping, option, asksArm, pin) || act.busy} onClick={take}>{escaping ? 'Escape' : 'Take the hold'}</button></p>
      <Refusal refusal={act.refusal} />
    </div>
  )
}

type ChoiceProps = { ground: boolean; checked: boolean; busy: boolean; onPick: () => void }

function EscapeChoice({ shown, ground, checked, busy, onPick }: ChoiceProps & { shown: boolean }) {
  if (!shown) return null
  return (
    <button className="mode" type="button" role="radio" aria-checked={checked} disabled={busy} onClick={onPick}>
      <b>Escape</b><small>{ground ? 'Both down, unheld' : 'Nobody holds anybody'}</small>
    </button>
  )
}

function GripChoice({ option, ground, checked, busy, names, onPick }: ChoiceProps & { option: CombatGripOption; names: (itemId: string) => string }) {
  return (
    <button className="mode" type="button" role="radio" aria-checked={checked} disabled={option.drop === null || busy} onClick={onPick}>
      <b>{holdRow(option.row).label}</b><small>{ground ? 'Ground' : 'Clinch'} {option.level} · {optionWords(option, names)}</small>
    </button>
  )
}

export function ArmPick({ words, pin, busy, onPin }: { words: string; pin: CombatHand | null; busy: boolean; onPin: (hand: CombatHand) => void }) {
  return (
    <>
      <span className="label">{words}</span>
      <div className="modes arms" role="radiogroup" aria-label={words}>
        {ARMS.map((arm) => <button className="mode" type="button" role="radio" key={arm.hand} aria-checked={pin === arm.hand} disabled={busy} onClick={() => onPin(arm.hand)}><b>{arm.label}</b></button>)}
      </div>
    </>
  )
}

/** "Waiting for the GM to choose Roy's hold", or for a player to choose it. */
function waitingWords(state: CombatState, holderKey: string): string {
  const holder = combatantOf(state, holderKey)
  return holder.kind === 'npc' ? `the GM to choose ${holder.name}'s hold` : `${holder.name} to choose the hold`
}

/** The holder chooses the hold; everyone else reads the choice once it is made. */
export function GripStep(props: StepProps) {
  const { state, attack } = props
  const grip = attack.maneuver!.grip!
  if (attack.closed) return <p className="verdict ok">{attack.maneuver!.result}</p>
  const mine = working(props, grip.holderKey)
  return (
    <>
      <p className="check-why">{gripWhy(state, attack)}</p>
      {mine ? <GripPick props={props} holderKey={grip.holderKey} /> : <p className="say">Waiting for {waitingWords(state, grip.holderKey)}.</p>}
      {props.active && !mine ? <ActFor state={state} controls={props.controls} owner={grip.holderKey} verb="Choose" /> : null}
    </>
  )
}
