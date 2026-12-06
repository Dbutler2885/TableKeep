/**
 * Trip / Throw through the engine with scripted dice (R4.3, the Slam / Takedown Table, A02, A03, A19, A20): the
 * target's Strength at Advantage, one Blunt armor deduction at the head or torso, every Slam row with its
 * consequence, the thrower still standing, and a Clinch between the two ending in the takedown.
 */
import { describe, expect, it } from 'vitest'
import { LUBEC_SLAM_TABLE, lubecSlamRow } from '../../../ruleSets/lubec/woundTables/slam'
import { act, DALE, declaredRound, HERO, maneuver, player, ROY, settledFight, sheetOf, sock, stateOf, withHold } from './grappleFixtures'
import { combatSlam } from './takedowns'
import { pairOf } from './pairs'
import type { CombatAttack, CombatRecords } from './types'

const armorPiece = (id: string, locs: string[], blunt: number) =>
  ({ id, name: id, kind: 'armor', carrier: 'worn', size: 1, qty: 1, weight: 'normal', note: '', armor: { cut: 0, pierce: 0, blunt, gun: 0 }, locs })
const helmet = armorPiece('helmet', ['head'], 2)
const vest = armorPiece('vest', ['torso'], 4)

const fight = (heroItems: Record<string, unknown>[] = []) =>
  settledFight([sheetOf('hero', 'Wayne', 'character', heroItems), sheetOf('roy', 'Roy', 'npc'), sheetOf('dale', 'Dale', 'npc')])

const trip = maneuver(HERO, 'tripThrow')
const guard = { full: true, against: ROY }

/** Roy's Handle 60 (50 + Athletics): 32 is Quality 3, 52 Quality 5. His Strength 50: 11 adds 1, 21 adds 2, 31 adds 3. */
function royTrips(records: CombatRecords, roll: number[], strength: number, resist = [99, 99], extra: number[] = []) {
  let current = declaredRound(records, guard, { aim: trip })
  current = act(current, { type: 'roll', actor: ROY, aim: trip, dice: roll }).records
  current = act(current, { type: 'defend', actor: HERO, by: player, split: { amount: 0 }, dice: [99] }).records
  current = act(current, { type: 'strength', actor: ROY, dice: [strength] }).records
  return act(current, { type: 'resist', actor: HERO, by: player, dice: [...resist, ...extra] })
}

const attackOf = (records: CombatRecords): CombatAttack => stateOf(records).attack ?? stateOf(records).lastAttack!
const woundOf = (records: CombatRecords) => stateOf(records).woundOutbox.at(-1)!
const cardParts = (records: CombatRecords) => (woundOf(records).effects ?? []).map((card) => card.part as string)

describe('the Slam / Takedown Table as data', () => {
  it('reads S1 to S8 by the adjusted number, with each row\'s severity and Trauma, and every row taking the target down', () => {
    const rows = LUBEC_SLAM_TABLE.locations[0].rows
    expect(rows.map((row) => [row.impact, row.name, row.severity, row.trauma])).toEqual([
      [1, 'Taken down', 'Minor', 0], [2, 'Guard knocked aside', 'Minor', 0], [3, 'Winded', 'Minor', 0], [4, 'Arm caught under you', 'Minor', 0],
      [5, 'Breath knocked out', 'Serious', 1], [6, 'Bruised ribs', 'Serious', 1], [7, 'Head bounced off the floor', 'Serious', 1], [8, 'Slammed senseless', 'Severe', 2],
    ])
    for (const row of rows) expect(row.outcome!.now![0]).toEqual({ kind: 'taken-down' })
    expect(lubecSlamRow(12).name).toBe('Slammed senseless')
  })

  it('takes Blunt armor off once, at the head from raw 7 and the torso below, never below 1 (A19)', () => {
    const zones = [{ locs: ['head'], armor: { cut: 0, pierce: 0, blunt: 2, gun: 0 } }, { locs: ['torso'], armor: { cut: 0, pierce: 0, blunt: 4, gun: 0 } }]
    expect(combatSlam(8, zones)).toEqual({ impact: 8, zone: 'head', armor: 2, adjusted: 6, row: 'S6' })
    expect(combatSlam(7, zones)).toEqual({ impact: 7, zone: 'head', armor: 2, adjusted: 5, row: 'S5' })
    expect(combatSlam(6, zones)).toEqual({ impact: 6, zone: 'torso', armor: 4, adjusted: 2, row: 'S2' })
    expect(combatSlam(3, zones)).toEqual({ impact: 3, zone: 'torso', armor: 4, adjusted: 1, row: 'S1' })
    expect(combatSlam(9, [])).toEqual({ impact: 9, zone: 'head', armor: 0, adjusted: 9, row: 'S8' })
  })
})

