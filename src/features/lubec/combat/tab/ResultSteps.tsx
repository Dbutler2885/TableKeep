import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { lubecCurrentValue, lubecEffectiveHandle } from '../../../ruleSets/lubec/derivations'
import { locName } from '../../../ruleSets/lubec/gear/gearRules'
import type { LubecWoundKind } from '../../../ruleSets/lubec/gear/gearRecord'
import type { LubecArmorZone } from '../../fight/lubecNpcFightSummary'
import type { LubecCombatant } from '../../fight/lubecFightRequest'
import { armorAtPart, hitQuality } from '../engine/attackFlow'
import { lubecPartDistances } from '../engine/hitLocation'
import type { CombatAttack, CombatState } from '../engine/types'
import { SegmentRoll } from './AttackBar'
import type { AttackAct } from './attackCommands'
import { combatFightCombatant } from './combatFightCombatants'
import { CombatArmorDoll, CombatDoll } from './CombatDoll'
import { LubecFightWearingContent } from '../../fight/LubecFightTargetContent'
import { catchFacts, catchVerdict, checkAsk, checkVerdict, defenseVerdict, impactChips, isHidden, slamBox, slamChips, slamZoneWhy, stopWords, strengthTitle, woundBox, type WoundBoxWords } from './resultSequence'
import { RollModeNote } from './RollModeNote'
import { RollBar } from './RollBar'
import { useAct } from './useAct'
import { declaredLine, isRoundAttack } from '../engine/roundAttacks'
import { combatantOf, half, nameOf, sheetOf, working, type StepControls, type StepProps } from './resultStepReads'

export type { StepControls, StepProps } from './resultStepReads'

const lower = (part: string) => locName(part).toLowerCase()

/** "Waiting for the GM to roll Roy's defense", as the mock-up says it, with the GM's way to act for an absent player. */
type WaitProps = { state: CombatState; controls: StepControls | null; owner: string; what: string }

export function WaitWords({ state, owner, what }: Omit<WaitProps, 'controls'>) {
  const combatant = combatantOf(state, owner)
  return <span className="plain-roll">{combatant.kind === 'npc' ? `Waiting for the GM to roll ${combatant.name}'s ${what}` : `Waiting for ${combatant.name} to roll`}</span>
}

export function ActFor({ state, controls, owner, verb = 'Roll' }: Omit<WaitProps, 'what'> & { verb?: string }) {
  const combatant = combatantOf(state, owner)
  if (!controls?.isGm || combatant.kind !== 'character') return null
  return <p className="note"><button type="button" className="linkish" onClick={() => controls.onActFor(owner)}>Away from the table? {verb} for {combatant.name}</button></p>
}

export function Waiting(props: WaitProps) {
  return <><WaitWords {...props} /><ActFor {...props} /></>
}

/** A step's Roll button: pressed once, it waits on the table and shows a refusal. */
export function Refusal({ refusal }: { refusal: string | null }) {
  return refusal ? <div className="notice hot" role="alert"><span>{refusal}</span></div> : null
}


const handlePool = (state: CombatState, key: string, controls: StepControls): number | null => {
  const read = sheetOf(state, key, controls)
  return read && lubecEffectiveHandle(read.sheet, read.modifiers)
}

type SplitProps = { state: CombatState; attack: CombatAttack; controls: StepControls; pool: number }

/** The defender's grant-local split: Defense in tens on their own Handle, or Full Defense, naming this attacker. */
/** Show the table the split being chosen, so every seat sees what the defender keeps before the roll. */
function useSplitSync(attack: CombatAttack, split: { amount: number; full: boolean }, send: (split: { amount: number; full: boolean }) => AttackAct) {
  const sent = useRef<string | null>(null)
  const key = JSON.stringify([split.amount, split.full])
  const held = JSON.stringify([attack.defenseSplit?.amount, attack.defenseSplit?.full])
  useEffect(() => {
    if (key === held || sent.current === key) return
    sent.current = key
    const [amount, full] = JSON.parse(key) as [number, boolean]
    void send({ amount, full })
  }, [key, held, send])
}

const tensOf = (pool: number) => Math.floor(pool / 10) * 10

