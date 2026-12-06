import { RollModeNote } from './RollModeNote'
import type { ReactNode } from 'react'
import { aimDefense } from '../engine/attackAim'
import type { CombatAttack, CombatAttackRoll, CombatFrozenAim, CombatState } from '../engine/types'
import { AttackBar, QualityCall } from './AttackBar'
import { attackSegments, segmentMiddle } from './attackDraft'
import { attackVerdict, combatantName, disarmItemName, evasionWords, pairWords } from './attackWords'
import { AttackMatchup } from './AttackMatchup'
import { CombatStepper, CombatWindow } from './CombatParts'
import { CatchStep, CheckStep, DefenseStep, LocationStep, SlamStep, WoundStep, type StepControls, type StepProps } from './ResultSteps'
import { activeCard, cardName, isHidden, resultProgress, stillToCome, type ResultStep } from './resultSequence'
import { ContestStep } from './ContestStep'
import { GripStep } from './GripStep'
import { completedResultText } from './completedResultText'
import { ResultsCard } from './ResultsCard'

type Rolled = CombatAttack & { frozen: CombatFrozenAim; roll: CombatAttackRoll }

function RollQuality({ roll, at }: { roll: CombatAttackRoll; at: number }) {
  return roll.quality === null ? null : <QualityCall at={at} quality={roll.quality} />
}

/** Human Shield (R5.1): the miss at the Holder became one hit at Quality 0 on the fighter they hold. */
function ShieldNote({ state, attack }: { state: CombatState; attack: Rolled }) {
  if (!attack.shield) return null
  const held = combatantName(state, attack.aim!.targetKey)
  return <p className="verdict ok">Human Shield: {held} is in the way. The miss at {combatantName(state, attack.shield.holderKey)} hits {held} at Quality 0.</p>
}

/** The result sequence's first step: the locked split, the roll on it, and what it means; for an NPC's maneuver, only what it did. */
function AttackRollBody({ state, attack }: { state: CombatState; attack: Rolled }) {
  return isHidden(attack.roll) ? <HiddenRollBody state={state} attack={attack} /> : <ShownRollBody state={state} attack={attack} />
}

/** An NPC's roll as the table reads it: rolled by the GM, and only whether it hit. */
function HiddenRollBody({ state, attack }: { state: CombatState; attack: Rolled }) {
  return (
    <>
      <p className="say"><b>{combatantName(state, attack.attackerKey)}</b> rolled Handle. The GM rolled it.</p>
      <p className={`verdict ${attack.roll.hit ? 'ok' : 'bad'}`}>{attackVerdict(attack.roll)}</p>
      <ShieldNote state={state} attack={attack} />
    </>
  )
}

function ShownRollBody({ state, attack }: { state: CombatState; attack: Rolled }) {
  const segments = attackSegments(attack.frozen.total, aimDefense(attack.aim!), attack.range, attack.evasion?.penalty ?? 0)
  const at = segmentMiddle(segments.attackFrom, segments.attackWidth)
  return (
    <>
      <AttackBar segments={segments} roll={attack.roll} controls={<RollQuality roll={attack.roll} at={at} />} />
      {attack.evasion ? <p className="say">{evasionWords(attack.evasion)}</p> : null}
      <RollModeNote roll={attack.roll} kept={attack.roll.roll} />
      <p className={`verdict ${attack.roll.hit ? 'ok' : 'bad'}`}>{attackVerdict(attack.roll)}</p>
      <ShieldNote state={state} attack={attack} />
    </>
  )
}

const STEP_BODIES: Readonly<Record<Exclude<ResultStep, 'attack'>, (props: StepProps) => ReactNode>> = {
  defense: DefenseStep, catch: CatchStep, location: LocationStep, wound: WoundStep, check: CheckStep, contest: ContestStep, grip: GripStep, slam: SlamStep,
}

/** Who each card belongs to: the defender for Defense and the catch, otherwise the attacker. */
const TARGET_CARDS: readonly ResultStep[] = ['defense', 'catch', 'check']
/** The Strength contest belongs to whoever rolls next: the attacker, then the target resisting. */
function ownerOf(attack: CombatAttack, card: ResultStep): string {
  // The grip is the holder's: the attacker after a Clinch or Tighten, the one they hold after a Break Free.
  if (card === 'grip') return attack.maneuver!.grip!.holderKey
  return TARGET_CARDS.includes(card) || (card === 'contest' && attack.step === 'resist') ? attack.aim!.targetKey : attack.attackerKey
}

