/**
 * Starting in a hold, granting a maneuver as a Sneak Attack, and ending (R5.3, R5.4, R7.2, A14): the GM's starting
 * hold is checked like any other, a granted grapple finishes its on-the-spot Defense, Strength and grip before
 * initiative, and End leaves no hold, reservation or choke for the next fight.
 */
import { describe, expect, it } from 'vitest'
import { act, DALE, gm, HERO, knife, maneuver, player, ROY, settledFight, sheetOf, sock, stateOf } from './grappleFixtures'
import { planCombatCommand } from './lifecycle'
import { pairOf } from './pairs'
import { startHoldOpen } from './startHolds'
import type { CombatCommand, CombatRecords, CombatSheet } from './types'

/** A fight with Wayne, Roy and Dale, before initiative. */
function beforeInitiative(sheets: CombatSheet[] = [sheetOf('hero', 'Wayne', 'character'), sheetOf('roy', 'Roy', 'npc'), sheetOf('dale', 'Dale', 'npc')], id = 'fight'): CombatRecords {
  const envelope = { id: `start-${id}`, groupId: 'g', campaignId: 'c', fightId: id, round: 0, phase: 'setup', stageInstanceId: 'setup', actorKey: null, interactionSequence: 0 }
  const start: CombatCommand = { envelope, seed: 's', payload: { type: 'start', combatants: sheets.map(({ kind, sheetId }) => ({ kind, sheetId })), floor: [] } }
  return { activeFightId: id, fight: planCombatCommand(start, { activeFightId: null, fight: null, sheets, items: new Map() }, gm).fight, sheets, items: new Map() }
}

const fighter = (records: CombatRecords, key: string) => stateOf(records).combatants.find((entry) => entry.key === key)!
const clinch = { holderKey: ROY, heldKey: HERO, kind: 'clinch', level: 3, row: 'C2a', pin: 'left' }

describe('the GM\'s starting hold (R5.4, A14)', () => {
  it('starts Roy holding Wayne at a level and row that level reads, with the hands Roy has free', () => {
    const { plan, records } = act(beforeInitiative(), { type: 'startHold', ...clinch })
    expect(stateOf(records).pairs).toEqual([{ id: expect.stringMatching(/^pair-/), kind: 'clinch', holderKey: ROY, heldKey: HERO, level: 3, row: 'C2a', holderHands: ['left'], pinned: ['left'] }])
    expect(plan.logs.map((log) => log.event)).toEqual(['The fight starts with Roy holding Wayne: Clinch 3 · Arm tied up (left arm pinned).'])
    // The hold rides into round 1 as any other would.
    const begun = act(records, { type: 'begin' }).records
    expect(pairOf(stateOf(begun), HERO)).toMatchObject({ holderKey: ROY, level: 3 })
  })

  it('uses only the hand left free by a carried bag for a starting hold', () => {
    const roy = sheetOf('roy', 'Roy', 'npc')
    roy.sheet.gear = {
      ...roy.sheet.gear,
      carriers: [{ id: 'bag', name: 'Duffel bag', type: 'duffel', pockets: [], carried: true, carrySlot: 0 }],
      carryRules: { bag: { allowed: true, hands: 1, speedLoss: 10, check: 'none' } },
    }
    const fight = beforeInitiative([sheetOf('hero', 'Wayne', 'character'), roy])
    const { records } = act(fight, { type: 'startHold', ...clinch })
    expect(pairOf(stateOf(records), ROY)?.holderHands).toEqual(['right'])
  })

  it('starts a Ground hold with both down, and a choke row rolls its d4 from round 0', () => {
    const { plan, records } = act(beforeInitiative(), { type: 'startHold', holderKey: ROY, heldKey: HERO, kind: 'ground', level: 6, row: 'G4', dice: [2] })
    expect(pairOf(stateOf(records), HERO)).toMatchObject({ kind: 'ground', row: 'G4', holderHands: ['left', 'right'], pinned: [], choke: { started: 0, due: 2, roll: 2 } })
    expect(fighter(records, ROY).grounded).toBe(true)
    expect(fighter(records, HERO).grounded).toBe(true)
    expect(plan.logs[0].event).toBe('The fight starts with Roy on top of Wayne: Ground 6 · Chokehold. The choke is due at the end of round 2 (d4 2).')
  })

  it('offers a starting hold only before initiative, with no granted attack open and two free opponents left', () => {
    expect(startHoldOpen(stateOf(beforeInitiative()))).toBe(true)
    // Roy holds Wayne: Dale is free, but has nobody on the other side left to hold.
    expect(startHoldOpen(stateOf(act(beforeInitiative(), { type: 'startHold', ...clinch }).records))).toBe(false)
    expect(startHoldOpen(stateOf(act(beforeInitiative(), { type: 'grant', combatantKey: HERO }).records))).toBe(false)
    expect(startHoldOpen(stateOf(settledFight(beforeInitiative().sheets)))).toBe(false)
  })

  it('refuses holds the fight cannot have: the same side, bad levels and rows, a second hold, hands Roy lacks, a player, or after initiative', () => {
    const fight = beforeInitiative()
    const full = beforeInitiative([sheetOf('hero', 'Wayne', 'character'), sheetOf('roy', 'Roy', 'npc', [sock, knife]), sheetOf('dale', 'Dale', 'npc')])
    const party = beforeInitiative([sheetOf('hero', 'Wayne', 'character'), sheetOf('dottie', 'Dottie', 'character'), sheetOf('roy', 'Roy', 'npc')])
    expect(() => act(party, { type: 'startHold', ...clinch, holderKey: 'character:dottie' })).toThrow('Dottie and Wayne are on the same side.')
    expect(() => act(fight, { type: 'startHold', ...clinch, heldKey: ROY })).toThrow('Nobody holds themselves.')
    expect(() => act(fight, { type: 'startHold', ...clinch, heldKey: 'npc:ghost' })).toThrow('Both fighters in a hold must be in this fight.')
    expect(() => act(fight, { type: 'startHold', ...clinch, level: 0 })).toThrow('A Hold Level is a whole number from 1 to 99.')
    expect(() => act(fight, { type: 'startHold', ...clinch, level: 2.5 })).toThrow('A Hold Level is a whole number from 1 to 99.')
    expect(() => act(fight, { type: 'startHold', ...clinch, level: 6 })).toThrow('That row is not one Hold Level 6 reads.')
    expect(() => act(fight, { type: 'startHold', ...clinch, kind: 'choke' })).toThrow('Choose a Clinch or a Ground hold.')
    expect(() => act(fight, { type: 'startHold', ...clinch, pin: null })).toThrow('Choose which arm the hold takes.')
    // Both of Roy's hands are full: Arm tied up takes one.
    expect(() => act(full, { type: 'startHold', ...clinch })).toThrow("Arm tied up takes one of Roy's hands, and Roy has none free.")
    const held = act(beforeInitiative(), { type: 'startHold', ...clinch }).records
    expect(() => act(held, { type: 'startHold', ...clinch, holderKey: DALE })).toThrow('Wayne is already in a hold.')
    expect(() => act(beforeInitiative(), { type: 'startHold', ...clinch, by: player })).toThrow('Only the GM')
    expect(() => act(settledFight(fight.sheets), { type: 'startHold', ...clinch })).toThrow('A fight starts in a hold only before initiative.')
  })
})