/** The defender's draft: what the table already holds, or every whole ten of their Handle. */
function useDefenseDraft(attack: CombatAttack, pool: number) {
  const held = attack.defenseSplit
  const [amount, setAmount] = useState(held ? held.amount : tensOf(pool))
  const [full, setFull] = useState(held?.full === true)
  const move = (next: number) => setAmount(Math.max(0, Math.min(tensOf(pool), Math.round(next / 10) * 10)))
  return { split: { amount: full ? pool : amount, full }, value: full ? Math.min(100, pool + 10) : amount, full, setFull, move }
}

function DefenseSplit({ state, attack, controls, pool }: SplitProps) {
  const { split, value, full, setFull, move } = useDefenseDraft(attack, pool)
  const act = useAct()
  const defender = attack.aim!.targetKey
  useSplitSync(attack, split, useCallback((next) => controls.commands.split(defender, next), [controls.commands, defender]))
  const roll = <SegmentRoll at={half(value)} label={value ? 'Roll Defense' : 'No Defense'} call={value > 0} disabled={act.busy} onRoll={(called) => act.run(() => controls.commands.defend(defender, split, called))} />
  return (
    <>
      <Refusal refusal={act.refusal} />
      <p className="say">Split your Handle for Defense against <b>{nameOf(state, attack.attackerKey)}</b>.</p>
      <label className="fdcheck"><input type="checkbox" checked={full} onChange={(event) => setFull(event.target.checked)} /> Full Defense <b className="fd10">+10</b></label>
      <RollBar value={value} tag="DEF" bonus={full} onMove={full ? undefined : move} controls={roll} />
    </>
  )
}

function DefenseLive(props: StepProps & { controls: StepControls }) {
  const defender = props.attack.aim!.targetKey
  const pool = handlePool(props.state, defender, props.controls)
  if (pool === null) return <p className="note">Reading {nameOf(props.state, defender)}&apos;s sheet...</p>
  return <DefenseSplit state={props.state} attack={props.attack} controls={props.controls} pool={pool} />
}

/** The defender's roll on its bar, or for an NPC's maneuver Defense only who rolled it: the GM keeps the die and the number. */
function DefenseRoll({ state, attack }: Pick<StepProps, 'state' | 'attack'>) {
  const defense = attack.defense!
  const defender = nameOf(state, attack.aim!.targetKey)
  if (isHidden(defense)) return <p className="say"><b>{defender}</b> rolled {defense.full ? 'Full ' : ''}Defense against {nameOf(state, attack.attackerKey)}. The GM rolled it.</p>
  return (
    <>
      <p className="say"><b>{defender}</b> kept {defense.amount} for {defense.full ? 'Full ' : ''}Defense against {nameOf(state, attack.attackerKey)}.</p>
      <RollBar value={defense.value} tag="DEF" bonus={defense.full} roll={defense} controls={null} />
      <RollModeNote roll={defense} kept={defense.roll} />
    </>
  )
}

function DefenseRolled({ state, attack }: Pick<StepProps, 'state' | 'attack'>) {
  const defense = attack.defense!
  const net = attack.net!
  return (
    <>
      <DefenseRoll state={state} attack={attack} />
      <p className={`verdict ${defense.success ? 'ok' : 'bad'}`}>{defenseVerdict(defense)}</p>
      <div className="chips"><dl className="chip"><dt>Attack Quality</dt><dd>{hitQuality(attack)}</dd></dl><span className="op">−</span><dl className="chip armor"><dt>Defense</dt><dd>{defense.removes}</dd></dl><span className="op">=</span><dl className="chip on"><dt>Left</dt><dd>{net}</dd></dl></div>
      <StopWords attack={attack} />
    </>
  )
}

/** "Down to 0. The throw is dodged." once a successful Defense takes the quality to 0 or below. */
function StopWords({ attack }: { attack: CombatAttack }) {
  const words = stopWords(attack)
  return words ? <p className="say"><b>{words.title}</b> {words.text}</p> : null
}

function DefenseResult({ state, attack }: Pick<StepProps, 'state' | 'attack'>) {
  if (attack.defense) return <DefenseRolled state={state} attack={attack} />
  return <p className="say"><b>{nameOf(state, attack.aim!.targetKey)}</b> kept no Defense against {nameOf(state, attack.attackerKey)}.</p>
}

