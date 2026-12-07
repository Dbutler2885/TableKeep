/**
 * Striking into a hold from outside it, and the GM's correction of a hold (R1.3, R3.1, R5.1, A12, A15): the outsider
 * modes against each role, the Holder's missing Defense against anyone but Held, the Human Shield's single
 * Quality 0 hit on Held, the PC-on-PC and Disarm misses that stay misses, and Release / Adjust Hold by pair id.
 */
import { describe, expect, it } from 'vitest'
import { LUBEC_FISTICUFFS_ID } from '../../fight/lubecFightRequest'
import { pairOf } from './pairs'
import { act, DALE, gm, HERO, knife, maneuver, player, ROY, settledFight, sheetOf, stateOf, withHold } from './grappleFixtures'
import type { CombatAim, CombatRecords } from './types'

const MIA = 'character:mia'
const punch = (targetKey: string, defense: CombatAim['defense'] = null): CombatAim => ({ targetKey, weaponItemId: LUBEC_FISTICUFFS_ID, attackId: 'punch', defense })
const fight = (royItems: Record<string, unknown>[] = []) => settledFight([sheetOf('hero', 'Wayne', 'character'), sheetOf('roy', 'Roy', 'npc', royItems), sheetOf('dale', 'Dale', 'npc')])

/** Roy holds Wayne at `row` and `level`, one hand, nothing pinned unless the row pins. */
const royHolds = (records: CombatRecords, row: string, level: number) =>
  withHold(records, { holderKey: ROY, heldKey: HERO, level, row, holderHands: row === 'C3' || row === 'C4' ? ['left', 'right'] : ['left'], pinned: row === 'C3' || row === 'C4' ? ['left', 'right'] : [] })

