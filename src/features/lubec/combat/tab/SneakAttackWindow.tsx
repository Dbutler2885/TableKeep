import { ChokeSwitch } from './ChokeSwitch'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CombatCalled } from '../engine/combatModes'
import { sheetPayload } from '../../../character/characterStore/sheetIntentionEdits'
import type { LubecCharacterSheet } from '../../../ruleSets/lubec/characterRecord'
import type { LubecHands } from '../../../ruleSets/lubec/gear/held'
import { LubecFightWindowContent } from '../../fight/LubecFightWindowContent'
import { LUBEC_MANEUVER_ID, lubecCombatantFace, lubecCombatantKey, lubecCombatantRecord, type LubecCombatant } from '../../fight/lubecFightRequest'
import { combatOpponents } from '../engine/attackParty'
import type { CombatAim, CombatAttack, Combatant, CombatState } from '../engine/types'
import { AttackBar, SegmentRoll } from './AttackBar'
import { declaredAtAttacker, orderedOpponentKeys, orderedTargets } from './targetOrder'
import type { AttackAct, AttackCommands } from './attackCommands'
import { initialDraft, sameAim, segmentMiddle, withDefense, withHeldItem, withWeapon, type AttackDraft } from './attackDraft'
import { DisarmItemPicker } from './DisarmItemPicker'
import { attackGone, attackWindowModel, withOpenAttack, type AttackGone, type AttackWindowModel } from './attackWindowModel'
import { AttackAsk, AttackDefenseLine, AttackTrail, LockedDefenseLine } from './AttackWindowParts'
import { attackNotices } from './attackNotices'
import { combatantName } from './attackWords'
import { combatFloorRows } from './combatFloorRows'
import { CombatFloorIcon } from './CombatParts'
import { isRoundAttack } from '../engine/roundAttacks'
import { combatFightCombatant, type CombatRosterRecords } from './combatFightCombatants'
import { CancelSneakAttack, CombatStepper, CombatWindow } from './CombatParts'
import { RangeRow, type DeclareRange } from './RangeRow'

type Refuse = (reason: string | null) => void

/** Persist a complete pick as the aim, so the GM sees the weapon to range and a reload finds it. */
function useAimSync(attack: CombatAttack, aim: CombatAim | null, send: (aim: CombatAim) => AttackAct, refuse: Refuse) {
  const sent = useRef<string | null>(null)
  useEffect(() => {
    if (!aim || sameAim(attack.aim, aim)) return
    const key = sheetPayload(aim)
    if (sent.current === key) return
    sent.current = key
    void send(aim).then(refuse)
  }, [attack.aim, aim, send, refuse])
}

/** Roll: persist the aim first if the table does not hold it yet, then roll once. */
function useRoll(attack: CombatAttack, attacker: Combatant, aim: CombatAim | null, commands: AttackCommands, refuse: Refuse) {
  const [busy, setBusy] = useState(false)
  const roll = async (next: CombatAim, called: CombatCalled | null) => {
    setBusy(true)
    const aimed = sameAim(attack.aim, next) ? null : await commands.aim(attacker.key, next)
    refuse(aimed ?? await commands.roll(attacker.key, next, called))
    setBusy(false)
  }
  // Roll shows only over a split, which exists only for a complete aim.
  return { busy, roll: (called: CombatCalled | null) => void roll(aim!, called) }
}

type WindowProps = {
  state: CombatState
  fightId: string
  attack: CombatAttack
  attacker: Combatant
  roster: CombatRosterRecords
  commands: AttackCommands
  /** The GM declares the range and works an NPC's or an absent player's window. */
  gm: boolean
  onInventory: (hands: LubecHands) => void
}

type BodyProps = WindowProps & { fighter: LubecCombatant; sheet: LubecCharacterSheet }

function useAttackWindow({ state, attack, attacker, commands, sheet, ...props }: BodyProps) {
  const [draft, setDraft] = useState<AttackDraft>(() => initialDraft(attack, sheet, orderedOpponentKeys(state, attacker, combatOpponents(state, attacker).map((entry) => entry.key))))
  const [refusal, setRefusal] = useState<string | null>(null)
  const refuse = useCallback<Refuse>((reason) => setRefusal(reason), [])
  const model = attackWindowModel({ state, attack, attacker, sheet, draft, fightId: props.fightId, roster: props.roster })
  const sendAim = useCallback((next: CombatAim) => commands.aim(attacker.key, next), [commands, attacker.key])
  useAimSync(attack, model.aim, sendAim, refuse)
  const roll = useRoll(attack, attacker, model.aim, commands, refuse)
  return { draft, setDraft, refusal, refuse, model, roll }
}