describe('Trip / Throw (R4.3, A02)', () => {
  it('has the target resist at Advantage, leaves the thrower standing and nobody holding anybody, and rolls no hit location', () => {
    // Quality 3 + 2 Strength - 0 = Impact 5; no armor: S5, Dazed.
    const { plan, records } = royTrips(fight(), [32], 21, [99, 98])
    const attack = attackOf(records)
    expect(attack.maneuver!.target).toMatchObject({ dice: [99, 98], mode: 'advantage', success: false, contribution: 0, because: expect.stringContaining('Resisting a Trip / Throw') })
    expect(attack).toMatchObject({
      closed: true, outcome: 'wounded',
      maneuver: { impact: 5, slam: { impact: 5, zone: 'torso', armor: 0, adjusted: 5, row: 'S5', side: null } },
      landing: { table: 'slam', sideRoll: null, part: 'torso' }, row: { name: 'Breath knocked out', severity: 'Serious', trauma: 1 },
    })
    expect(stateOf(records).pairs ?? []).toEqual([])
    expect(woundOf(records)).toMatchObject({ target: { kind: 'character', sheetId: 'hero' }, traumaDelta: 1 })
    expect(cardParts(records)).toEqual(['Taken down', 'Dazed'])
    expect(plan.logs.map((log) => log.event)).toContain('Taken down: Impact 5, no torso armor: S5 Breath knocked out.')
  })

  it('reads the same Slam row through the head\'s armor at raw 8, whatever the torso wears (A19)', () => {
    // Quality 5 + 3 = 8: the head's Blunt 2 leaves 6, S6 Bruised ribs; the vest's 4 never counts.
    const { records } = royTrips(fight([helmet, vest]), [52], 31)
    expect(attackOf(records)).toMatchObject({ maneuver: { slam: { impact: 8, zone: 'head', armor: 2, adjusted: 6, row: 'S6' } }, row: { name: 'Bruised ribs' } })
  })

  it('is Taken down, not Knocked down: S1 costs no Action and no Defense', () => {
    // Quality 3 + 1 = 4 against the vest's 4: never below 1, S1.
    const { records } = royTrips(fight([vest]), [32], 11)
    expect(attackOf(records)).toMatchObject({ maneuver: { slam: { adjusted: 1, row: 'S1' } }, row: { name: 'Taken down', severity: 'Minor', trauma: 0 } })
    expect(cardParts(records)).toEqual(['Taken down'])
    const wayne = stateOf(records).combatants.find((entry) => entry.key === HERO)!
    expect(wayne.lost ?? null).toBeFalsy()
  })

  it('stops at Impact 0 or less with the target still standing and no Slam', () => {
    // Quality 3 + 1 - 4 (Wayne's 41 resists 4) = 0.
    const { records } = royTrips(fight(), [32], 11, [41, 99])
    expect(attackOf(records)).toMatchObject({ outcome: 'failed', maneuver: { impact: 0, result: 'Wayne keeps their feet.' } })
    expect(attackOf(records).maneuver!.slam).toBeUndefined()
    expect(stateOf(records).woundOutbox).toEqual([])
  })
})

describe('the Slam rows that ask for more (A20)', () => {
  it('S4 rolls a d10 for the landing side, and only that hand\'s item can drop, unless Handle keeps hold', () => {
    // Quality 3 + 1 = 4: S4. The side d10 7 is odd: the left hand, which holds the sock.
    const { records } = royTrips(fight([sock]), [32], 11, [99, 99], [7])
    expect(stateOf(records).attack).toMatchObject({ step: 'check', maneuver: { slam: { row: 'S4', side: 7 } }, landing: { part: 'hand-L' } })
    expect(stateOf(records).pendingActions).toEqual([{ combatantKey: HERO, action: 'check' }])
    const dropped = act(records, { type: 'check', actor: HERO, by: player, dice: [99] }).records
    expect(woundOf(dropped).drop).toMatchObject({ hand: 'left', held: 'Sock', kept: false })
    const kept = act(records, { type: 'check', actor: HERO, by: player, dice: [5] }).records
    expect(woundOf(kept).drop).toBeUndefined()
    // An even die lands on the empty right hand: nothing to keep hold of, and no Check is rolled.
    const right = royTrips(fight([sock]), [32], 11, [99, 99], [4]).records
    const emptyHand = act(right, { type: 'check', actor: HERO, by: player, dice: [] }).records
    expect(attackOf(emptyHand)).toMatchObject({ closed: true, landing: { part: 'hand-R' }, checks: [] })
    expect(woundOf(emptyHand).drop).toBeUndefined()
  })

  it('S7 Dazes either way; a failed Body Save adds -10 Handle and its Trauma, a passed one costs no Trauma', () => {
    // Quality 5 + 2 = 7: the head, no armor, S7.
    const { records } = royTrips(fight(), [52], 21)
    expect(stateOf(records).attack).toMatchObject({ step: 'check', row: { name: 'Head bounced off the floor', check: { kind: 'save', against: 'Body' } } })
    const passed = act(records, { type: 'check', actor: HERO, by: player, dice: [5] }).records
    expect(woundOf(passed).traumaDelta).toBe(0)
    expect(cardParts(passed).sort()).toEqual(['Dazed', 'Taken down'])
    const failed = act(records, { type: 'check', actor: HERO, by: player, dice: [99] }).records
    expect(woundOf(failed).traumaDelta).toBe(1)
    expect(cardParts(failed).sort()).toEqual(['Concussion', 'Dazed', 'Taken down'])
  })

  it('S8 knocks the target unconscious for 2d10 minutes with +1d5 Minimum Stress, Severe and two Trauma', () => {
    // Quality 5 + 3 = 8: S8. The minutes roll 3 and 4, the Minimum Stress 2.
    const { records } = royTrips(fight(), [52], 31, [99, 99], [3, 4, 2])
    expect(attackOf(records)).toMatchObject({ closed: true, row: { name: 'Slammed senseless', severity: 'Severe', trauma: 2 } })
    expect(woundOf(records)).toMatchObject({ traumaDelta: 2, minimumStressDelta: 2 })
    expect(stateOf(records).combatants.find((entry) => entry.key === HERO)!.unconscious).toBe(true)
  })
})

