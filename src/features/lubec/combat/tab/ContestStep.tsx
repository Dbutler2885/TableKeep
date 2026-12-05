import { Fragment } from 'react'
import { lubecCurrentValue } from '../../../ruleSets/lubec/derivations'
import { signed } from '../engine/attackFlow'
import type { CombatAttack } from '../engine/types'
import { SegmentRoll } from './AttackBar'
import { disarmItemName } from './attackWords'
import { contestChips, contestTitle, isHidden } from './resultSequence'
import { ActFor, Refusal, StrengthControl, WaitWords } from './ResultSteps'
import { half, nameOf, sheetOf, working, type StepProps } from './resultStepReads'
import { RollBar } from './RollBar'
import { RollModeNote } from './RollModeNote'
import { useAct } from './useAct'

// A maneuver past Defense (R3, R6.3): both fighters roll Strength on one card,
// the attacker first and then the target to resist, each on their owner's
// seat. Everyone reads the comparison; an NPC's side shows only what it added
// or took off, because its die and Strength stay with the GM (R6.2).

type Side = 'attacker' | 'target'

const keyOf = (attack: CombatAttack, side: Side): string => (side === 'attacker' ? attack.attackerKey : attack.aim!.targetKey)
const STEP_OF: Readonly<Record<Side, string>> = { attacker: 'strength', target: 'resist' }


function ResistControl({ at, ...props }: StepProps & { at: number }) {
  const act = useAct()
  const target = props.attack.aim!.targetKey
  if (!working(props, target)) return <WaitWords state={props.state} owner={target} what="Strength to resist" />
  return <><SegmentRoll at={at} label="Roll Strength to resist" call disabled={act.busy} onRoll={(called) => act.run(() => props.controls.commands.resist(target, called))} /><Refusal refusal={act.refusal} /></>
}

/** The roller's current Strength as this viewer can read it, before the roll. */
function strengthBefore(props: StepProps, key: string): number | null {
  if (!props.controls) return null
  const read = sheetOf(props.state, key, props.controls)
  return read && lubecCurrentValue(read.sheet, 'Strength', read.modifiers)
}

/** What a hidden NPC side did, as R6.2's "NPC resistance −3". */
function hiddenWords(side: Side, name: string, contribution: number): string {
  return side === 'attacker' ? `The GM rolled it. ${name}'s Strength adds ${signed(contribution)}.` : `The GM rolled it. ${name}'s resistance −${contribution}.`
}

function SideRoll({ props, side }: { props: StepProps; side: Side }) {
  const { state, attack } = props
  const key = keyOf(attack, side)
  const name = nameOf(state, key)
  const rolled = attack.maneuver?.[side]
  if (side === 'target' && attack.maneuver?.targetIdle) return <p className="say">{name} cannot resist.</p>
  if (rolled && isHidden(rolled)) return <p className="say">{hiddenWords(side, name, rolled.contribution)}</p>
  if (rolled) return <><RollBar value={rolled.strength} tag="STR" roll={rolled} controls={null} /><RollModeNote roll={rolled} kept={rolled.roll} /></>
  if (!(props.active && attack.step === STEP_OF[side])) return <p className="note">Rolls after {nameOf(state, attack.attackerKey)}.</p>
  const value = working(props, key) ? strengthBefore(props, key) : null
  const Control = side === 'attacker' ? StrengthControl : ResistControl
  const control = <Control {...props} at={half(value ?? 100)} />
  return value === null ? <div className="roll-controls">{control}</div> : <RollBar value={value} tag="STR" controls={control} />
}

function ContestSide({ props, side }: { props: StepProps; side: Side }) {
  const { state, attack } = props
  const key = keyOf(attack, side)
  return (
    <section className="contest-side" aria-label={`${nameOf(state, key)}, ${side === 'attacker' ? 'attacking' : 'resisting'}`}>
      <p className="contest-who"><b>{nameOf(state, key)}</b><small>{side === 'attacker' ? 'Attacking' : 'Resisting'}</small></p>
      <p className="say"><b>{contestTitle(side, attack.maneuver?.[side], side === 'target' && attack.maneuver?.targetIdle === true)}</b></p>
      <SideRoll props={props} side={side} />
      {/* The GM may roll for an absent player only on that side's own turn. */}
      {props.active && attack.step === STEP_OF[side] && !working(props, key) ? <ActFor state={state} controls={props.controls} owner={key} /> : null}
    </section>
  )
}

function ContestChips({ state, attack }: Pick<StepProps, 'state' | 'attack'>) {
  const chips = contestChips(attack, nameOf(state, attack.attackerKey), nameOf(state, attack.aim!.targetKey))
  return (
    <div className="impact">
      {chips.map((chip) => <Fragment key={chip.term}>{chip.op ? <span className="op">{chip.op}</span> : null}<dl className={`chip ${chip.cls}`}><dt>{chip.term}</dt><dd>{chip.value}</dd></dl></Fragment>)}
    </div>
  )
}

/** "the Knife", or a counted stack as it is: "3 × Dart". */
const theStack = (name: string): string => (/^\d+ × /.test(name) ? name : `the ${name}`)

const TONES: Readonly<Record<string, string>> = { succeeded: 'ok', failed: 'bad', interrupted: 'bad' }

/** Both Strength rolls side by side, the comparison, and what it did. */
export function ContestStep(props: StepProps) {
  const { state, attack } = props
  const target = nameOf(state, attack.aim!.targetKey)
  const result = attack.maneuver?.result
  return (
    <>
      <p className="check-why">Impact 1 or more knocks {theStack(disarmItemName(state, attack))} out of {target}&apos;s hands, onto the Floor.</p>
      <div className="contest">
        <ContestSide props={props} side="attacker" />
        <ContestSide props={props} side="target" />
      </div>
      <ContestChips state={state} attack={attack} />
      {result ? <p className={`verdict ${TONES[attack.outcome ?? ''] ?? 'neutral'}`}>{result}</p> : null}
    </>
  )
}