/** What the table sees while the defender chooses: what they keep against this attacker, on its bar, and who rolls it. */
function DefensePending(props: StepProps) {
  const defender = props.attack.aim!.targetKey
  const split = props.attack.defenseSplit
  const wait = <WaitWords state={props.state} owner={defender} what="defense" />
  const actFor = <ActFor state={props.state} controls={props.controls} owner={defender} />
  if (!split) return <><p className="say"><b>{nameOf(props.state, defender)}</b> is choosing what to keep for Defense against {nameOf(props.state, props.attack.attackerKey)}.</p><div className="roll-controls">{wait}</div>{actFor}</>
  const value = split.full ? Math.min(100, split.amount + 10) : split.amount
  return (
    <>
      <p className="say"><b>{nameOf(props.state, defender)}</b> kept {split.amount} for {split.full ? 'Full ' : ''}Defense against {nameOf(props.state, props.attack.attackerKey)}.</p>
      <RollBar value={value} tag="DEF" bonus={split.full} controls={wait} />
      {actFor}
    </>
  )
}

/** The defender's Roll on their declared line. */
function RollDeclared({ props, line }: { props: StepProps & { controls: StepControls }; line: DeclaredLine }) {
  const act = useAct()
  const defender = props.attack.aim!.targetKey
  const value = declaredValue(line)
  return (
    <>
      <SegmentRoll at={half(value)} label="Roll Defense" call disabled={act.busy} onRoll={(called) => act.run(() => props.controls.commands.defend(defender, { amount: line.amount, full: line.full }, called))} />
      <Refusal refusal={act.refusal} />
    </>
  )
}

type DeclaredLine = NonNullable<ReturnType<typeof declaredLine>>
const declaredValue = (line: DeclaredLine): number => (line.full ? Math.min(100, line.amount + 10) : line.amount)

/** In a round the line was declared: the defender only rolls it, and everyone else sees it waiting. */
function DeclaredDefense(props: StepProps) {
  // A round's hit reaches Defense only when the target declared a line against this attacker.
  const line = declaredLine(props.state, props.attack)!
  const defender = props.attack.aim!.targetKey
  const live = working(props, defender)
  const controls = live ? <RollDeclared props={props} line={line} /> : <WaitWords state={props.state} owner={defender} what="defense" />
  return (
    <>
      <p className="say"><b>{nameOf(props.state, defender)}</b> kept {line.amount} for {line.full ? 'Full ' : ''}Defense against {nameOf(props.state, props.attack.attackerKey)}.</p>
      <RollBar value={declaredValue(line)} tag="DEF" bonus={line.full} controls={controls} />
      {live ? null : <ActFor state={props.state} controls={props.controls} owner={defender} />}
    </>
  )
}

export function DefenseStep(props: StepProps) {
  const defender = props.attack.aim!.targetKey
  if (props.attack.defense !== undefined || props.attack.step !== 'defense') return <DefenseResult state={props.state} attack={props.attack} />
  if (isRoundAttack(props.state, props.attack)) return <DeclaredDefense {...props} />
  if (working(props, defender)) return <DefenseLive {...props} controls={props.controls} />
  return <DefensePending {...props} />
}

function CatchChecks({ attack }: { attack: CombatAttack }) {
  const facts = catchFacts(attack)
  return (
    <>
      <ul className="checks"><li className="yes">It hit</li><li className="yes">Defense took it to {attack.net}{facts.below > 0 ? ' (below 0)' : ''}</li><li className="yes">A free hand</li><li className="yes">A catchable item: {facts.name.toLowerCase()}, {facts.base}%</li></ul>
      <div className="chips"><dl className="chip"><dt>{facts.name}</dt><dd>{facts.base}%</dd></dl><span className="op">+</span><dl className="chip"><dt>10 × below 0</dt><dd>{10 * facts.below}</dd></dl><span className="op">=</span><dl className="chip on"><dt>Catch chance</dt><dd>{attack.catchChance}%</dd></dl><span className="op cap">capped at 100%</span></div>
    </>
  )
}

function CatchControl(props: StepProps) {
  const act = useAct()
  const defender = props.attack.aim!.targetKey
  if (!working(props, defender)) return <Waiting state={props.state} controls={props.controls} owner={defender} what="catch" />
  return <><SegmentRoll at={half(props.attack.catchChance!)} label="Roll catch" disabled={act.busy} onRoll={() => act.run(() => props.controls!.commands.catchRoll(defender))} /><Refusal refusal={act.refusal} /></>
}

