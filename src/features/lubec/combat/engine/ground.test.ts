/**
 * Ground holds through the engine with scripted dice (R4.4-R4.7, the Ground Control Table, the choke countdown, A02,
 * A05, A06, A21): Pin / Mount from standing at the plain Impact with no Slam, each row's roles, Break Free stepping
 * down, escaping at 0 and Escape or Reverse below it, plain Tighten, Release leaving both down, and the choke.
 */
import { describe, expect, it } from 'vitest'
import { act, DALE, declaredRound, HERO, knife, maneuver, player, ROY, settledFight, sheetOf, sock, stateOf, withHold } from './grappleFixtures'
import { chokeAfter } from './holds'
import { withChokesDue } from './chokes'
import { holdMovementRefusal, pairOf } from './pairs'
import type { CombatAttack, CombatPair, CombatRecords } from './types'

const downEffect = { id: 'down', name: 'Knocked down', cause: 'Sweep', steps: [{ modifiers: [], labels: [], until: 'combat-end' as const, restrictions: [{ kind: 'down' as const }] }] }
const helmet = { id: 'helmet', name: 'Helmet', kind: 'armor', carrier: 'worn', size: 1, qty: 1, weight: 'normal', note: '', armor: { cut: 0, pierce: 0, blunt: 3, gun: 0 }, locs: ['head', 'torso'] }

/** Wayne starts the fight on the ground; Roy and Dale stand. */
function fight(heroItems: Record<string, unknown>[] = []): CombatRecords {
  const hero = sheetOf('hero', 'Wayne', 'character', heroItems)
  return settledFight([{ ...hero, sheet: { ...hero.sheet, effects: [downEffect] } }, sheetOf('roy', 'Roy', 'npc'), sheetOf('dale', 'Dale', 'npc')])
}

const guard = (against: string) => ({ full: true, against })
const attackOf = (records: CombatRecords): CombatAttack => stateOf(records).attack ?? stateOf(records).lastAttack!
const fighter = (records: CombatRecords, key: string) => stateOf(records).combatants.find((entry) => entry.key === key)!

/** Roy (Handle 60, Strength 50) pins Wayne, who guards against him: Roy's Handle at Advantage, Wayne's Strength at Disadvantage. */
function royPins(records: CombatRecords, roll: number[], strength: number, resist = [99, 99]) {
  let current = declaredRound(records, guard(ROY), { aim: maneuver(HERO, 'pinMount') })
  current = act(current, { type: 'roll', actor: ROY, aim: maneuver(HERO, 'pinMount'), dice: roll }).records
  current = act(current, { type: 'defend', actor: HERO, by: player, split: { amount: 0 }, dice: [99] }).records
  current = act(current, { type: 'strength', actor: ROY, dice: [strength] }).records
  return act(current, { type: 'resist', actor: HERO, by: player, dice: resist })
}

/** Top (Roy unless named) on top of Wayne at this row, already down with him. */
function royOnTop(records: CombatRecords, pair: Partial<CombatPair> & Pick<CombatPair, 'level' | 'row'>): CombatRecords {
  const held = withHold(records, { kind: 'ground', holderKey: ROY, heldKey: HERO, holderHands: [], pinned: [], ...pair })
  const state = stateOf(held)
  const top = pair.holderKey ?? ROY
  return { ...held, fight: { ...held.fight!, state: { ...state, combatants: state.combatants.map((entry) => (entry.key === top ? { ...entry, grounded: true as const } : entry)) } } }
}

