import { Fragment } from 'react'
import { lubecCurrentValue } from '../../../ruleSets/lubec/derivations'
import { signed } from '../engine/attackFlow'
import { pairOf } from '../engine/pairs'
import type { CombatAttack, CombatState } from '../engine/types'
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
      <p className="contest-who"><b>{nameOf(state, key)}</b><small>{side === 'target' ? 'Resisting' : attack.frozen!.choice.maneuver === 'breakFree' ? 'Breaking free' : 'Attacking'}</small></p>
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

/** The Hold Level the maneuver started from: as it was recorded once it settled, else the hold as it stands. */
const levelBefore = (state: CombatState, attack: CombatAttack): number | null =>
  attack.maneuver?.hold?.before ?? pairOf(state, attack.attackerKey)?.level ?? null

/** Where a Break Free ends the hold: a Clinch at 0, a Ground hold at 0 with Escape or Reverse below it. */
function breakFreeEnds(state: CombatState, attack: CombatAttack): string {
  const kind = attack.maneuver?.hold?.kind ?? attack.maneuver?.grip?.kind ?? pairOf(state, attack.attackerKey)?.kind ?? 'clinch'
  return kind === 'ground' ? 'at 0 both are down and unheld, and below 0 they Escape or Reverse.' : 'at 0 the Clinch ends.'
}

/** What Impact does, by maneuver, in one line over the rolls. */
function contestWhy(state: CombatState, attack: CombatAttack): string {
  const attacker = nameOf(state, attack.attackerKey)
  const target = nameOf(state, attack.aim!.targetKey)
  const level = levelBefore(state, attack)
  switch (attack.frozen!.choice.maneuver) {
    case 'clinch': return `Impact 1 or more gets ${attacker} a hold on ${target}, at that Hold Level.`
    case 'pinMount': return `Impact 1 or more pins ${target} under ${attacker} on the ground, at that Hold Level. No Slam.`
    case 'tripThrow': return `Impact 1 or more takes ${target} down, unheld, on the Slam row it reaches once ${target}'s Blunt armor is off. ${attacker} stays standing.`
    case 'tackle': return `Impact 1 or more takes ${target} down with ${attacker} on top: once ${target}'s Blunt armor is off, one number picks the Slam row and the Hold Level. At -2 or less ${attacker} wipes out.`
    case 'tighten': return `Impact 1 or more adds to the Hold Level${level === null ? '' : ` of ${level}`}; anything less leaves the hold as it is.`
    case 'breakFree': return `${attacker}'s Impact comes off the Hold Level${level === null ? '' : ` of ${level}`}; ${breakFreeEnds(state, attack)} ${target} rolls nothing.`
    default: return `Impact 1 or more knocks ${theStack(disarmItemName(state, attack))} out of ${target}'s hands, onto the Floor.`
  }
}

/** Both Strength rolls side by side, the comparison, and what it did; a Break Free's one roll on its own. */
export function ContestStep(props: StepProps) {
  const { state, attack } = props
  const result = attack.maneuver?.result
  const oneSided = attack.frozen!.choice.maneuver === 'breakFree'
  return (
    <>
      <p className="check-why">{contestWhy(state, attack)}</p>
      <div className={`contest${oneSided ? ' one-sided' : ''}`}>
        <ContestSide props={props} side="attacker" />
        {oneSided ? null : <ContestSide props={props} side="target" />}
      </div>
      <ContestChips state={state} attack={attack} />
      {result ? <p className={`verdict ${TONES[attack.outcome ?? ''] ?? 'neutral'}`}>{result}</p> : null}
    </>
  )
}