function CatchVerdict({ attack }: { attack: CombatAttack }) {
  const rolled = attack.catch
  if (!rolled) return null
  return <p className={`verdict ${rolled.success ? 'ok' : 'bad'}`}>{catchVerdict(rolled)}</p>
}

export function CatchStep(props: StepProps) {
  const waiting = !props.attack.catch && props.active
  return (
    <>
      <CatchChecks attack={props.attack} />
      <RollBar value={props.attack.catchChance!} tag="CATCH" roll={props.attack.catch} controls={waiting ? <CatchControl {...props} /> : null} />
      <CatchVerdict attack={props.attack} />
    </>
  )
}

function LocationLive(props: StepProps & { controls: StepControls }) {
  const landing = props.attack.landing!
  const [part, setPart] = useState(landing.start)
  const act = useAct()
  const distances = lubecPartDistances(landing.start)
  const reach = props.attack.net!
  return (
    <LocationLayout landing={landing.start} part={part} distances={distances} reach={reach} onPick={setPart} guard={guardOf(props)}>
      <p className="note">Move it one part per point of reach, 1 Impact each.</p>
      {part !== landing.start ? <p className="note"><button type="button" className="linkish" onClick={() => setPart(landing.start)}>Keep it on the {lower(landing.start)}</button></p> : null}
      <Refusal refusal={act.refusal} />
      <p className="hit-button"><button type="button" className="btn rust" disabled={act.busy} onClick={() => act.run(() => props.controls.commands.land(props.attack.attackerKey, part))}>Hit the {lower(part)}</button></p>
    </LocationLayout>
  )
}

/** Who is hit and what they wear against this attack's kind of wound. */
type Guard = { target: string; zones: readonly LubecArmorZone[]; kind: LubecWoundKind; wearer: LubecCombatant | null }

const guardOf = (props: StepProps): Guard => {
  const target = combatantOf(props.state, props.attack.aim!.targetKey)
  const wearer = props.controls ? combatFightCombatant(target, props.controls.roster) : null
  return { target: target.name, zones: target.armor, kind: props.attack.frozen!.choice.armor, wearer }
}

/** The small armor body beside what the target wears, as the sheet lists it; without a sheet to read, the armor body alone. */
function ArmorLook({ guard, part }: { guard: Guard; part: string }) {
  return (
    <div className="armor-look lubec-fight-content">
      <CombatArmorDoll zones={guard.zones} kind={guard.kind} chosen={part} />
      {guard.wearer ? <LubecFightWearingContent target={guard.wearer} /> : <div className="wearing"><div className="wear-head"><span>{guard.target}&apos;s armor</span></div><p className="none">{guard.zones.length ? 'The numbers on the body are what each part stops.' : 'Nothing that stops a wound.'}</p></div>}
    </div>
  )
}

type LayoutProps = { landing: string; part: string; distances: Record<string, number>; reach: number; guard: Guard; onPick: ((part: string) => void) | null; children: ReactNode }

function LocationLayout({ landing, part, distances, reach, guard, onPick, children }: LayoutProps) {
  const armor = armorAtPart(guard.zones, part, guard.kind)
  return (
    <div className="doll-step">
      <div>
        <CombatDoll start={landing} chosen={part} distances={distances} reach={reach} onPick={onPick} />
        <p className="map-legend"><span><i className="cross-key"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><circle cx="12" cy="12" r="6" /><path d="M1 12h22M12 1v22" /></svg></i>Landed</span><span><i className="reach-key" />In reach</span><span><i className="chosen-key" />Chosen</span></p>
      </div>
      <div>
        <p className="ask">It lands on {guard.target}&apos;s {lower(landing)}.</p>
        <div className="impact roll-chips"><dl className="chip"><dt>Quality left</dt><dd>{reach}</dd></dl><dl className="chip armor"><dt>Reach</dt><dd>{reach}</dd></dl></div>
        <p className="big-pick">{locName(part)}<span className="quality-left">Quality <span className="q">{reach - distances[part]}</span><span className="armor-here">Armor <span className="q">{armor}</span></span></span></p>
        {children}
        <ArmorLook guard={guard} part={part} />
      </div>
    </div>
  )
}

