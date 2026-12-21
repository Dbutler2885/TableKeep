import { useState, type FormEvent } from 'react'
import { carryRuleFor, isCarryRule, type CarryRule } from '../../ruleSets/carrierRules'
import { rollLubecCheck } from '../../ruleSets/lubec/checkRoll'
import { cryptoLubecDice } from '../../ruleSets/lubec/dice'
import { withLubecLastRoll } from '../../ruleSets/lubec/lastRoll'
import { planPickup, putDownCarrier, setCarryRule } from '../../ruleSets/lubec/gear/carrying'
import type { LubecCarrier, LubecGear } from '../../ruleSets/lubec/gear/gearRecord'
import { lubecStrengthTarget } from '../../ruleSets/lubec/gear/strengthCheck'
import { lubecCarryingToast } from './carrierLabels'
import { useLubecHands } from './lubecHandsContext'
import type { LubecGearStrength } from './useLubecStrengthAsk'

export type CarryControls = {
  gear: LubecGear
  change: (gear: LubecGear) => void
  toast: (text: string) => void
  strength: LubecGearStrength
  canRuleOnCarriers: boolean
}

type Props = { carrier: LubecCarrier; controls: CarryControls; owner: string }

const HANDS = ['Hands free', 'One hand', 'Both hands']
const CHECKS = { none: 'No check', normal: 'Normal', advantage: 'Advantage', disadvantage: 'Disadvantage' }

