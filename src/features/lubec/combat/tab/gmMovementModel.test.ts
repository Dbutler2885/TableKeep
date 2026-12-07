/**
 * The GM's Movement for the NPCs: each Pick up names its item and is closed, with why, when no hand is free; a
 * player's choice names what they reach for; and two fighters reaching for one thing are settled in the words
 * Movement will settle them, fastest first.
 */
import { describe, expect, it } from 'vitest'
import { DALE, HERO, inHand, knife, ROY, sheetOf } from '../engine/grappleFixtures'
import type { Combatant, CombatMovement, CombatState } from '../engine/types'
import { movementValue, npcOptions, npcPick, pickupClashes, playerBadge } from './gmMovementModel'

const fighter = (key: string, name: string, movement: CombatMovement | null = null, kind: Combatant['kind'] = key === HERO ? 'character' : 'npc'): Combatant =>
  ({ key, name, kind, sheetId: key, ownerUserId: '', portraitPath: '', speed: 50, armor: [], held: [], interactionSequence: 0, outReason: null, unconscious: false, movement } as Combatant)

const bat = { ...inHand('bat', 'Baseball bat', 0, { reach: 'long' }), id: 'bat' }
const darts = { ...inHand('darts', 'Dart', 0, { wounds: ['pierce'] }), qty: 3 }

const fight = (combatants: Combatant[], floor = [bat]): CombatState =>
  ({ round: 3, phase: 'movement', stageInstanceId: 's', order: [HERO, ROY, DALE], combatants, floor: floor.map((item) => ({ item })), attack: null, woundOutbox: [], woundAcknowledgements: [] }) as unknown as CombatState

const reach = (itemId: string): CombatMovement => ({ choice: 'pickup', pickup: { itemId, qty: 1 }, leave: null })

describe('an NPC\'s Movement choices', () => {
  const state = fight([fighter(HERO, 'Wayne'), fighter(ROY, 'Roy'), fighter(DALE, 'Dale')], [bat, darts])

  it('names every Floor row it may pick up, a stack with its count', () => {
    const options = npcOptions({ state, key: ROY, sheet: null })
    expect(options.map((option) => option.label)).toEqual(['Move or stay', 'Run', 'Evasive', 'Pick up: Baseball bat', 'Pick up: 3 × Dart', 'Leave the fight'])
    expect(options.every((option) => !option.blocked)).toBe(true)
  })

  it('closes a Pick up the NPC has no free hand for, and says why', () => {
    const full = sheetOf('roy', 'Roy', 'npc', [inHand('sock', 'Sock', 0), knife]).sheet
    const pickup = npcOptions({ state, key: ROY, sheet: full }).find((option) => option.value === 'pickup:bat')!
    expect(pickup.label).toBe('Pick up: Baseball bat (no free hand)')
    expect(pickup.blocked).toMatch(/^No free hand for the Baseball bat\./)
  })

  it('stays down or stands when down, and turns a choice into its command and back', () => {
    expect(npcOptions({ state, key: ROY, sheet: null, down: true }).map((option) => option.value)).toEqual(['stay', 'stand', 'pickup:bat', 'pickup:darts', 'leave'])
    expect(npcPick('pickup:bat')).toEqual({ choice: 'pickup', pickup: { itemId: 'bat', qty: 1 } })
    expect(npcPick('run')).toEqual({ choice: 'run', pickup: null })
    expect(movementValue(reach('bat'))).toBe('pickup:bat')
    expect(movementValue({ choice: 'stay', pickup: null, leave: null })).toBe('stay')
  })
})

describe('what the GM sees of a player\'s choice', () => {
  const state = fight([fighter(HERO, 'Wayne')])

  it('names what they reach for, and a Leave that needs the GM', () => {
    expect(playerBadge(state, null)).toEqual(['Choosing...', 'gray'])
    expect(playerBadge(state, reach('bat'))).toEqual(['Pick up: Baseball bat', 'pine'])
    expect(playerBadge(state, { choice: 'stay', pickup: null, leave: null })).toEqual(['Move or stay', 'pine'])
    expect(playerBadge(state, { choice: 'leave', pickup: null, leave: 'asked' })).toEqual(['Leave the fight (needs you)', 'pine'])
  })
})

describe('two fighters reaching for one thing', () => {
  it('says who is faster and gets it, counting the GM\'s picks before they are confirmed', () => {
    const state = fight([fighter(HERO, 'Wayne', reach('bat')), fighter(ROY, 'Roy'), fighter(DALE, 'Dale')])
    expect(pickupClashes(state, { [ROY]: 'pickup:bat' })).toEqual(['Wayne and Roy both reach for the Baseball bat. Wayne is faster and gets it; Roy comes away empty-handed.'])
    expect(pickupClashes(state, { [ROY]: 'pickup:bat', [DALE]: 'pickup:bat' })).toEqual(['Wayne, Roy, Dale all reach for the Baseball bat. Wayne is faster and gets it; Roy and Dale come away empty-handed.'])
  })

  it('says nothing while there is enough for everyone, or for anyone Out, and lets confirmed NPCs speak for themselves', () => {
    const stacked = fight([fighter(HERO, 'Wayne', reach('darts')), fighter(ROY, 'Roy', reach('darts')), fighter(DALE, 'Dale')], [darts])
    expect(pickupClashes(stacked, {})).toEqual([])
    const out = { ...fighter(HERO, 'Wayne', reach('bat')), outReason: 'gm' } as Combatant
    expect(pickupClashes(fight([out, fighter(ROY, 'Roy'), fighter(DALE, 'Dale')]), { [ROY]: 'pickup:bat' })).toEqual([])
    const confirmed = fight([fighter(HERO, 'Wayne'), fighter(ROY, 'Roy', reach('bat')), fighter(DALE, 'Dale')])
    expect(pickupClashes(confirmed, { [ROY]: 'stay', [DALE]: 'pickup:bat' })[0]).toBe('Roy and Dale both reach for the Baseball bat. Roy is faster and gets it; Dale comes away empty-handed.')
  })
})