const targetNote = (state: CombatState) => (target: LubecCombatant): string => {
  const combatant = state.combatants.find((entry) => entry.key === lubecCombatantKey(target))!
  return `${combatant.kind === 'npc' ? 'NPC' : 'Player'} · Speed ${combatant.speed}`
}

type ChoicesProps = { body: BodyProps; draft: AttackDraft; setDraft: (draft: AttackDraft) => void; model: AttackWindowModel }

/** A round keeps the declaration fixed, reopening only the choices that have gone. */
function WindowChoices({ body, draft, setDraft, model }: ChoicesProps) {
  const declared = isRoundAttack(body.state, body.attack)
  const gone = attackGone(body.state, body.attack, body.sheet, body.fightId)
  const weaponLocked = lockedBy(declared, gone.weapon, gone.position)
  const choose = (next: AttackDraft) => setDraft(withHeldItem(next, body.state))
  return (
    <>
    <LubecFightWindowContent
      maneuvers
      request={{ attacker: body.fighter, target: model.target, targetDown: model.targetDown, refuseAttack: model.refuseAttack, hands: model.hands, weaponItemId: draft.weaponItemId ?? undefined, attackId: draft.attackId ?? undefined }}
      focusTarget targets={orderedTargets(body.state, body.attacker, model.targets, declaredAtAttacker(body.state, body.attacker))} targetNote={targetNote(body.state)} onInventory={body.onInventory}
      targetLocked={lockedBy(declared, gone.target, gone.position)} weaponLocked={weaponLocked}
      onTarget={(key) => choose({ ...draft, targetKey: key })}
      onWeapon={(id) => choose(withOpenAttack(withWeapon(draft, body.sheet, id), body.sheet, model))}
      onAttack={(id) => choose({ ...draft, attackId: id })}
    />
    {isDisarmDraft(draft) ? <DisarmItemPicker state={body.state} targetKey={draft.targetKey} chosen={draft.targetItemId} disabled={weaponLocked} onItem={(itemId) => setDraft({ ...draft, targetItemId: itemId })} /> : null}
    </>
  )
}

/** A declared choice stays as declared unless what it named, or where the attacker stands, has gone. */
const lockedBy = (declared: boolean, gone: boolean, moved: string | null): boolean => declared && !gone && !moved

const isDisarmDraft = (draft: AttackDraft): boolean => draft.weaponItemId === LUBEC_MANEUVER_ID && draft.attackId === 'disarm'

const showsRange = (model: AttackWindowModel): boolean => model.held && model.reading?.ranged === true

/** The GM declares from inside the window they work; an attacking player only reads the row. */
function rangeDeclare(body: BodyProps, refuse: Refuse): DeclareRange | null {
  if (!body.gm) return null
  return (band, modifier) => void body.commands.range(band, modifier).then(refuse)
}

function WindowRange({ body, model, refuse }: { body: BodyProps; model: AttackWindowModel; refuse: Refuse }) {
  if (!showsRange(model)) return null
  return <RangeRow attack={body.attack} remembered={body.state.lastRanges?.[body.attacker.key]} onDeclare={rangeDeclare(body, refuse)} />
}

type SplitProps = { model: AttackWindowModel; draft: AttackDraft; setDraft: (draft: AttackDraft) => void; busy: boolean; onRoll: (called: CombatCalled | null) => void; state: CombatState; declared: boolean }

/** A Sneak Attack's split moves and names its line here; a declared split is locked as it was declared. */
function SplitLine({ model, draft, setDraft, state, declared }: Omit<SplitProps, 'busy' | 'onRoll'>) {
  const { segments, reading } = model.split!
  if (declared) return <LockedDefenseLine against={draft.defense ? combatantName(state, draft.defense.against) : null} />
  return <AttackDefenseLine draft={draft} segments={segments} opponents={model.opponents} against={model.lineAgainst} total={reading.total} onDraft={setDraft} />
}

