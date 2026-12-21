/** Personal carriers: B's presets, the add-carrier dialog's submit rules, and GM rulings on carrying (Rule C3). */
import { describe, expect, it } from 'vitest'
import { lubecAddCarrier, lubecCarried, lubecCarrierProblem, lubecCarrierTypeLabel, LUBEC_CARRIER_TYPES, LUBEC_LIST_MODE_OVER } from './carriers'
import { emptyLubecGear, parseLubecGear, type LubecGear } from './gearRecord'
import { lubecGearModifiers } from '../modifiers'
import { planPickup, putDownCarrier, setCarryRule } from './carrying'
import { LUBEC_FREE_HANDS } from '../handLimits'
import { lubecFreeHands } from './held'
import { handsTaken, place } from './placement'

const pocket = (name: string, slots: number, max: number) => ({ name, slots, max })

describe('the carrier presets', () => {
  it('are B\'s eleven, in its order, ending with "Something else"', () => {
    expect(LUBEC_CARRIER_TYPES.map((t) => t.label)).toEqual([
      'School bag', 'Duffel bag', 'Strap or sling', 'Bike basket', 'School locker', 'Bedroom chest',
      'Hidden stash box', 'Family car', 'Boat or skiff', 'Shed or garage', 'Something else',
    ])
    expect(LUBEC_CARRIER_TYPES.find((t) => t.id === 'car')?.pockets).toEqual([['Trunk and back seat', 200, 8], ['Glove box', 2, 1]])
    expect(LUBEC_LIST_MODE_OVER).toBe(24)
  })

  it('name a carrier\'s preset, or show an unknown one as it is stored', () => {
    expect([lubecCarrierTypeLabel('strap'), lubecCarrierTypeLabel('wagon')]).toEqual(['Strap or sling', 'wagon'])
  })
})

describe('adding a carrier', () => {
  it('refuses a carrier with B\'s words, in B\'s order', () => {
    expect(lubecCarrierProblem({ type: 'other', name: '  ', pockets: [pocket('Main', 0, 1)] })).toBe('Give it a name.')
    expect(lubecCarrierProblem({ type: 'other', name: 'Crate', pockets: [pocket('Main', Number.NaN, 1)] })).toBe('Every pocket needs at least one slot.')
    expect(lubecCarrierProblem({ type: 'other', name: 'Crate', pockets: [pocket('Main', 2, 4)] })).toBe("A pocket's largest thing can't be bigger than the pocket.")
    expect(lubecCarrierProblem({ type: 'other', name: 'Crate', pockets: [pocket('Main', 4, 4)] })).toBeNull()
  })

  it('adds it to the personal carriers with a trimmed name, and refuses without changing the gear', () => {
    const gear = emptyLubecGear()
    const added = lubecAddCarrier(gear, { type: 'duffel', name: ' Duffel bag ', pockets: [pocket('Main', 8, 8)] }, 'c1')
    expect(added).toEqual({ ok: true, carrier: { id: 'c1', name: 'Duffel bag', type: 'duffel', pockets: [pocket('Main', 8, 8)] }, gear: { ...gear, carriers: [{ id: 'c1', name: 'Duffel bag', type: 'duffel', pockets: [pocket('Main', 8, 8)] }] } })
    expect(lubecAddCarrier(gear, { type: 'other', name: '', pockets: [pocket('Main', 6, 4)] }, 'c2')).toEqual({ ok: false, msg: 'Give it a name.' })
  })
})