describe('Trip / Throw from a Clinch (R4.2, R4.3, A02, A05)', () => {
  const royHolds = (records: CombatRecords, row: string, level: number, pinned: ('left' | 'right')[] = []) =>
    withHold(records, { holderKey: ROY, heldKey: HERO, level, row, holderHands: level >= 5 ? ['left', 'right'] : ['left'], pinned })

  it('rolls the Holder\'s Handle at Advantage from Hold Level 5 and ends the Clinch as the target goes down', () => {
    let records = act(royHolds(fight(), 'C3', 5, ['left', 'right']), { type: 'declare', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree') }).records
    records = act(records, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    records = act(records, { type: 'declare', actor: ROY, aim: trip }).records
    records = act(records, { type: 'declare', actor: DALE, full: true, against: HERO }).records
    records = act(records, { type: 'roll', actor: ROY, aim: trip, dice: [80, 32] }).records
    expect(stateOf(records).attack!.roll).toMatchObject({ roll: 32, mode: 'advantage', because: expect.stringContaining('Takedown from the Bear hug') })
    records = act(records, { type: 'strength', actor: ROY, dice: [21] }).records
    const { records: down } = act(records, { type: 'resist', actor: HERO, by: player, dice: [99, 99] })
    expect(attackOf(down)).toMatchObject({ outcome: 'wounded', maneuver: { slam: { row: 'S5' } } })
    expect(pairOf(stateOf(down), ROY)).toBeNull()
  })

  it('lets Held try it at the Holder with an arm free, keeps the hold on a failure, and refuses it with both arms pinned', () => {
    const atRoy = maneuver(ROY, 'tripThrow')
    let records = act(royHolds(fight(), 'C2b', 3), { type: 'declare', actor: HERO, by: player, aim: atRoy }).records
    records = act(records, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    records = act(records, { type: 'declare', actor: ROY, full: true, against: HERO }).records
    records = act(records, { type: 'declare', actor: DALE, full: true, against: HERO }).records
    // Dale and Roy only guard; Wayne's turn comes: a miss leaves the hold as it was.
    const missed = act(records, { type: 'roll', actor: HERO, by: player, aim: atRoy, dice: [99] }).records
    expect(pairOf(stateOf(missed), HERO)).toMatchObject({ holderKey: ROY, level: 3 })

    expect(() => act(royHolds(fight(), 'C3', 5, ['left', 'right']), { type: 'declare', actor: HERO, by: player, aim: atRoy }))
      .toThrow("Both of Wayne's arms are pinned: Break Free is the only choice.")
  })

  it('is for the partner alone from inside a hold, and never at someone already on the ground', () => {
    let records = act(royHolds(fight(), 'C2b', 3), { type: 'declare', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree') }).records
    records = act(records, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    expect(() => act(records, { type: 'declare', actor: ROY, aim: maneuver(DALE, 'tripThrow') })).toThrow('From a hold, a takedown is for Wayne.')
    const state = stateOf(records)
    const proneWayne: CombatRecords = { ...records, fight: { ...records.fight!, state: { ...state, pairs: [], combatants: state.combatants.map((entry) => entry.key === HERO ? { ...entry, prone: true as const } : entry) } } }
    expect(() => act(proneWayne, { type: 'declare', actor: ROY, aim: trip })).toThrow('Wayne is already on the ground.')
  })
})
