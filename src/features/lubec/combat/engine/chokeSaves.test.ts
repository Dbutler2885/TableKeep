/**
 * GC4, choked past out (A23): a choke kept on through the end of the round after GC3 triggers one Body Save; a release
 * before that boundary cancels it; success starts no countdown and the same choke never asks again; failure records
 * the failed Save's Stress and one d4 Death Save countdown from the trigger round, which a later Release cannot touch.
 */
import { describe, expect, it } from 'vitest'
import { act, DALE, declaredRound, HERO, maneuver, player, ROY, settledFight, sheetOf, stateOf, withHold } from './grappleFixtures'
import { withChokesDue } from './chokes'
import { pairOf } from './pairs'
import type { CombatChoke, CombatRecords, CombatState } from './types'

const entropy = (dice: number[] = []) => ({ die: () => dice.shift() ?? 1, id: (purpose: string, index: number) => `${purpose}-${index}` }) as never

/** Roy on top of Wayne in a Chokehold, in `round`, with this choke. */
function choking(round: number, choke: CombatChoke | null): CombatRecords {
  const base = settledFight([sheetOf('hero', 'Wayne', 'character'), sheetOf('roy', 'Roy', 'npc'), sheetOf('dale', 'Dale', 'npc')])
  const held = withHold(base, { kind: 'ground', holderKey: ROY, heldKey: HERO, level: 6, row: 'G4', holderHands: ['left', 'right'], pinned: [], choke })
  const state = stateOf(held)
  const combatants = state.combatants.map((entry) => (entry.key === ROY || entry.key === HERO ? { ...entry, grounded: true as const } : entry))
  return { ...held, fight: { ...held.fight!, state: { ...state, round, combatants } } }
}

const at = (records: CombatRecords, patch: Partial<CombatState>): CombatRecords => ({ ...records, fight: { ...records.fight!, state: { ...stateOf(records), ...patch } } })
const pastOut = { started: 2, due: 4, roll: 2, landed: 4 }

describe('GC4 falling due (A23)', () => {
  it('triggers once at the end of round 5 for a choke whose GC3 landed at the end of round 4, and never again for it', () => {
    const { state, logs } = withChokesDue(stateOf(choking(5, pastOut)), entropy())
    expect(state.chokeSaves).toEqual([{ id: 'choke-save-0', heldKey: HERO, holderKey: ROY, round: 5 }])
    expect(pairOf(state, HERO)!.choke).toEqual({ ...pastOut, escalated: 5 })
    expect(logs.map((log) => log.event)).toEqual(['Wayne is still choked by Roy, past out: Choked past out. A Body Save decides whether a Death Save countdown starts.'])
    // GC4 charges nothing at the trigger: no Trauma, no wound.
    expect(state.woundOutbox).toEqual(stateOf(choking(5, pastOut)).woundOutbox)
    expect(withChokesDue(state, entropy()).state.chokeSaves).toHaveLength(1)
    expect(withChokesDue({ ...state, round: 6, chokeSaves: [] }, entropy()).state.chokeSaves).toEqual([])
  })

  it('is not due at the end of GC3\'s own round, nor a round late', () => {
    expect(withChokesDue(stateOf(choking(4, pastOut)), entropy()).state.chokeSaves ?? []).toEqual([])
    expect(withChokesDue(stateOf(choking(6, pastOut)), entropy()).state.chokeSaves ?? []).toEqual([])
  })

  it('is canceled by a release in round 5, before its end: the GM\'s Release leaves no choke to escalate', () => {
    const records = choking(5, pastOut)
    const released = act(records, { type: 'adjustHold', pairId: 'pair-1', release: true }).records
    expect(stateOf(released).pairs ?? []).toEqual([])
    expect(withChokesDue(stateOf(released), entropy()).state.chokeSaves ?? []).toEqual([])
    // A new choke on the same pair starts its own countdown: no GC3 yet, so no GC4.
    const fresh = choking(5, { started: 5, due: 7, roll: 2 })
    expect(withChokesDue(stateOf(fresh), entropy()).state.chokeSaves ?? []).toEqual([])
  })
})

/** Round 5 ends with the choke still on: GC4 waits on Wayne's Body Save in round 6. */
function triggered(): CombatRecords {
  const records = choking(5, pastOut)
  const { state } = withChokesDue(stateOf(records), entropy())
  return at(records, { ...state, round: 6 })
}