describe('Rule C3: carrying a carrier', () => {
  const duffel = { id: 'duffel', name: 'Duffel bag', type: 'duffel', pockets: [pocket('Main', 8, 8)] }
  const gear: LubecGear = {
    ...emptyLubecGear(),
    carriers: [duffel, { ...duffel, id: 'chest', name: 'Bedroom chest' }],
    items: [
      { id: 'anvil', kind: 'thing', name: 'Small anvil', note: '', size: 1, weight: 'heavy', qty: 1, carrier: 'chest', pocket: 0, check: 'fail' },
      { id: 'canoe', kind: 'thing', name: 'Canoe', note: '', size: 8, weight: 'extra', qty: 1, carrier: 'duffel', pocket: 0, check: 'pass' },
    ],
  }

  const rule = { allowed: true, hands: 1, speedLoss: 15, check: 'none' } as const
  const approved = { ...gear, carryRules: { duffel: rule } }

  it('reserves the usable hand and charges only the ruling, then releases it without losing contents', () => {
    const hands = { unusable: [{ slot: 0 as const, why: 'Broken arm' }], noTwoHanded: null }
    const plan = planPickup(approved, duffel, hands)
    if (!plan.ok) throw Error(plan.msg)
    const carried = plan.gear
    expect(lubecCarried(carried).map((c) => c.id)).toEqual(['duffel'])
    expect(carried.carriers[1]).toBe(gear.carriers[1])
    expect(handsTaken(carried)).toEqual(new Set([1]))
    expect(lubecFreeHands(carried, hands)).toBe(0)
    expect(lubecGearModifiers(carried)).toMatchObject([{ target: 'Speed', amount: -15 }])
    expect(place(carried, 'hands', gear.items[0], null, hands).ok).toBe(false)
    expect(setCarryRule(carried, carried.carriers[0], { ...rule, hands: 2 }, hands).ok).toBe(false)
    const down = putDownCarrier(carried, 'duffel')
    expect(lubecGearModifiers(down)).toEqual([])
    expect(lubecFreeHands(down)).toBe(2)
    expect(down.items).toEqual(gear.items)
    expect(lubecCarried(down)).toEqual([])
  })

  it('keeps each load in its own hand and refuses a change that would displace another load', () => {
    const first = planPickup({ ...gear, carryRules: { duffel: rule, chest: rule } }, duffel, LUBEC_FREE_HANDS)
    if (!first.ok) throw Error(first.msg)
    const second = planPickup(first.gear, gear.carriers[1], LUBEC_FREE_HANDS)
    if (!second.ok) throw Error(second.msg)
    expect(lubecFreeHands(second.gear)).toBe(0)
    expect(lubecGearModifiers(second.gear).map((loss) => loss.amount)).toEqual([-15, -15])
    const widen = setCarryRule(second.gear, second.gear.carriers[0], { ...rule, hands: 2 }, LUBEC_FREE_HANDS)
    expect(widen).toEqual({ ok: false, msg: 'Free both hands first.' })
    const down = putDownCarrier(second.gear, duffel.id)
    expect(handsTaken(down)).toEqual(new Set([1]))
    expect(lubecGearModifiers(down)).toMatchObject([{ amount: -15 }])
  })

  it('keeps a pre-ruling load until put down and requires permission to pick it up again', () => {
    const existing = { ...gear, carriers: [{ ...duffel, carried: true }] }
    expect(lubecCarried(existing)).toEqual(existing.carriers)
    expect(lubecGearModifiers(existing)).toEqual([])
    const down = putDownCarrier(existing, duffel.id)
    expect(planPickup(down, down.carriers[0], LUBEC_FREE_HANDS).ok).toBe(false)
  })

  it('keeps a revoked carrier down when a stale pickup arrives on the sheet', () => {
    const loaded = parseLubecGear({
      ...gear, carriers: [{ ...duffel, carried: true, carrySlot: 0 }],
      carryRules: { duffel: { ...rule, allowed: false } },
    })
    expect(loaded.carriers[0]).toEqual({ ...duffel, carried: false })
    expect(lubecFreeHands(loaded)).toBe(2)
    expect(lubecGearModifiers(loaded)).toEqual([])
  })

  it('requires a readable GM ruling before pickup', () => {
    for (const invalid of [{ hands: 3 }, { hands: '1' }, { check: 'auto' }, { speedLoss: -10 }, { speedLoss: 1.5 }, { allowed: 'yes' }]) {
      const stored = parseLubecGear({ ...gear, carryRules: { duffel: { ...rule, ...invalid } } })
      expect(planPickup(stored, duffel, LUBEC_FREE_HANDS)).toEqual({ ok: false, msg: 'Ask the GM to allow carrying.' })
    }
  })

  it('rejects missing or prohibited rulings and respects the two-handed restriction', () => {
    expect(planPickup(gear, duffel, LUBEC_FREE_HANDS).ok).toBe(false)
    const withRule = (extra: object) => ({ ...gear, carryRules: { duffel: { ...rule, ...extra } } })
    expect(planPickup(withRule({ allowed: false }), duffel, LUBEC_FREE_HANDS).ok).toBe(false)
    expect(planPickup(withRule({ hands: 2 }), duffel, { unusable: [], noTwoHanded: 'injured' })).toEqual({ ok: false, msg: 'injured' })
  })

  it('holds things by the pocket rules', () => {
    expect(place(gear, 'duffel#0', { kind: 'thing', name: 'Rope', note: '', size: 1, weight: 'normal', qty: 1 })).toEqual({ ok: false, msg: 'Main is full: 0 of 8 free, and this needs 1.' })
    expect(place(gear, 'chest', { kind: 'thing', name: 'Rope', note: '', size: 4, weight: 'normal', qty: 1 })).toEqual({ ok: true, carrier: 'chest', pocket: 0 })
  })
})