type CardProps = { state: CombatState; attack: Rolled; card: ResultStep; index: number; controls: StepControls | null }

function StepCard({ state, attack, card, index, controls }: CardProps) {
  const active = activeCard(attack) === card
  const Body = card === 'attack' ? null : STEP_BODIES[card]
  const heading = <span><span className="no">{index + 1}</span>{cardName(attack, card)}</span>
  const owner = combatantName(state, ownerOf(attack, card))
  const targetOwned = TARGET_CARDS.includes(card)
  const body = <div className="sb">{Body ? <Body state={state} attack={attack} controls={controls} active={active} /> : <AttackRollBody state={state} attack={attack} />}</div>
  if (!active) return (
    <details className="st completed">
      <summary className="sh">{heading}<span className="step-result">{completedResultText(attack, card)}</span>{targetOwned ? <span className="step-owner">{owner}</span> : null}<span className="step-reveal">Details <i aria-hidden="true" /></span></summary>
      {body}
    </details>
  )
  return (
    <div className="st active">
      <div className="sh">{heading}<span>{owner}</span></div>
      {body}
    </div>
  )
}

/** What is still to come while the attack is open; once it closes, the Results stop. */
function ResultEnd({ state, attack, controls }: { state: CombatState; attack: Rolled; controls: StepControls | null }) {
  const later = stillToCome(attack)
  if (later) return <p className="later">{later}</p>
  return attack.closed ? <ResultsCard state={state} attack={attack} controls={controls} /> : null
}

/** "Slash · Knife", "Disarm · the Knife", or a hold maneuver's own name. */
function matchupContext(state: CombatState, attack: Rolled): string {
  const { choice } = attack.frozen
  if (choice.maneuver === 'disarm') return `${choice.name} · ${disarmItemName(state, attack)}`
  if (choice.maneuver) return choice.name
  const words = pairWords(choice.name, attack.frozen.weaponName)
  return attack.shield ? `${words} · aimed at ${combatantName(state, attack.shield.holderKey)}` : words
}

const rolled = (attack: CombatAttack): attack is Rolled => attack.frozen != null && attack.roll != null

/** An Action that closed without a roll, such as a Release: who did it to whom, and its Results. */
function UnrolledResult({ state, attack, controls }: { state: CombatState; attack: CombatAttack; controls: StepControls | null }) {
  return (
    <CombatWindow title="Result" stepper={<CombatStepper steps={['Results']} now={0} />}>
      <AttackMatchup attacker={combatantName(state, attack.attackerKey)} target={combatantName(state, attack.aim?.targetKey)} compact />
      <p className="matchup-context">{attack.frozen!.choice.name}</p>
      <div className="seq"><ResultsCard state={state} attack={attack} controls={controls} /></div>
    </CombatWindow>
  )
}

/**
 * Watched by everyone: completed steps collapse, and the current step stays expanded in rust
 * with controls only for its owner. Earlier details remain available without repeating their controls.
 */
export function AttackResult({ state, attack, controls = null }: { state: CombatState; attack: CombatAttack; controls?: StepControls | null }) {
  if (!rolled(attack)) return attack.closed && attack.frozen ? <UnrolledResult state={state} attack={attack} controls={controls} /> : null
  const attacker = combatantName(state, attack.attackerKey)
  const progress = resultProgress(attack)
  return (
    <CombatWindow title="Result" stepper={<CombatStepper steps={progress.steps} now={progress.now} />}>
      <AttackMatchup attacker={attacker} target={combatantName(state, attack.aim?.targetKey)} compact />
      <p className="matchup-context">{matchupContext(state, attack)}</p>
      <div className="seq">
        {progress.cards.map((card, index) => <StepCard key={card} state={state} attack={attack} card={card} index={index} controls={controls} />)}
        <ResultEnd state={state} attack={attack} controls={controls} />
      </div>
    </CombatWindow>
  )
}