export function LocationStep(props: StepProps) {
  const landing = props.attack.landing!
  const guard = guardOf(props)
  const target = guard.target
  if (props.attack.step === 'location' && working(props, props.attack.attackerKey)) return <LocationLive {...props} controls={props.controls} />
  const part = landing.part ?? landing.start
  const words = landing.part ? <p className="verdict neutral">Hits {target}&apos;s {lower(part)}.</p> : <Waiting state={props.state} controls={props.controls} owner={props.attack.attackerKey} what="hit" />
  return <LocationLayout landing={landing.start} part={part} distances={lubecPartDistances(landing.start)} reach={props.attack.net!} guard={guard} onPick={null}>{words}</LocationLayout>
}

export function StrengthControl({ at, ...props }: StepProps & { at: number }) {
  const act = useAct()
  const attacker = props.attack.attackerKey
  if (!working(props, attacker)) return <Waiting state={props.state} controls={props.controls} owner={attacker} what="Strength" />
  return <><SegmentRoll at={at} label="Roll Strength" call disabled={act.busy} onRoll={(called) => act.run(() => props.controls.commands.strength(attacker, called))} /><Refusal refusal={act.refusal} /></>
}

/** Current Strength, from the roll once made, or from the attacker's sheet as this viewer reads it. */
function strengthOf(props: StepProps): number | null {
  if (props.attack.strength) return props.attack.strength.strength
  // Before the roll the attack is open, so the result shows with this viewer's controls.
  const read = sheetOf(props.state, props.attack.attackerKey, props.controls!)
  return read && lubecCurrentValue(read.sheet, 'Strength', read.modifiers)
}

function StrengthBar(props: StepProps) {
  const rolled = props.attack.strength
  const value = strengthOf(props)
  const control = rolled ? null : <StrengthControl {...props} at={half(value ?? 100)} />
  return (
    <>
      <p className="say"><b>{strengthTitle(rolled)}</b></p>
      {value === null ? <div className="roll-controls">{control}</div> : <RollBar value={value} tag="STR" roll={rolled} controls={control} />}
      <RollModeNote roll={rolled} kept={rolled?.roll} />
    </>
  )
}

type Chip = { term: string; value: string; op: string; cls: string }

function ImpactChips({ attack, chips }: { attack: CombatAttack; chips?: Chip[] }) {
  return (
    <div className="impact">
      {(chips ?? impactChips(attack.impact!, attack.strength?.roll ?? null)).map((chip) => (
        <Fragment key={chip.term}>{chip.op ? <span className="op">{chip.op}</span> : null}<dl className={`chip ${chip.cls}`}><dt>{chip.term}</dt><dd>{chip.value}</dd></dl></Fragment>
      ))}
    </div>
  )
}

function WoundTags({ box }: { box: WoundBoxWords }) {
  if (box.severity) return <span><span className={`sev ${box.severity.cls}`}>{box.severity.name}</span> <span className="tag ink">{box.trauma}</span></span>
  return box.tag ? <span className="sev mi">{box.tag}</span> : null
}

function WoundBox({ state, attack }: Pick<StepProps, 'state' | 'attack'>) {
  const box = woundBox(attack, nameOf(state, attack.aim!.targetKey))
  return <div className="wound"><div className="wh"><span>{box.head}</span><WoundTags box={box} /></div><div className="wb">{box.title ? <><b>{box.title}</b> </> : null}{box.body}</div></div>
}

/** The number the target's ordinary roll is made against, as this viewer can read it: the roll's own once made. */
function checkNumber(props: StepProps): number | null {
  const rolled = props.attack.check
  if (rolled) return rolled.target
  // Before the roll the attack is open, so the result shows with this viewer's controls.
  const read = sheetOf(props.state, props.attack.aim!.targetKey, props.controls!)
  return read && checkValue(read, props.attack.row!.check!.against)
}

const checkValue = (read: NonNullable<ReturnType<typeof sheetOf>>, against: 'Handle' | 'Body') =>
  (against === 'Handle' ? lubecEffectiveHandle(read.sheet, read.modifiers) : lubecCurrentValue(read.sheet, against, read.modifiers))

function CheckControl({ at, ...props }: StepProps & { at: number }) {
  const act = useAct()
  const target = props.attack.aim!.targetKey
  const what = props.attack.row!.check!.kind === 'save' ? 'Save' : 'Check'
  if (!working(props, target)) return <WaitWords state={props.state} owner={target} what={what} />
  return <><SegmentRoll at={at} label={`Roll ${what}`} call disabled={act.busy} onRoll={(called) => act.run(() => props.controls.commands.check(target, called))} /><Refusal refusal={act.refusal} /></>
}