describe('a grapple granted as a Sneak Attack (R5.4, A14)', () => {
  it('finishes Wayne\'s Clinch, with Roy\'s on-the-spot Defense, Strength and the grip, before initiative can begin', () => {
    const aim = maneuver(ROY, 'clinch')
    let records = act(beforeInitiative(), { type: 'grant', combatantKey: HERO }).records
    records = act(records, { type: 'aim', actor: HERO, by: player, aim }).records
    records = act(records, { type: 'roll', actor: HERO, by: player, aim, dice: [52] }).records
    // Roy, granted no declaration, defends on the spot.
    expect(stateOf(records).attack).toMatchObject({ step: 'defense' })
    records = act(records, { type: 'defend', actor: ROY, split: { amount: 0 }, dice: [99] }).records
    records = act(records, { type: 'strength', actor: HERO, by: player, dice: [21] }).records
    expect(() => act(records, { type: 'begin' })).toThrow()
    records = act(records, { type: 'resist', actor: ROY, dice: [99] }).records
    expect(stateOf(records).attack).toMatchObject({ step: 'grip', maneuver: { impact: 7 } })
    expect(() => act(records, { type: 'begin' })).toThrow()
    records = act(records, { type: 'grip', actor: HERO, by: player, row: 'C3', drop: [] }).records
    expect(stateOf(records)).toMatchObject({ round: 0, phase: 'before-initiative', attack: { closed: true, outcome: 'succeeded' } })
    // Bear hug is weaker than the rolled Crushing lock: it records the top of its own band, 6.
    expect(pairOf(stateOf(records), ROY)).toMatchObject({ holderKey: HERO, level: 6, row: 'C3' })
    const begun = act(records, { type: 'begin' }).records
    expect(stateOf(begun).phase).toBe('initiative')
    expect(pairOf(stateOf(begun), ROY)).toMatchObject({ holderKey: HERO, level: 6 })
  })

  it('reads the same hold rules before initiative: a held Wayne\'s granted Clinch is refused', () => {
    const held = act(beforeInitiative(), { type: 'startHold', ...clinch }).records
    const granted = act(held, { type: 'grant', combatantKey: HERO }).records
    expect(() => act(granted, { type: 'aim', actor: HERO, by: player, aim: maneuver(ROY, 'clinch') })).toThrow('Wayne is in a hold: Break Free or Attack.')
  })
})

describe('End (R5.3, R7.2, A14)', () => {
  it('ends every hold and its choke with the fight, and the next fight starts with none', () => {
    let records = act(beforeInitiative(), { type: 'startHold', holderKey: ROY, heldKey: HERO, kind: 'ground', level: 6, row: 'G4', dice: [2] }).records
    records = act(records, { type: 'close' }).records
    // The closing changes are delivered to the sheets.
    records = { ...records, fight: { ...records.fight!, state: { ...stateOf(records), woundOutbox: [] } } }
    const ended = act(records, { type: 'end' })
    expect(ended.plan.fight).toMatchObject({ status: 'ended', state: { pairs: [] } })
    expect(ended.plan.control).toBeNull()
    const next = beforeInitiative(records.sheets, 'fight-2')
    expect(stateOf(next).pairs ?? []).toEqual([])
    expect(stateOf(next).combatants.every((entry) => entry.grounded === undefined)).toBe(true)
  })

  it('treats a fight saved before holds existed, with no pair state at all, as nobody held', () => {
    const records = settledFight([sheetOf('hero', 'Wayne', 'character'), sheetOf('roy', 'Roy', 'npc'), sheetOf('dale', 'Dale', 'npc')])
    const state = { ...stateOf(records) }
    delete state.pairs
    const older: CombatRecords = { ...records, fight: { ...records.fight!, state } }
    expect(pairOf(stateOf(older), HERO)).toBeNull()
    expect(() => act(older, { type: 'declare', actor: HERO, by: player, aim: maneuver(ROY, 'clinch') })).not.toThrow()
  })
})