function RuleEditor({ carrier, controls, owner, rule, close }: Props & { rule: CarryRule | null; close: () => void }) {
  const hands = useLubecHands()
  const [draft, setDraft] = useState<CarryRule>(rule ?? { allowed: true, hands: 0, speedLoss: 0, check: 'none' })
  const [custom, setCustom] = useState(![0, 10, 20].includes(draft.speedLoss))
  const [error, setError] = useState('')
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const speedLoss = new FormData(event.currentTarget).get('speedLoss')
    const next = speedLoss === null ? draft : { ...draft, speedLoss: Number(speedLoss) }
    if (!isCarryRule(next)) return setError('Enter a whole Speed loss of zero or more.')
    const result = setCarryRule(controls.gear, carrier, next, hands)
    if (!result.ok) return setError(result.msg)
    controls.change(result.gear)
    close()
  }
  return (
    <form className="carry-rule" onSubmit={save} aria-label="GM carrying controls">
      <div className="head">Carrying rules for {owner || 'this character'}</div>
      <div className="carry-fields">
        <label>Carrying
          <select value={draft.allowed ? 'allowed' : 'prohibited'} onChange={(e) => setDraft({ ...draft, allowed: e.target.value === 'allowed' })}>
            <option value="allowed">Allowed</option>
            <option value="prohibited">Prohibited</option>
          </select>
        </label>
        <label>Hands required
          <select disabled={!draft.allowed} value={draft.hands} onChange={(e) => setDraft({ ...draft, hands: Number(e.target.value) as CarryRule['hands'] })}>
            {HANDS.map((name, i) => <option key={name} value={i}>{name}</option>)}
          </select>
        </label>
        <label>Speed penalty
          <select disabled={!draft.allowed} value={custom ? 'custom' : draft.speedLoss} onChange={(e) => {
            setCustom(e.target.value === 'custom')
            if (e.target.value !== 'custom') setDraft({ ...draft, speedLoss: Number(e.target.value) })
          }}>
            <option value="0">None</option><option value="10">-10</option><option value="20">-20</option><option value="custom">Custom</option>
          </select>
        </label>
        {custom && <label>Speed loss
          <input name="speedLoss" type="number" required min="0" step="1" disabled={!draft.allowed} defaultValue={draft.speedLoss} />
        </label>}
        <label>Strength on pickup
          <select disabled={!draft.allowed} value={draft.check} onChange={(e) => setDraft({ ...draft, check: e.target.value as CarryRule['check'] })}>
            {Object.entries(CHECKS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
      </div>
      {carrier.carried && <p className="note">{draft.allowed ? 'Hands and Speed change now. Strength applies on the next pickup.' : 'Saving will put this carrier down.'}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="carry-actions">
        <button className="btn" type="submit">Save ruling</button>
        <button className="btn line" type="button" onClick={close}>Cancel</button>
      </div>
    </form>
  )
}

function Pickup({ carrier, controls, rule }: Props & { rule: CarryRule }) {
  const hands = useLubecHands()
  const [manual, setManual] = useState(false)
  const { gear, change, strength, toast } = controls
  const plan = planPickup(gear, carrier, hands)
  if (!plan.ok) return <p className="note">{plan.msg}</p>
  if (rule.check === 'none') return (
    <button type="button" className="btn" onClick={() => { change(plan.gear); toast(lubecCarryingToast(carrier)) }}>Carry it</button>
  )
  if (!strength) return <p className="note">The owner can roll on the active sheet.</p>
  const target = lubecStrengthTarget(strength.sheet)
  if (target === null) return <p className="note">Set Strength before picking this up.</p>
  const mode = rule.check
  const roll = (dice?: number[]) => {
    const result = rollLubecCheck(strength.sheet, { name: 'Strength', advantage: mode, skill: null }, dice ?? cryptoLubecDice)
    if (!result) return
    const passed = result.outcome === 'success'
    const next = withLubecLastRoll(strength.sheet, result)
    strength.onRolled(passed ? { ...next, gear: plan.gear } : next)
    setManual(false)
    toast(`Strength ${result.dice.join(' / ')} vs ${target}. ${passed ? lubecCarryingToast(carrier) : `Failed. +${result.stressAdded} Stress. Carrier stays down.`}`)
  }
  const enterDice = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    roll(new FormData(event.currentTarget).getAll('die').map(Number))
  }
  return (
    <>
      <p className="note">Roll {target} or less to pick up. A failure adds Stress and leaves it down.</p>
      {manual ? (
        <form className="carry-actions" onSubmit={enterDice}>
          {Array.from({ length: mode === 'normal' ? 1 : 2 }, (_, i) => (
            <label key={i}>d100 {i + 1}<input name="die" type="number" min="1" max="100" required placeholder="1-100" /></label>
          ))}
          <button type="submit" className="btn">Record roll</button>
          <button type="button" className="btn line" onClick={() => setManual(false)}>Cancel</button>
        </form>
      ) : (
        <div className="carry-actions">
          <button type="button" className="btn" onClick={() => roll()}>Roll Strength</button>
          <button type="button" className="btn line" onClick={() => setManual(true)}>Enter table roll</button>
        </div>
      )}
    </>
  )
}

export function LubecCarryControls(props: Props) {
  const { controls, carrier } = props
  const { gear, change, canRuleOnCarriers } = controls
  const [editing, setEditing] = useState(false)
  const rule = carryRuleFor(gear.carryRules, carrier.id)
  if (editing && canRuleOnCarriers) return <RuleEditor {...props} rule={rule} close={() => setEditing(false)} />
  return (
    <div className="carry-rule">
      <div className="section-head">
        <h3>{carrier.carried ? 'Carrying' : 'Carrying rules'}</h3>
        {canRuleOnCarriers && <button className="btn line small" type="button" onClick={() => setEditing(true)}>{rule ? 'Edit ruling' : 'Set ruling'}</button>}
      </div>
      {rule?.allowed ? <p>{HANDS[rule.hands]} · {rule.speedLoss ? `Speed -${rule.speedLoss}` : 'No Speed penalty'} · {rule.check === 'none' ? 'No check' : `Strength (${CHECKS[rule.check]}) on pickup`}</p>
        : <p>{rule ? 'Carrying prohibited by the GM.' : 'No GM ruling yet.'}</p>}
      {carrier.carried ? <button className="btn line" type="button" onClick={() => change(putDownCarrier(gear, carrier.id))}>Put it down</button>
        : rule?.allowed && <Pickup key={rule.check} {...props} rule={rule} />}
    </div>
  )
}