function CheckBar(props: StepProps) {
  const rolled = props.attack.check
  const value = checkNumber(props)
  const control = rolled ? null : <CheckControl {...props} at={half(value ?? 100)} />
  if (value === null) return <div className="roll-controls">{control}</div>
  return <RollBar value={value} tag={props.attack.row!.check!.against.toUpperCase()} roll={rolled && { roll: rolled.result, success: rolled.success }} controls={control} />
}

function CheckVerdict({ attack }: { attack: CombatAttack }) {
  const rolled = attack.check
  if (!rolled) return null
  const twoDice = rolled.advantage === 'normal' ? null : { dice: rolled.dice, mode: rolled.advantage, because: rolled.because ?? null }
  return (
    <>
      <RollModeNote roll={twoDice} kept={rolled.result} />
      <p className={`verdict ${rolled.success ? 'ok' : 'bad'}`}>{checkVerdict(rolled)}</p>
    </>
  )
}

/** The target's own Check or Save the row calls for: an ordinary roll at or under the number, with the row's Advantage. */
export function CheckStep(props: StepProps) {
  const target = props.attack.aim!.targetKey
  return (
    <>
      <p className="check-why"><b>{props.attack.row!.name}.</b> {props.attack.row!.text}</p>
      <p className="say"><b>{nameOf(props.state, target)}</b> rolls a {checkAsk(props.attack.row!.check!)}.</p>
      <CheckBar {...props} />
      <CheckVerdict attack={props.attack} />
      <ActFor state={props.state} controls={props.controls} owner={target} />
    </>
  )
}

/** Where the takedown leaves both: a Trip / Throw's thrower standing; a Tackle's tackler on top, or both down unheld when no hand could hold. */
function slamDown(attack: CombatAttack, target: string, attacker: string) {
  if (attack.frozen!.choice.maneuver !== 'tackle') return <><b>{target}</b> is taken down, unheld. <b>{attacker}</b> stays standing.</>
  return tackledOnTop(attack) ? <><b>{target}</b> is taken down with <b>{attacker}</b> on top.</> : <><b>{target}</b> and <b>{attacker}</b> are both down, unheld.</>
}

/** A Tackle whose grip took a hold: the tackler lands on top. */
const tackledOnTop = (attack: CombatAttack): boolean => Boolean(attack.maneuver?.hold?.level)

/** S4's d10 for the side the fall lands on: odd left, even right. */
const sideWords = (side: number): string => `Landing side: d10 ${side}, ${side % 2 ? 'odd: the left hand' : 'even: the right hand'}.`

/**
 * A takedown's Slam (R4.3, R6.2): the target's Blunt armor at one zone comes off the raw Impact once, and the number
 * left reads one row. No hit location; the target is down and nobody holds them, and the thrower stays standing.
 */
export function SlamStep({ state, attack }: StepProps) {
  const slam = attack.maneuver!.slam!
  const box = slamBox(attack)
  const target = nameOf(state, attack.aim!.targetKey)
  return (
    <>
      <p className="check-why">{slamZoneWhy(slam)}</p>
      <ImpactChips attack={attack} chips={slamChips(slam)} />
      {slam.side === null ? null : <p className="say">{sideWords(slam.side)}</p>}
      <div className="wound"><div className="wh"><span>{box.head}</span><WoundTags box={box} /></div><div className="wb"><b>{box.title}</b> {box.body}</div></div>
      <p className="say slam-down">{slamDown(attack, target, nameOf(state, attack.attackerKey))}</p>
    </>
  )
}

function WoundResult({ state, attack }: Pick<StepProps, 'state' | 'attack'>) {
  // Without Impact yet the wound card waits on Strength, which only melee and thrown attacks roll.
  if (!attack.impact) return <p className="say">Attack Quality {attack.net} is on the way in. It adds a Strength roll.</p>
  return <><ImpactChips attack={attack} /><WoundBox state={state} attack={attack} /></>
}

export function WoundStep(props: StepProps) {
  return (
    <>
      {props.attack.frozen!.choice.str ? <StrengthBar {...props} /> : null}
      <WoundResult state={props.state} attack={props.attack} />
    </>
  )
}