/** Roy guards against Wayne; Wayne, last to act, tries to Break Free with this Handle roll and Strength. */
function wayneBreaksFree(records: CombatRecords, roll: number, strength: number) {
  let current = declaredRound(records, { aim: maneuver(ROY, 'breakFree') }, guard(HERO))
  current = act(current, { type: 'roll', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree'), dice: [roll] }).records
  current = act(current, { type: 'defend', actor: ROY, split: { amount: 0 }, dice: [99] }).records
  return act(current, { type: 'strength', actor: HERO, by: player, dice: [strength] })
}

describe('Pin / Mount from standing (R4.4, A02)', () => {
  it('rolls Handle at Advantage against Strength at Disadvantage, reads no Slam, and offers the hold at the plain Impact', () => {
    // Roy keeps the lower of 32 and 99: Quality 3. Strength 21 adds 2; Wayne's 99 and 98 add nothing: Impact 5.
    const { records } = royPins(fight([helmet]), [32, 99], 21, [99, 98])
    const attack = attackOf(records)
    expect(attack.roll).toMatchObject({ mode: 'advantage' })
    expect(attack.maneuver!.target).toMatchObject({ dice: [99, 98], mode: 'disadvantage', because: expect.stringContaining('Resisting a Pin / Mount') })
    expect(attack).toMatchObject({ step: 'grip', maneuver: { impact: 5, grip: { level: 5, holderKey: ROY, mode: 'new', kind: 'ground' } } })
    expect(attack.maneuver!.slam).toBeUndefined()
    expect(stateOf(records).woundOutbox).toEqual([])
    // Armor never touches it: the helmet's 3 Blunt would have taken it to 2.
    const pinned = act(records, { type: 'grip', actor: ROY, row: 'G3', drop: [] })
    expect(pairOf(stateOf(pinned.records), HERO)).toMatchObject({ kind: 'ground', holderKey: ROY, heldKey: HERO, level: 5, row: 'G3', holderHands: ['left', 'right'], pinned: ['left', 'right'] })
    expect(pinned.plan.logs.map((log) => log.event)).toContain('Roy has Wayne pinned: Ground 5 · Full pin.')
    expect(fighter(pinned.records, ROY).grounded).toBe(true)
  })

  it('takes a weaker row at the top of its band, asking which arm Mounted traps', () => {
    const { records } = royPins(fight(), [32, 99], 21)
    expect(() => act(records, { type: 'grip', actor: ROY, row: 'G2', drop: [] })).toThrow('Choose which arm to tie up.')
    const mounted = act(records, { type: 'grip', actor: ROY, row: 'G2', pin: 'right', drop: [] }).records
    expect(pairOf(stateOf(mounted), HERO)).toMatchObject({ level: 4, row: 'G2', holderHands: [], pinned: ['right'] })
  })

  it('is only for a standing attacker against someone already down and unheld', () => {
    const standing = settledFight([sheetOf('hero', 'Wayne', 'character'), sheetOf('roy', 'Roy', 'npc'), sheetOf('dale', 'Dale', 'npc')])
    expect(() => declaredRound(standing, guard(ROY), { aim: maneuver(HERO, 'pinMount') })).toThrow('Wayne is standing: Pin / Mount is for an opponent already down.')
    const held = royOnTop(fight(), { holderKey: DALE, level: 2, row: 'G1', holderHands: ['left'] })
    expect(() => declaredRound(held, { aim: maneuver(DALE, 'breakFree') }, { aim: maneuver(HERO, 'pinMount') })).toThrow('Wayne is already in a hold.')
  })

  it('lets Wayne squirm out at Impact 0 or less, with nobody holding anybody', () => {
    // Quality 1 and a missed Strength, against Wayne keeping the worse of 45 and 41 (4): Impact 1 - 4.
    const { records } = royPins(fight(), [12, 99], 99, [45, 41])
    expect(attackOf(records)).toMatchObject({ closed: true, outcome: 'failed', maneuver: { result: 'Wayne squirms out from under Roy.' } })
    expect(stateOf(records).pairs ?? []).toEqual([])
    expect(fighter(records, ROY).grounded).toBeUndefined()
  })
})

describe('the Ground Control Table\'s roles (A05)', () => {
  const declareRoy = (records: CombatRecords, roy: object) => declaredRound(records, { aim: maneuver(ROY, 'breakFree') }, roy)
  const punch = (target: string) => ({ aim: { targetKey: target, weaponItemId: 'fisticuffs', attackId: 'punch', defense: null } })

  it('G2 Mounted: both of Top\'s hands free, one arm trapped, Top attacks at Advantage and Bottom at Disadvantage', () => {
    const records = royOnTop(fight(), { level: 3, row: 'G2', pinned: ['left'] })
    expect(() => declareRoy(records, punch(HERO))).not.toThrow()
    const roy = act(declareRoy(records, punch(HERO)), { type: 'roll', actor: ROY, aim: punch(HERO).aim, dice: [99, 98] }).records
    expect(attackOf(roy).roll).toMatchObject({ mode: 'advantage', because: expect.stringContaining('Attacking from on top') })
    expect(() => act(records, { type: 'declare', actor: HERO, by: player, full: true, against: ROY })).toThrow('Wayne is pinned: Break Free or Attack.')
  })

  it('G3 Full pin: Top cannot Attack, Bottom has Break Free only', () => {
    const records = royOnTop(fight(), { level: 5, row: 'G3', holderHands: ['left', 'right'], pinned: ['left', 'right'] })
    // Neither has a usable hand to strike with: the same refusal a Clinch's Bear hug gives.
    expect(() => act(records, { type: 'declare', actor: HERO, by: player, ...punch(ROY) })).toThrow('That weapon cannot make that attack now. Choose again.')
    expect(() => act(records, { type: 'declare', actor: HERO, by: player, full: true, against: ROY })).toThrow('Wayne is pinned: Break Free or Attack.')
    expect(() => declareRoy(records, punch(HERO))).toThrow('That weapon cannot make that attack now. Choose again.')
  })

  it('G4 Chokehold: both of Bottom\'s arms free for an Attack at Disadvantage, Top choking with both hands', () => {
    const records = royOnTop(fight(), { level: 6, row: 'G4', holderHands: ['left', 'right'], pinned: [], choke: { started: 1, due: 3, roll: 2 } })
    expect(() => act(records, { type: 'declare', actor: HERO, by: player, ...punch(ROY) })).not.toThrow()
    expect(() => declareRoy(records, punch(HERO))).toThrow('That weapon cannot make that attack now. Choose again.')
  })

  it('keeps both roles on the ground: no Movement for Bottom, and no Stand for Top while the hold lasts', () => {
    const state = stateOf(royOnTop(fight(), { level: 3, row: 'G2', pinned: ['left'] }))
    for (const choice of ['run', 'evade', 'stand', 'leave', 'pickup'] as const) expect(holdMovementRefusal(state, HERO, choice)).toBe('Wayne is pinned under Roy: no Movement until free.')
    expect(holdMovementRefusal(state, HERO, 'stay')).toBeNull()
    for (const choice of ['run', 'evade', 'stand', 'leave'] as const) expect(holdMovementRefusal(state, ROY, choice)).toBe('Roy is on top of Wayne: Release or let them escape to get up.')
    expect(holdMovementRefusal(state, ROY, 'pickup')).toBeNull()
  })
})

describe('Break Free from under a Ground hold (R4.5, A06)', () => {
  // Wayne's Handle is 60; a double is a critical, so the rolls here avoid them.
  it('stays paired at 1 when Impact 1 comes off Ground 2', () => {
    // Wayne's Quality 1 and a missed Strength: Impact 1.
    const { records } = wayneBreaksFree(royOnTop(fight(), { level: 2, row: 'G1', holderHands: ['left'] }), 12, 99)
    expect(pairOf(stateOf(records), HERO)).toMatchObject({ level: 1, row: 'G1', holderKey: ROY })
    expect(attackOf(records).maneuver!.result).toBe('Hold Level 2 → 1, Scramble on top. Wayne is still pinned.')
  })

  it('leaves both down and unheld at exactly 0, with no Reversal to choose', () => {
    const { records } = wayneBreaksFree(royOnTop(fight(), { level: 2, row: 'G1', holderHands: ['left'] }), 21, 99)
    expect(stateOf(records).pairs).toEqual([])
    expect(attackOf(records)).toMatchObject({ closed: true, maneuver: { result: 'Wayne escaped from under Roy: both are down, unheld.' } })
    expect(fighter(records, ROY).grounded).toBe(true)
    expect(fighter(records, HERO).prone).toBe(true)
  })

  it('offers Escape or Reverse at the overshoot, rolling only Wayne\'s Strength, and commits only the branch chosen', () => {
    // Quality 3 + 2 = 5 off Ground 2: 3 below zero.
    const { records } = wayneBreaksFree(royOnTop(fight(), { level: 2, row: 'G1', holderHands: ['left'] }), 32, 21)
    expect(attackOf(records)).toMatchObject({ step: 'grip', maneuver: { impact: 5, grip: { level: 3, holderKey: HERO, mode: 'reverse', kind: 'ground' } } })
    expect(attackOf(records).maneuver!.target).toBeUndefined()
    expect(stateOf(records).pendingActions).toEqual([{ combatantKey: HERO, action: 'grip' }])
    // The old hold stands until Wayne chooses.
    expect(pairOf(stateOf(records), HERO)).toMatchObject({ holderKey: ROY })

    const escaped = act(records, { type: 'grip', actor: HERO, by: player, row: 'escape' }).records
    expect(stateOf(escaped).pairs).toEqual([])
    expect(attackOf(escaped).maneuver!.result).toBe('Wayne escaped from under Roy: both are down, unheld.')

    const reversed = act(records, { type: 'grip', actor: HERO, by: player, row: 'G2', pin: 'left', drop: [] }).records
    const pairs = stateOf(reversed).pairs!
    expect(pairs).toHaveLength(1)
    expect(pairs[0]).toMatchObject({ kind: 'ground', holderKey: HERO, heldKey: ROY, level: 3, row: 'G2', pinned: ['left'] })
    expect(pairs[0].id).not.toBe('pair-1')
    expect(attackOf(reversed).maneuver!.result).toBe('Wayne reversed onto Roy: Ground 3 · Mounted (left arm trapped).')
  })

  it('offers Escape and no invalid pair when the new Top has no usable hand for the one row the overshoot reaches', () => {
    // Quality 2 + 1 = 3 off Ground 2: 1 below zero, G1, which needs a hand; both of Wayne's arms are out of use.
    const arms = { id: 'arms', name: 'Broken arms', cause: 'Fall', steps: [{ modifiers: [], labels: [], until: 'combat-end' as const, restrictions: [{ kind: 'arm-unusable' as const, side: 'L' as const }, { kind: 'arm-unusable' as const, side: 'R' as const }] }] }
    const start = royOnTop(fight(), { level: 2, row: 'G1', holderHands: ['left'] })
    const broken = { ...start, sheets: start.sheets.map((sheet) => (sheet.sheetId === 'hero' ? { ...sheet, sheet: { ...sheet.sheet, effects: [...sheet.sheet.effects, arms] } } : sheet)) }
    const { records } = wayneBreaksFree(broken, 21, 11)
    expect(attackOf(records)).toMatchObject({ step: 'grip', maneuver: { grip: { level: 1, mode: 'reverse' } } })
    expect(() => act(records, { type: 'grip', actor: HERO, by: player, row: 'G1', drop: [] })).toThrow('Wayne has no usable hands for that hold.')
    expect(stateOf(act(records, { type: 'grip', actor: HERO, by: player, row: 'escape' }).records).pairs).toEqual([])
  })

  it('offers the overshoot\'s row with a free drop when Wayne\'s hands are only full', () => {
    const { records } = wayneBreaksFree(royOnTop(fight([sock, knife]), { level: 2, row: 'G1', holderHands: ['left'] }), 21, 11)
    const reversed = act(records, { type: 'grip', actor: HERO, by: player, row: 'G1', drop: ['sock'] }).records
    expect(pairOf(stateOf(reversed), ROY)).toMatchObject({ holderKey: HERO, level: 1, row: 'G1', holderHands: ['left'] })
    expect(stateOf(reversed).floor.map((entry) => entry.item.name)).toEqual(['Sock'])
  })
})

describe('Tighten and Release on the ground (R4.6, R4.7)', () => {
  /** Wayne guards; Roy, on top at Ground 2, tightens or releases. */
  const royTurn = (records: CombatRecords, attackId: string) => declaredRound(records, { aim: maneuver(ROY, 'breakFree') }, { aim: maneuver(HERO, attackId) })

  it('Tightens with plain Way A: no Handle Advantage, no Strength Disadvantage, no armor', () => {
    let current = royTurn(royOnTop(fight([helmet]), { level: 2, row: 'G1', holderHands: ['left'] }), 'tighten')
    current = act(current, { type: 'roll', actor: ROY, aim: maneuver(HERO, 'tighten'), dice: [32] }).records
    expect(attackOf(current).roll!.mode ?? 'normal').toBe('normal')
    current = act(current, { type: 'strength', actor: ROY, dice: [11] }).records
    current = act(current, { type: 'resist', actor: HERO, by: player, dice: [99] }).records
    // Quality 3 + 1 = 4 onto 2: Hold Level 6, Chokehold, read after the addition.
    expect(attackOf(current)).toMatchObject({ step: 'grip', maneuver: { impact: 4, grip: { level: 6, mode: 'tighten', kind: 'ground' } } })
    const choked = act(current, { type: 'grip', actor: ROY, row: 'G4', drop: [], dice: [2] })
    expect(pairOf(stateOf(choked.records), HERO)).toMatchObject({ level: 6, row: 'G4', choke: { started: 1, due: 3, roll: 2 } })
    expect(choked.plan.logs.map((log) => log.event)).toContain("Roy's choke on Wayne is on: it is due at the end of round 3 (d4 2).")
  })

  it('Releases on Roy\'s own turn for his Action, leaving both down and unheld, and Roy then Stands to get up', () => {
    let current = royTurn(royOnTop(fight(), { level: 2, row: 'G1', holderHands: ['left'] }), 'release')
    const released = act(current, { type: 'roll', actor: ROY, aim: maneuver(HERO, 'release') })
    current = released.records
    expect(stateOf(current).pairs).toEqual([])
    expect(released.plan.logs.map((log) => log.event)).toContain('Roy let go of Wayne: both are down, unheld.')
    expect(fighter(current, ROY).grounded).toBe(true)
    expect(fighter(current, HERO).prone).toBe(true)
    // Wayne's Break Free has nothing left to break; he passes, and in round 2 Roy Stands, which ends his grounding.
    current = act(current, { type: 'continue' }).records
    current = act(current, { type: 'pass', actor: HERO, by: player }).records
    expect(stateOf(current)).toMatchObject({ round: 2, phase: 'movement' })
    current = act(current, { type: 'move', actor: HERO, by: player, choice: 'stay', pickup: null }).records
    current = act(current, { type: 'npcMovement', choices: { [ROY]: { choice: 'stand', pickup: null }, [DALE]: { choice: 'stay', pickup: null } }, dice: [10] }).records
    expect(fighter(current, ROY).grounded).toBeUndefined()
  })
})

describe('the choke countdown (A21)', () => {
  const g4 = (choke: CombatPair['choke']): CombatPair =>
    ({ id: 'pair-1', kind: 'ground', holderKey: ROY, heldKey: HERO, level: 6, row: 'G4', holderHands: ['left', 'right'], pinned: [], choke })
  const die = (value: number) => ({ die: () => value, id: (purpose: string) => purpose }) as never

  it('rolls d4 when a choke starts, keeps the due round while the same choke stays on, and cancels when it goes', () => {
    expect(chokeAfter(null, g4(null), 1, die(2))).toEqual({ started: 1, due: 3, roll: 2 })
    const on = g4({ started: 1, due: 3, roll: 2 })
    // G4 to a choking G5 keeps it; a step below 6 or the free-hand G5 ends it.
    expect(chokeAfter(on, { ...on, level: 8, row: 'G5c' }, 2, null)).toEqual({ started: 1, due: 3, roll: 2 })
    expect(chokeAfter(on, { ...on, level: 5, row: 'G3', choke: undefined }, 2, null)).toBeNull()
    expect(chokeAfter(on, { ...on, level: 7, row: 'G5', choke: undefined }, 2, null)).toBeNull()
    // A Reversal is a new hold: a fresh d4.
    expect(chokeAfter(on, { ...on, id: 'pair-2', holderKey: HERO, heldKey: ROY }, 2, die(4))).toEqual({ started: 2, due: 6, roll: 4 })
  })

  it('lands GC3 once at the end of the round it falls due in: Serious, +1 Trauma, unconscious, and its Minimum Stress', () => {
    const records = royOnTop(fight(), { level: 6, row: 'G4', holderHands: ['left', 'right'], choke: { started: 0, due: 1, roll: 1 } })
    const dice = [3, 4, 2]
    const entropy = { die: () => dice.shift()!, id: (purpose: string, index: number) => `${purpose}-${index}` } as never
    const { state, logs } = withChokesDue(stateOf(records), entropy)
    const wound = state.woundOutbox.at(-1)!
    expect(wound).toMatchObject({ target: { kind: 'character', sheetId: 'hero' }, traumaDelta: 1, minimumStressDelta: 2 })
    expect(wound.effects![0]).toMatchObject({ name: 'Knocked unconscious', struckLocation: 'neck', wound: { table: 'choke', severity: 'Serious', trauma: 1, dice: { 'Unconscious 2d10 minutes': [3, 4], 'Minimum Stress 1d5': [2] } } })
    expect(state.combatants.find((entry) => entry.key === HERO)!.unconscious).toBe(true)
    expect(pairOf(state, HERO)).toMatchObject({ holderKey: ROY, choke: { due: 1, landed: 1 } })
    expect(logs.map((log) => log.event)).toEqual(['Wayne is choked out by Roy: Serious Knocked unconscious, +1 Trauma.'])
    expect(withChokesDue(state, entropy).state.woundOutbox).toHaveLength(state.woundOutbox.length)
  })

  it('lands GC3 as the round ends, before the next begins', () => {
    let current = royOnTop(fight(), { level: 6, row: 'G4', holderHands: ['left', 'right'], choke: { started: 0, due: 1, roll: 1 } })
    current = declaredRound(current, { aim: maneuver(ROY, 'breakFree') }, guard(HERO))
    current = act(current, { type: 'roll', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree'), dice: [99] }).records
    const ended = act(current, { type: 'continue', dice: [3, 4, 2] })
    expect(stateOf(ended.records).round).toBe(2)
    expect(stateOf(ended.records).woundOutbox.some((wound) => wound.traumaDelta === 1)).toBe(true)
    expect(ended.plan.logs.map((log) => log.event)).toContain('Wayne is choked out by Roy: Serious Knocked unconscious, +1 Trauma.')
  })

  it('lets Top at Total lockdown switch to the choke at the start of his Action, once, and not with an Attack declared', () => {
    const lockdown = royOnTop(fight(), { level: 7, row: 'G5', holderHands: ['left'], pinned: ['left', 'right'] })
    const turn = declaredRound(lockdown, { aim: maneuver(ROY, 'breakFree') }, { aim: maneuver(HERO, 'tighten') })
    const choked = act(turn, { type: 'chokeMode', actor: ROY, choke: true, dice: [2] }).records
    expect(pairOf(stateOf(choked), HERO)).toMatchObject({ row: 'G5c', holderHands: ['left', 'right'], choke: { started: 1, due: 3, roll: 2 } })
    expect(() => act(choked, { type: 'chokeMode', actor: ROY, choke: false })).toThrow('Roy has already chosen this turn.')
    const punch = { aim: { targetKey: HERO, weaponItemId: 'fisticuffs', attackId: 'punch', defense: null } }
    const swinging = declaredRound(lockdown, { aim: maneuver(ROY, 'breakFree') }, punch)
    expect(() => act(swinging, { type: 'chokeMode', actor: ROY, choke: true, dice: [2] })).toThrow("The choke takes both of Roy's hands: no Attack this turn.")
  })
})