describe('GC4\'s Body Save (A23)', () => {
  it('fails once: +1 Stress, no Trauma, one d4 Critical countdown due at the end of round 5 + d4, which a later Release keeps', () => {
    const { plan, records } = act(triggered(), { type: 'chokeSave', actor: HERO, by: player, dice: [99, 3] })
    const state = stateOf(records)
    expect(state.chokeSaves).toEqual([])
    const wound = state.woundOutbox.at(-1)!
    // The countdown runs from the trigger round, so the sheet's timer card and the engine name the same round.
    expect(wound).toMatchObject({ target: { kind: 'character', sheetId: 'hero' }, originatingRound: 5, effectiveRound: 5, traumaDelta: 0, stressDelta: 1 })
    expect(wound.effects).toHaveLength(1)
    expect(wound.effects![0]).toMatchObject({ countdown: { kind: 'critical', rounds: 3 }, wound: { table: 'choke', row: 'Choked past out', trauma: 0, stress: 1, dice: { 'Critical d4': [3] } } })
    expect(state.countdowns).toEqual([expect.objectContaining({ key: HERO, kind: 'critical', dueRound: 8 })])
    expect(plan.logs.map((log) => log.event)).toContain("Wayne's Body Save fails: +1 Stress, and a Death Save is due at the end of round 8 (d4 3).")
    // The GM's Release after the Save ends the hold, not the countdown, and charges nothing more.
    const released = stateOf(act(records, { type: 'adjustHold', pairId: 'pair-1', release: true }).records)
    expect(released.countdowns).toEqual(state.countdowns)
    expect(released.woundOutbox).toEqual(state.woundOutbox)
    expect(() => act(records, { type: 'chokeSave', actor: HERO, by: player, dice: [99, 3] })).toThrow('There is no Body Save waiting.')
  })

  it('succeeds: no countdown and no Stress, and the same choke kept on never asks again', () => {
    const { plan, records } = act(triggered(), { type: 'chokeSave', actor: HERO, by: player, dice: [1] })
    const state = stateOf(records)
    expect(state.chokeSaves).toEqual([])
    expect(state.woundOutbox).toEqual(stateOf(triggered()).woundOutbox)
    expect(state.countdowns ?? []).toEqual([])
    expect(plan.logs.map((log) => log.event)).toContain("Wayne's Body Save stops the Critical countdown.")
    expect(withChokesDue(state, entropy()).state.chokeSaves).toEqual([])
    expect(withChokesDue({ ...state, round: 7 }, entropy()).state.chokeSaves).toEqual([])
  })

  it('is Bottom\'s controller\'s own roll, and the fight cannot close over it', () => {
    expect(() => act(triggered(), { type: 'chokeSave', actor: ROY, by: player })).toThrow('That combatant belongs to someone else.')
    expect(() => act(triggered(), { type: 'chokeSave', actor: ROY })).toThrow('There is no Body Save waiting.')
    expect(() => act(triggered(), { type: 'close' })).toThrow("Wayne's Body Save for the choke comes first.")
    // The GM may roll it for an absent player.
    expect(stateOf(act(triggered(), { type: 'chokeSave', actor: HERO, dice: [1] }).records).chokeSaves).toEqual([])
  })
})

describe('GC4 in the round flow (A23)', () => {
  it('triggers as round 5 ends, and round 6 waits for the Save before it can end', () => {
    // Round 5: Wayne's Break Free misses, and the round ends with the choke still on.
    let current = declaredRound(choking(5, pastOut), { aim: maneuver(ROY, 'breakFree') }, { full: true, against: HERO })
    current = act(current, { type: 'roll', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree'), dice: [99] }).records
    const ended = act(current, { type: 'continue' })
    expect(stateOf(ended.records)).toMatchObject({ round: 6, phase: 'movement', chokeSaves: [{ heldKey: HERO, round: 5 }] })
    expect(ended.plan.logs.map((log) => log.event)).toContain('Wayne is still choked by Roy, past out: Choked past out. A Body Save decides whether a Death Save countdown starts.')
    // Round 6 plays out; its end waits on the Save.
    const stay = { choice: 'stay', pickup: null }
    current = act(ended.records, { type: 'move', actor: HERO, by: player, ...stay }).records
    current = act(current, { type: 'npcMovement', choices: { [ROY]: stay, [DALE]: stay } }).records
    current = act(current, { type: 'settleMovement' }).records
    current = declaredRound(current, { aim: maneuver(ROY, 'breakFree') }, { full: true, against: HERO })
    current = act(current, { type: 'roll', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree'), dice: [99] }).records
    current = act(current, { type: 'continue' }).records
    expect(stateOf(current)).toMatchObject({ round: 6, phase: 'attack' })
    // A d4 of 1: the Death Save is due at the end of round 6, which the Save comes before.
    const saved = act(current, { type: 'chokeSave', actor: HERO, by: player, dice: [99, 1] })
    expect(stateOf(saved.records)).toMatchObject({ round: 7, phase: 'movement', chokeSaves: [] })
    expect(saved.plan.logs.map((log) => log.event)).toEqual(expect.arrayContaining([
      "Wayne's Body Save fails: +1 Stress, and a Death Save is due at the end of round 6 (d4 1).",
      "Wayne's Critical countdown from Choked past out is due: a Death Save, which the GM resolves privately.",
    ]))
  })
})