/** Wayne (held) punches Roy with a line of `line` against Dale; Roy guards Wayne; Dale punches `daleAt`. Dale acts first. */
function declared(records: CombatRecords, daleAt: string, line = 20): CombatRecords {
  let current = act(records, { type: 'declare', actor: HERO, by: player, aim: punch(ROY, line ? { against: DALE, amount: line } : null) }).records
  current = act(current, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
  current = act(current, { type: 'declare', actor: ROY, full: true, against: HERO }).records
  return act(current, { type: 'declare', actor: DALE, aim: punch(daleAt) }).records
}

const events = (plan: { logs: { event: string }[] }) => plan.logs.map((log) => log.event)

describe('outsider modes and Defense (R5.1, A12)', () => {
  it('rolls at Advantage against Held, and at Disadvantage against a Holder only from Clinch 3', () => {
    const atHeld = act(declared(royHolds(fight(), 'C1', 2), HERO), { type: 'roll', actor: DALE, aim: punch(HERO), dice: [90, 12, 50] })
    expect(stateOf(atHeld.records).attack!.roll).toMatchObject({ roll: 12, mode: 'advantage', dice: [90, 12] })
    const levelTwo = act(declared(royHolds(fight(), 'C1', 2), ROY), { type: 'roll', actor: DALE, aim: punch(ROY), dice: [12, 50] })
    expect(stateOf(levelTwo.records).attack!.roll).toMatchObject({ roll: 12, hit: true })
    expect(stateOf(levelTwo.records).attack!.roll!.mode).toBeUndefined()
    const levelThree = act(declared(royHolds(fight(), 'C2b', 3), ROY), { type: 'roll', actor: DALE, aim: punch(ROY), dice: [12, 34, 50] })
    expect(stateOf(levelThree.records).attack!.roll).toMatchObject({ roll: 12, quality: 1, mode: 'disadvantage', because: expect.stringContaining('Human Shield') })
  })

  it('gives the Holder no Defense line against an outsider, declared or kept from before the hold', () => {
    const held = royHolds(fight(), 'C2b', 3)
    let current = act(held, { type: 'declare', actor: HERO, by: player, aim: punch(ROY) }).records
    current = act(current, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    expect(() => act(current, { type: 'declare', actor: ROY, full: true, against: DALE })).toThrow('Roy is holding Wayne: no Defense against anyone else.')
    expect(() => act(current, { type: 'declare', actor: ROY, aim: punch(HERO, { against: DALE, amount: 20 }) })).toThrow('no Defense against anyone else')
    // A line Roy named against Dale before he took hold: Dale's hit lands with no Defense roll.
    let before = act(fight(), { type: 'declare', actor: HERO, by: player, aim: punch(ROY) }).records
    before = act(before, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    before = act(before, { type: 'declare', actor: ROY, aim: punch(HERO, { against: DALE, amount: 20 }) }).records
    before = act(royHolds(before, 'C2b', 3), { type: 'declare', actor: DALE, aim: punch(ROY) }).records
    const hit = act(before, { type: 'roll', actor: DALE, aim: punch(ROY), dice: [5, 12, 50] })
    expect(stateOf(hit.records).attack).toMatchObject({ step: 'location', aim: { targetKey: ROY } })
  })
})

describe('Human Shield (R5.1, A12)', () => {
  it('turns an outsider\'s kept miss at a Holder from Clinch 3 into one Quality 0 hit on Held, who defends with their own line', () => {
    const { plan, records } = act(declared(royHolds(fight(), 'C2b', 3), ROY), { type: 'roll', actor: DALE, aim: punch(ROY), dice: [95, 97] })
    expect(stateOf(records).attack).toMatchObject({ step: 'defense', aim: { targetKey: HERO }, shield: { holderKey: ROY }, roll: { hit: false, dice: [95, 97] } })
    expect(events(plan)).toContain("Human Shield: Dale's miss at Roy lands on Wayne at Quality 0.")
    // Wayne's line of 20 against Dale fails on 99: Quality 0 goes on to the hit's location.
    const landed = act(records, { type: 'defend', actor: HERO, by: player, split: { amount: 0 }, dice: [99, 50] })
    expect(stateOf(landed.records).attack).toMatchObject({ step: 'location', net: 0, aim: { targetKey: HERO } })
    // A line that holds takes the Quality 0 hit below 0: dodged.
    const held = act(records, { type: 'defend', actor: HERO, by: player, split: { amount: 0 }, dice: [5] })
    expect(stateOf(held.records).lastAttack ?? stateOf(held.records).attack).toMatchObject({ outcome: 'dodged' })
  })

  it('lands the Quality 0 hit at once when Held has no line against the attacker', () => {
    const { records } = act(declared(royHolds(fight(), 'C2b', 4), ROY, 0), { type: 'roll', actor: DALE, aim: punch(ROY), dice: [95, 97, 50] })
    expect(stateOf(records).attack).toMatchObject({ step: 'location', net: 0, aim: { targetKey: HERO }, shield: { holderKey: ROY } })
  })

  it('leaves a miss a miss below Clinch 3, from a PC at a PC behind the Holder, and on a Disarm', () => {
    const low = act(declared(royHolds(fight(), 'C1', 2), ROY), { type: 'roll', actor: DALE, aim: punch(ROY), dice: [95] })
    expect(stateOf(low.records).lastAttack ?? stateOf(low.records).attack).toMatchObject({ outcome: 'miss' })
    expect(stateOf(low.records).attack?.shield ?? stateOf(low.records).lastAttack?.shield).toBeFalsy()

    // Roy holds Mia, another player's character; Wayne misses Roy: no PC-on-PC hit.
    let pcs = settledFight([sheetOf('hero', 'Wayne', 'character'), sheetOf('roy', 'Roy', 'npc'), sheetOf('dale', 'Dale', 'npc'), sheetOf('mia', 'Mia', 'character')], [MIA])
    pcs = withHold(pcs, { holderKey: ROY, heldKey: MIA, level: 3, row: 'C2b' })
    pcs = act(pcs, { type: 'declare', actor: MIA, by: player, aim: punch(ROY) }).records
    pcs = act(pcs, { type: 'answerDeclaration', combatantKey: MIA, approve: true }).records
    pcs = act(pcs, { type: 'declare', actor: HERO, by: player, aim: punch(ROY) }).records
    pcs = act(pcs, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    pcs = act(pcs, { type: 'declare', actor: ROY, full: true, against: MIA }).records
    pcs = act(pcs, { type: 'declare', actor: DALE, full: true, against: HERO }).records
    // Dale guarded, Roy guarded: Wayne's turn comes first of the attackers.
    const missed = act(pcs, { type: 'roll', actor: HERO, by: player, aim: punch(ROY), dice: [95, 97] })
    const settled = stateOf(missed.records).lastAttack ?? stateOf(missed.records).attack
    expect(settled).toMatchObject({ outcome: 'miss', aim: { targetKey: ROY } })
    expect(settled!.shield).toBeFalsy()

    // Dale's outside Disarm of Roy's knife, at Disadvantage behind the shield, misses and strikes no one.
    let disarm = royHolds(fight([knife]), 'C2b', 3)
    disarm = act(disarm, { type: 'declare', actor: HERO, by: player, aim: punch(ROY) }).records
    disarm = act(disarm, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    disarm = act(disarm, { type: 'declare', actor: ROY, full: true, against: HERO }).records
    const aim = { ...maneuver(ROY, 'disarm'), targetItemId: 'knife' }
    disarm = act(disarm, { type: 'declare', actor: DALE, aim }).records
    const outside = act(disarm, { type: 'roll', actor: DALE, aim, dice: [95, 97] })
    const done = stateOf(outside.records).lastAttack ?? stateOf(outside.records).attack
    expect(done).toMatchObject({ outcome: 'miss', aim: { targetKey: ROY } })
    expect(done!.shield).toBeFalsy()
  })
})

describe('the GM\'s Release / Adjust Hold (R1.3, A15)', () => {
  const adjust = (records: CombatRecords, payload: object, by = gm) => act(records, { type: 'adjustHold', by, ...payload })

  it('corrects the current hold to a new row and level, as a replacement a stale correction cannot touch', () => {
    const records = royHolds(fight(), 'C2b', 3)
    const pairId = pairOf(stateOf(records), ROY)!.id
    const { plan, records: corrected } = adjust(records, { pairId, level: 5, row: 'C3' })
    const next = pairOf(stateOf(corrected), ROY)!
    expect(next).toMatchObject({ level: 5, row: 'C3', holderHands: ['left', 'right'], pinned: ['left', 'right'] })
    expect(next.id).not.toBe(pairId)
    expect(events(plan)).toEqual(["The GM corrected Roy's hold on Wayne: Clinch 3 · Headlock → Clinch 5 · Bear hug."])
    // The correction aimed at the hold it replaced is stale.
    expect(() => adjust(corrected, { pairId, level: 1, row: 'C1' })).toThrow('That hold has changed. Look at it again.')
    expect(() => adjust(corrected, { pairId, release: true })).toThrow('That hold has changed.')
    // An Arm tied up needs its arm named; the same hold again changes nothing.
    expect(() => adjust(corrected, { pairId: next.id, level: 3, row: 'C2a' })).toThrow('Choose which arm to tie up.')
    expect(adjust(corrected, { pairId: next.id, level: 3, row: 'C2a', pin: 'right' }).plan.fight.state.pairs).toEqual([expect.objectContaining({ row: 'C2a', pinned: ['right'], holderHands: ['left'] })])
    expect(() => adjust(corrected, { pairId: next.id, level: 5, row: 'C3' })).toThrow('That is the hold already.')
    expect(() => adjust(corrected, { pairId: next.id, level: 5, row: 'C1' })).toThrow('Choose a hold that Hold Level 5 reads.')
  })

  it('releases the hold, refuses a player, and refuses a row the holder has no hands for', () => {
    const records = royHolds(fight([knife]), 'C2b', 3)
    const pairId = pairOf(stateOf(records), ROY)!.id
    expect(() => adjust(records, { pairId, release: true }, player)).toThrow('Only the GM can do that.')
    expect(() => adjust(records, { pairId, level: 5, row: 'C3' })).toThrow('Roy has no free hands for Bear hug.')
    const released = adjust(records, { pairId, release: true })
    expect(released.plan.fight.state.pairs).toEqual([])
    expect(events(released.plan)).toEqual(["The GM released Roy's hold on Wayne."])
  })

  it('waits until a roll that reads the hold has finished', () => {
    let records = royHolds(fight(), 'C2b', 4)
    records = act(records, { type: 'declare', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree') }).records
    records = act(records, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    records = act(records, { type: 'declare', actor: ROY, full: true, against: HERO }).records
    records = act(records, { type: 'declare', actor: DALE, full: true, against: HERO }).records
    records = act(records, { type: 'roll', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree'), dice: [25] }).records
    const pairId = pairOf(stateOf(records), ROY)!.id
    expect(() => adjust(records, { pairId, level: 2, row: 'C1' })).toThrow("Finish Wayne's Break Free first, then correct the hold.")
  })
})

describe('a wound on its way to someone in a hold (R5.2, A13)', () => {
  /** A wound landed on Roy that his sheet has not taken yet. */
  const dueToRoy = (records: CombatRecords): CombatRecords => {
    const state = stateOf(records)
    const wound = { id: 'w', target: { kind: 'npc', sheetId: 'roy' }, effectiveRound: state.round } as unknown as (typeof state.woundOutbox)[number]
    return { ...records, fight: { ...records.fight!, state: { ...state, woundOutbox: [wound] } } }
  }

  it('reaches the sheet before an outsider strikes into the hold', () => {
    let records = royHolds(fight(), 'C2b', 3)
    records = act(records, { type: 'declare', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree') }).records
    records = act(records, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    records = act(records, { type: 'declare', actor: ROY, full: true, against: HERO }).records
    records = act(records, { type: 'declare', actor: DALE, aim: punch(ROY) }).records
    // Dale is first: his punch into the hold waits on Roy's wound, as Wayne's Break Free would.
    expect(() => act(dueToRoy(records), { type: 'roll', actor: DALE, aim: punch(ROY), dice: [12, 34, 50] })).toThrow('Waiting for wounds to reach the sheet')
  })
})