/** The bar with Roll over the attack, and the one named Defense line under it. */
function WindowSplit(props: SplitProps) {
  const { model, draft, setDraft, busy, onRoll, declared } = props
  if (!model.split) return null
  const { segments, reading, target } = model.split
  const moveDefense = declared ? undefined : (amount: number) => setDraft(withDefense(draft, amount, reading.total, model.lineAgainst))
  // Release takes no roll: the holder's Action lets go (R4.6).
  const releasing = reading.choice?.maneuver === 'release'
  const roll = <SegmentRoll at={segmentMiddle(segments.attackFrom, segments.attackWidth)} label={releasing ? 'Let go' : 'Roll'} call={!releasing} disabled={!model.ready || busy} onRoll={onRoll} />
  return (
    <>
      <AttackAsk target={target} reading={reading} range={model.range} evasion={model.evasion} segments={segments} release={releasing} />
      <AttackBar segments={segments} onDefense={moveDefense} controls={roll} release={releasing} />
      <SplitLine {...props} />
    </>
  )
}

type AgainProps = { body: BodyProps; gone: AttackGone; refuse: Refuse }

/** With the weapon gone, each Floor row can be taken up here, which uses the action. */
function FloorAgain({ body, refuse }: Omit<AgainProps, 'gone'>) {
  const rows = combatFloorRows(body.state.floor)
  if (!rows.length) return null
  return (
    <div className="win-grid again">
      <div className="picks">
        {rows.map((row) => (
          <button key={row.key} type="button" className="pick" onClick={() => void body.commands.floorPickup(body.attacker.key, row.recordIds[0]).then(refuse)}>
            <span className="where">On the Floor</span><CombatFloorIcon item={row.item} /><span><span className="name">{row.item.name}</span><small>Pick up here: costs the action</small></span>
          </button>
        ))}
      </div>
    </div>
  )
}

/** Choosing again: the Floor when the weapon has gone, and Pass when nothing is left to choose. */
function ChooseAgain({ body, gone, refuse }: AgainProps) {
  if (!gone.target && !gone.weapon && !gone.position) return null
  return (
    <>
      {gone.weapon ? <FloorAgain body={body} refuse={refuse} /> : null}
      <p className="note pass-line"><button type="button" className="linkish" onClick={() => void body.commands.pass(body.attacker.key).then(refuse)}>Pass</button> Nothing left to choose? Give up this turn.</p>
    </>
  )
}

function WindowBody(body: BodyProps) {
  const { draft, setDraft, refusal, refuse, model, roll } = useAttackWindow(body)
  const declared = isRoundAttack(body.state, body.attack)
  const gone = attackGone(body.state, body.attack, body.sheet, body.fightId)
  return (
    <>
      <AttackTrail attacker={body.attacker} target={model.target ? lubecCombatantFace(model.target).name : null} notices={attackNotices({ state: body.state, attacker: body.attacker, attack: body.attack, gone, gm: body.gm, reach: model.reach, refusal, aimRefusal: model.refusal, targetKey: draft.targetKey })} />
      {declared ? <ChokeSwitch state={body.state} attack={body.attack} attacker={body.attacker} commands={body.commands} /> : null}
      <WindowChoices body={body} draft={draft} setDraft={setDraft} model={model} />
      <ChooseAgain body={body} gone={gone} refuse={refuse} />
      <WindowRange body={body} model={model} refuse={refuse} />
      <WindowSplit model={model} draft={draft} setDraft={setDraft} busy={roll.busy} onRoll={roll.roll} state={body.state} declared={declared} />
    </>
  )
}

/**
 * Moments 5 and 7 as Before initiative uses them: the granted attacker picks,
 * splits, waits for the GM's range if the weapon needs one, and rolls, all in
 * the one window, with no Declare turn.
 */
export function SneakAttackWindow(props: WindowProps) {
  const fighter = combatFightCombatant(props.attacker, props.roster)
  const sheet = fighter ? lubecCombatantRecord(fighter)?.lubec : undefined
  return (
    <CombatWindow title="Attack" stepper={<CombatStepper steps={['Target', 'Weapon', 'Attack', 'Roll']} now={3} />} action={cancelOf(props)}>
      {sheet ? <WindowBody key={props.attack.id} {...props} fighter={fighter!} sheet={sheet} /> : <p className="note">Reading {props.attacker.name}&apos;s sheet...</p>}
    </CombatWindow>
  )
}

/** Only a granted Sneak Attack can be called off; a declared attack is made, chosen again, or passed. */
function cancelOf(props: WindowProps) {
  if (isRoundAttack(props.state, props.attack)) return undefined
  return <CancelSneakAttack onCancel={() => props.commands.withdraw(props.gm ? null : props.attacker.key, props.attack.id)} />
}
