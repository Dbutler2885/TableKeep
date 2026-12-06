import { Fragment } from 'react'
import { lubecCurrentValue } from '../../../ruleSets/lubec/derivations'
import { signed } from '../engine/attackFlow'
import { pairOf } from '../engine/pairs'
import type { CombatAttack, CombatManeuver, CombatPairKind, CombatState } from '../engine/types'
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

/** What a side that will not roll on this card says instead: the target cannot resist, or the GM rolled it out of sight. */
function settledWords(attack: CombatAttack, side: Side, name: string): string | null {
  if (side === 'target' && attack.maneuver?.targetIdle) return `${name} cannot resist.`
  const rolled = attack.maneuver?.[side]
  return isHidden(rolled) ? hiddenWords(side, name, rolled!.contribution) : null
}

/** Whether this side's own roll is the one the card waits on now. */
const sideDue = (props: StepProps, side: Side): boolean => props.active && props.attack.step === STEP_OF[side]

function SideRoll({ props, side }: { props: StepProps; side: Side }) {
  const { state, attack } = props
  const settled = settledWords(attack, side, nameOf(state, keyOf(attack, side)))
  if (settled) return <p className="say">{settled}</p>
  const rolled = attack.maneuver?.[side]
  if (rolled) return <><RollBar value={rolled.strength} tag="STR" roll={rolled} controls={null} /><RollModeNote roll={rolled} kept={rolled.roll} /></>
  if (!sideDue(props, side)) return <p className="note">Rolls after {nameOf(state, attack.attackerKey)}.</p>
  return <SideControl props={props} side={side} />
}

/** The side's Roll, on its Strength bar when this viewer can read the sheet. */
function SideControl({ props, side }: { props: StepProps; side: Side }) {
  const key = keyOf(props.attack, side)
  const value = working(props, key) ? strengthBefore(props, key) : null
  const Control = side === 'attacker' ? StrengthControl : ResistControl
  const control = <Control {...props} at={half(value ?? 100)} />
  return value === null ? <div className="roll-controls">{control}</div> : <RollBar value={value} tag="STR" controls={control} />
}

/** "Resisting", "Breaking free", "Attacking". */
function sideWords(attack: CombatAttack, side: Side): string {
  if (side === 'target') return 'Resisting'
  return attack.frozen!.choice.maneuver === 'breakFree' ? 'Breaking free' : 'Attacking'
}

const idleSide = (attack: CombatAttack, side: Side): boolean => side === 'target' && attack.maneuver?.targetIdle === true

/** The GM may roll for an absent player only on that side's own turn. */
const actsFor = (props: StepProps, side: Side, key: string): boolean => sideDue(props, side) && !working(props, key)

function ContestSide({ props, side }: { props: StepProps; side: Side }) {
  const { state, attack } = props
  const key = keyOf(attack, side)
  return (
    <section className="contest-side" aria-label={`${nameOf(state, key)}, ${side === 'attacker' ? 'attacking' : 'resisting'}`}>
      <p className="contest-who"><b>{nameOf(state, key)}</b><small>{sideWords(attack, side)}</small></p>
      <p className="say"><b>{contestTitle(side, attack.maneuver?.[side], idleSide(attack, side))}</b></p>
      <SideRoll props={props} side={side} />
      {actsFor(props, side, key) ? <ActFor state={state} controls={props.controls} owner={key} /> : null}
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
const levelBefore = (state: CombatState, attack: CombatAttack): number | null => attack.maneuver?.hold?.before ?? levelNow(state, attack)

const levelNow = (state: CombatState, attack: CombatAttack): number | null => pairOf(state, attack.attackerKey)?.level ?? null

/** The kind of hold a Break Free works on: as it settled or waits on its grip, else the hold as it stands. */
const breakFreeKind = (state: CombatState, attack: CombatAttack): CombatPairKind =>
  settledKind(attack.maneuver) ?? pairOf(state, attack.attackerKey)?.kind ?? 'clinch'

const settledKind = (maneuver: CombatManeuver | null | undefined): CombatPairKind | undefined => maneuver?.hold?.kind ?? maneuver?.grip?.kind

/** Where a Break Free ends the hold: a Clinch at 0, a Ground hold at 0 with Escape or Reverse below it. */
const breakFreeEnds = (state: CombatState, attack: CombatAttack): string =>
  (breakFreeKind(state, attack) === 'ground' ? 'at 0 both are down and unheld, and below 0 they Escape or Reverse.' : 'at 0 the Clinch ends.')

type Why = { attacker: string; target: string; level: string; state: CombatState; attack: CombatAttack }

/** What Impact does, by maneuver, in one line over the rolls; anything else is a Disarm. */
const WHY: Readonly<Record<string, (why: Why) => string>> = {
  clinch: ({ attacker, target }) => `Impact 1 or more gets ${attacker} a hold on ${target}, at that Hold Level.`,
  pinMount: ({ attacker, target }) => `Impact 1 or more pins ${target} under ${attacker} on the ground, at that Hold Level. No Slam.`,
  tripThrow: ({ attacker, target }) => `Impact 1 or more takes ${target} down, unheld, on the Slam row it reaches once ${target}'s Blunt armor is off. ${attacker} stays standing.`,
  tackle: ({ attacker, target }) => `Impact 1 or more takes ${target} down with ${attacker} on top: once ${target}'s Blunt armor is off, one number picks the Slam row and the Hold Level. At -2 or less ${attacker} wipes out.`,
  tighten: ({ level }) => `Impact 1 or more adds to the Hold Level${level}; anything less leaves the hold as it is.`,
  breakFree: ({ attacker, target, level, state, attack }) => `${attacker}'s Impact comes off the Hold Level${level}; ${breakFreeEnds(state, attack)} ${target} rolls nothing.`,
}

const disarmWhy = ({ target, state, attack }: Why): string => `Impact 1 or more knocks ${theStack(disarmItemName(state, attack))} out of ${target}'s hands, onto the Floor.`

/** " of 4", or nothing when there is no hold to read. */
const ofLevel = (level: number | null): string => (level === null ? '' : ` of ${level}`)

function contestWhy(state: CombatState, attack: CombatAttack): string {
  const why = { attacker: nameOf(state, attack.attackerKey), target: nameOf(state, attack.aim!.targetKey), level: ofLevel(levelBefore(state, attack)), state, attack }
  return (WHY[attack.frozen!.choice.maneuver ?? ''] ?? disarmWhy)(why)
}

/** The settled maneuver's verdict, toned by how it ended. */
function Verdict({ attack }: { attack: CombatAttack }) {
  const result = attack.maneuver?.result
  return result ? <p className={`verdict ${TONES[attack.outcome ?? ''] ?? 'neutral'}`}>{result}</p> : null
}

/** Both Strength rolls side by side, the comparison, and what it did; a Break Free's one roll on its own. */
export function ContestStep(props: StepProps) {
  const { state, attack } = props
  const oneSided = attack.frozen!.choice.maneuver === 'breakFree'
  return (
    <>
      <p className="check-why">{contestWhy(state, attack)}</p>
      <div className={`contest${oneSided ? ' one-sided' : ''}`}>
        <ContestSide props={props} side="attacker" />
        {oneSided ? null : <ContestSide props={props} side="target" />}
      </div>
      <ContestChips state={state} attack={attack} />
      <Verdict attack={attack} />
    </>
  )
}
