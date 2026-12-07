/**
 * A standing Clinch played through the engine with scripted dice (R2, R4.1, R4.2, R4.5-R4.7, R5.2, R5.3,
 * A05-A07, A10, A13, A22): the grab and its hands, the holder's grip, each role's menu, Tighten, Break Free
 * and Release on their own turns, and a hold ending as the fight changes under it.
 */
import { describe, expect, it } from 'vitest'
import { gripOptions } from './holds'
import { pairOf, pairWeaponRefusal } from './pairs'
import { LUBEC_STOCK } from '../../../ruleSets/lubec/gear/stock'
import { lubecWeaponAttacks } from '../../../ruleSets/lubec/gear/weaponAttacks'
import type { LubecItem } from '../../../ruleSets/lubec/gear/gearRecord'
import { act, bat, DALE, declaredRound, gm, heldIds, HERO, knife, maneuver, player, ROY, settledFight, sheetOf, sock, stateOf, withHold } from './grappleFixtures'
import { concealCombatState, revealCombatState } from './privacy'
import { checkSplit } from './splitRepair'
import type { CombatRecords } from './types'

const hero = (items = [sock, knife]) => sheetOf('hero', 'Wayne', 'character', items)
const roy = (items: Record<string, unknown>[] = []) => sheetOf('roy', 'Roy', 'npc', items)
const dale = () => sheetOf('dale', 'Dale', 'npc')
const fight = (royItems: Record<string, unknown>[] = []) => settledFight([hero(), roy(royItems), dale()])

const guard = { full: true, against: ROY }
const clinch = maneuver(HERO, 'clinch')

/** Roy Clinches Wayne, who guards against him with Full Defense, through to the result. Roy goes before Wayne. */
function royClinches(royItems: Record<string, unknown>[], dice: { roll: number[]; defend?: number; strength?: number; resist?: number }) {
  let records = declaredRound(fight(royItems), guard, { aim: clinch })
  records = act(records, { type: 'roll', actor: ROY, aim: clinch, dice: dice.roll }).records
  records = act(records, { type: 'defend', actor: HERO, by: player, split: { amount: 0 }, dice: [dice.defend ?? 99] }).records
  records = act(records, { type: 'strength', actor: ROY, dice: [dice.strength ?? 21] }).records
  return act(records, { type: 'resist', actor: HERO, by: player, dice: [dice.resist ?? 99] })
}

const pairIn = (records: CombatRecords) => pairOf(stateOf(records), ROY) ?? pairOf(stateOf(records), HERO)

describe('establishing a Clinch', () => {
  it('waits on the holder\'s grip at Impact 1 or more, offering the rolled row and every weaker one', () => {
    // Roy's Handle 50 + Athletics 10: 32 hits for Quality 3; Wayne's guard fails; Roy's 21 adds 2: Impact 5.
    const { plan } = royClinches([], { roll: [32] })
    expect(plan.fight.state.attack).toMatchObject({ step: 'grip', maneuver: { impact: 5, grip: { level: 5, holderKey: ROY, mode: 'new' } } })
    expect(plan.fight.state.pendingActions).toEqual([{ combatantKey: ROY, action: 'grip' }])
    expect(pairOf(plan.fight.state, ROY)).toBeNull()
    expect(gripOptions({ kind: 'clinch', mode: 'new', rolled: 5, current: null, free: ['left', 'right'], droppable: [] }).map((option) => [option.row, option.level, option.drop])).toEqual([
      ['C1', 2, []], ['C2a', 4, []], ['C2b', 4, []], ['C3', 5, []],
    ])
  })

  it('records the row taken: Bear hug pins both of Held\'s arms, and what they hold stays in hand', () => {
    const { records } = royClinches([], { roll: [32] })
    const { plan, records: held } = act(records, { type: 'grip', actor: ROY, row: 'C3' })
    expect(pairIn(held)).toMatchObject({ kind: 'clinch', holderKey: ROY, heldKey: HERO, level: 5, row: 'C3', holderHands: ['left', 'right'], pinned: ['left', 'right'] })
    expect(plan.fight.state.attack ?? plan.fight.state.lastAttack).toMatchObject({ closed: true, outcome: 'succeeded', maneuver: { hold: { level: 5, row: 'C3' }, result: 'Roy has Wayne in a Clinch: Clinch 5 · Bear hug.' } })
    expect(heldIds(held, 'hero')).toEqual(['sock', 'knife'])
  })

  it('records a weaker row at the top of its band: Collar grab from a rolled 5 is Hold Level 2 (A22)', () => {
    const { records } = royClinches([], { roll: [32] })
    expect(pairIn(act(records, { type: 'grip', actor: ROY, row: 'C1' }).records)).toMatchObject({ level: 2, row: 'C1', holderHands: ['left'], pinned: [] })
    expect(pairIn(act(records, { type: 'grip', actor: ROY, row: 'C2a', pin: 'right' }).records)).toMatchObject({ level: 4, row: 'C2a', pinned: ['right'] })
    expect(() => act(records, { type: 'grip', actor: ROY, row: 'C2a' })).toThrow('Choose which arm to tie up.')
    expect(() => act(records, { type: 'grip', actor: ROY, row: 'C4' })).toThrow('Choose one of the holds offered.')
    expect(() => act(records, { type: 'grip', actor: HERO, by: player, row: 'C1' })).toThrow('That attack step belongs to someone else.')
  })

  it('grabs with one free hand at Disadvantage, and a two-handed row needs a free drop of what the other hand holds', () => {
    // Roy holds a bat in his left hand: Handle at Disadvantage keeps the worse of 35 and 32, both Quality 3.
    const { records, plan } = royClinches([bat], { roll: [35, 32] })
    expect(plan.fight.state.attack!.roll).toMatchObject({ roll: 32, quality: 3, dice: [35, 32], mode: 'disadvantage', because: expect.stringContaining('Grabbing with one free hand') })
    expect(gripOptions({ kind: 'clinch', mode: 'new', rolled: 6, current: null, free: ['right'], droppable: [{ hand: 'left', itemId: 'bat' }] }).find((option) => option.row === 'C3')).toMatchObject({ level: 6, drop: ['bat'] })
    expect(() => act(records, { type: 'grip', actor: ROY, row: 'C3' })).toThrow('The hands changed. Choose the grip again.')
    const dropped = act(records, { type: 'grip', actor: ROY, row: 'C3', drop: ['bat'] })
    expect(pairIn(dropped.records)).toMatchObject({ row: 'C3', level: 5, holderHands: ['right', 'left'] })
    expect(dropped.plan.fight.state.floor.map((record) => record.item.id)).toEqual(['bat'])
    expect(heldIds(dropped.records, 'roy')).toEqual([])
    // Keeping the bat, the one-handed rows stay open.
    expect(pairIn(act(records, { type: 'grip', actor: ROY, row: 'C2b' }).records)).toMatchObject({ row: 'C2b', level: 4, holderHands: ['right'] })
  })

  it('cannot be tried with no free hand, nor at someone already in a hold', () => {
    const full = fight([{ ...bat }, { ...knife, id: 'roy-knife' }])
    let records = act(full, { type: 'declare', actor: HERO, by: player, ...guard }).records
    records = act(records, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    expect(() => act(records, { type: 'declare', actor: ROY, aim: clinch })).toThrow('Roy has no free hand to grab with. Drop something first: dropping is free.')
    const paired = withHold(act(fight(), { type: 'declare', actor: HERO, by: player, ...guard }).records, { holderKey: DALE, heldKey: HERO, level: 2, row: 'C1' })
    const approved = act(paired, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    expect(() => act(approved, { type: 'declare', actor: ROY, aim: clinch })).toThrow('Wayne is already in a hold.')
  })

  it('lets a target who cannot resist add nothing, and says why', () => {
    let records = declaredRound(fight(), guard, { aim: clinch })
    records = act(records, { type: 'roll', actor: ROY, aim: clinch, dice: [32] }).records
    records = act(records, { type: 'defend', actor: HERO, by: player, split: { amount: 0 }, dice: [99] }).records
    records = act(records, { type: 'strength', actor: ROY, dice: [21] }).records
    const state = stateOf(records)
    const out: CombatRecords = { ...records, fight: { ...records.fight!, state: { ...state, combatants: state.combatants.map((entry) => (entry.key === HERO ? { ...entry, unconscious: true } : entry)) } } }
    const { plan } = act(out, { type: 'resist', actor: HERO })
    expect(plan.fight.state.attack).toMatchObject({ step: 'grip', maneuver: { target: null, targetIdle: true, impact: 5 } })
    expect(plan.logs[0]).toEqual({ event: 'Wayne is Unconscious and cannot resist.', actor: HERO })
  })

  it('slips at Impact 0 with no hold for either side', () => {
    // Quality 3 + 2 - 5 (Wayne's 50 resists 5) = 0.
    const { plan } = royClinches([], { roll: [32], resist: 50 })
    expect(plan.fight.state.lastAttack ?? plan.fight.state.attack).toMatchObject({ outcome: 'failed', maneuver: { impact: 0, result: "Wayne slips Roy's grab." } })
    expect(plan.fight.state.pairs ?? []).toEqual([])
  })
})

/** Round 1 settled with Roy holding Wayne in the given row, ready for Declare. */
const holding = (row: string, level: number, extra: object = {}) =>
  withHold(fight(), { holderKey: ROY, heldKey: HERO, level, row, holderHands: row === 'C3' || row === 'C4' ? ['left', 'right'] : ['left'], pinned: row === 'C3' || row === 'C4' ? ['left', 'right'] : [], ...extra })

describe('the role menus', () => {
  const declare = (records: CombatRecords, actor: string, body: object) => act(records, { type: 'declare', actor, by: actor === HERO ? player : gm, ...body })

  it('gives Held Break Free and a short weapon in a free arm, at Disadvantage, and nothing pinned, long, thrown or kicked', () => {
    // Arm tied up, Wayne's left arm (and the sock in it) pinned: the knife in his right is still his.
    const records = holding('C2a', 3, { pinned: ['left'] })
    expect(() => declare(records, HERO, { aim: { targetKey: ROY, weaponItemId: 'sock', attackId: 'swing', defense: null } })).toThrow('That weapon cannot make that attack now. Choose again.')
    expect(() => declare(records, HERO, { aim: { targetKey: ROY, weaponItemId: 'fisticuffs', attackId: 'kick', defense: null } })).toThrow()
    expect(() => declare(records, HERO, guard)).toThrow('Wayne is held: Break Free or Attack.')
    expect(() => declare(records, HERO, { aim: { ...maneuver(ROY, 'disarm'), targetItemId: 'nothing' } })).toThrow()
    expect(() => declare(records, HERO, { aim: maneuver(ROY, 'clinch') })).toThrow('Wayne is in a hold: Break Free or Attack.')
    expect(() => declare(records, HERO, { aim: maneuver(ROY, 'tighten') })).toThrow('Only Roy, holding, can Tighten.')
    expect(() => declare(records, HERO, { aim: maneuver(DALE, 'breakFree') })).toThrow('That is for Roy, in the hold with Wayne.')
    expect(declare(records, HERO, { aim: maneuver(ROY, 'breakFree') }).plan.fight.state.combatants.find((entry) => entry.key === HERO)!.proposedDeclaration).toMatchObject({ aim: { attackId: 'breakFree' } })
    expect(declare(records, HERO, { aim: { targetKey: DALE, weaponItemId: 'knife', attackId: 'slash', defense: null } }).plan.fight.state.combatants.find((entry) => entry.key === HERO)!.proposedDeclaration).toMatchObject({ aim: { targetKey: DALE } })
  })

  it('leaves Held only Break Free with both arms pinned, and the Bear hug holder no Attack', () => {
    const records = holding('C3', 5)
    expect(() => declare(records, HERO, { aim: { targetKey: ROY, weaponItemId: 'knife', attackId: 'slash', defense: null } })).toThrow()
    const wayne = act(act(records, { type: 'declare', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree') }).records, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    expect(() => declare(wayne, ROY, { aim: { targetKey: HERO, weaponItemId: 'fisticuffs', attackId: 'punch', defense: null } })).toThrow()
    expect(() => declare(wayne, ROY, { aim: { ...maneuver(HERO, 'disarm'), targetItemId: 'sock' } })).toThrow('Roy is in a hold: Tighten, Release or Attack.')
    expect(declare(wayne, ROY, { aim: maneuver(HERO, 'release') }).plan.fight.state.combatants.find((entry) => entry.key === ROY)!.declaration).toMatchObject({ aim: { attackId: 'release' } })
    expect(declare(wayne, ROY, { full: true, against: HERO }).plan.fight.state.combatants.find((entry) => entry.key === ROY)!.declaration).toMatchObject({ full: true })
    // The window sends its draft's use along with Full Defense; a Punch no hand can make leaves the pool at Handle.
    const guarded = (extra: object) => declare(wayne, ROY, { full: true, against: HERO, ...extra }).plan.fight.state.combatants.find((entry) => entry.key === ROY)!.declaration
    expect(guarded({ aim: { weaponItemId: 'fisticuffs', attackId: 'punch' } })).toEqual(guarded({}))
  })

  it('keeps Held from Running, moving evasively, Standing or Leaving, and lets the holder Punch with a free hand at Disadvantage', () => {
    const records = holding('C1', 2)
    const wayne = act(act(records, { type: 'declare', actor: HERO, by: player, ...{ aim: maneuver(ROY, 'breakFree') } }).records, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    const punch = { targetKey: HERO, weaponItemId: 'fisticuffs', attackId: 'punch', defense: null }
    let roy = act(wayne, { type: 'declare', actor: ROY, aim: punch }).records
    roy = act(roy, { type: 'declare', actor: DALE, full: true, against: HERO }).records
    const rolled = act(roy, { type: 'roll', actor: ROY, aim: punch, dice: [90, 95] })
    expect(rolled.plan.fight.state.attack!.roll).toMatchObject({ mode: 'disadvantage', because: expect.stringContaining('Attacking while holding') })
  })
})

describe('Break Free, Tighten and Release', () => {
  /** Wayne declares `wayne`, Roy `roy`; Dale guards. Roy acts before Wayne. */
  const round = (records: CombatRecords, wayne: object, roy: object) => declaredRound(records, wayne, roy)

  it('takes Break Free Impact off the Hold Level with no resisting roll, stepping a Bear hug down to a new C2 the holder picks', () => {
    let records = round(holding('C3', 5), { aim: maneuver(ROY, 'breakFree') }, { full: true, against: HERO })
    // Wayne's Handle 60 (Athletics): 25 hits for Quality 2. Roy's Full Defense, 50 + 10 = 60: 75 fails.
    records = act(records, { type: 'roll', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree'), dice: [25] }).records
    records = act(records, { type: 'defend', actor: ROY, split: { amount: 0 }, dice: [75] }).records
    // Wayne's 0 Strength 50: 0 + 2 leaves 5 - 2 = 3: a new C2, which is Roy's pick.
    const { plan, records: stepped } = act(records, { type: 'strength', actor: HERO, by: player, dice: [5] })
    expect(plan.fight.state.attack).toMatchObject({ step: 'grip', maneuver: { impact: 2, grip: { level: 3, holderKey: ROY, mode: 'step' } } })
    expect(plan.fight.state.pendingActions).toEqual([{ combatantKey: ROY, action: 'grip' }])
    expect(plan.logs.map((log) => log.event)).toContain('Impact 2 = Quality 2 + 0 Strength.')
    const gripped = act(stepped, { type: 'grip', actor: ROY, row: 'C2a', pin: 'right' })
    expect(pairIn(gripped.records)).toMatchObject({ level: 3, row: 'C2a', holderHands: ['left'], pinned: ['right'] })
  })

  it('ends a Clinch at 0 or below, and rolls Break Free Strength at Disadvantage from a Crushing lock', () => {
    let records = round(holding('C4', 7), { aim: maneuver(ROY, 'breakFree') }, { full: true, against: HERO })
    records = act(records, { type: 'roll', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree'), dice: [55] }).records
    records = act(records, { type: 'defend', actor: ROY, split: { amount: 0 }, dice: [75] }).records
    // Disadvantage keeps the worse of 41 and 45 (41 adds 4): Quality 5 + 4 = 9 takes 7 to 0.
    const { plan } = act(records, { type: 'strength', actor: HERO, by: player, dice: [45, 41] })
    const attack = plan.fight.state.attack ?? plan.fight.state.lastAttack
    expect(attack).toMatchObject({ outcome: 'succeeded', maneuver: { attacker: { roll: 41, mode: 'disadvantage', because: expect.stringContaining('Crushing lock') }, hold: { before: 7, level: 0 }, result: 'Wayne broke free of Roy.' } })
    expect(plan.fight.state.pairs).toEqual([])
  })

  it('adds a Tighten\'s positive Impact and keeps the row within its band, and never weakens on nothing', () => {
    let records = round(holding('C3', 5), { aim: maneuver(ROY, 'breakFree') }, { aim: maneuver(HERO, 'tighten') })
    records = act(records, { type: 'roll', actor: ROY, aim: maneuver(HERO, 'tighten'), dice: [15] }).records
    // Wayne declared no Defense against Roy: straight to Strength. Quality 1 + 2 - 0 = 3: Hold Level 8, a new row.
    records = act(records, { type: 'strength', actor: ROY, dice: [21] }).records
    const tightened = act(records, { type: 'resist', actor: HERO, by: player, dice: [99] })
    expect(tightened.plan.fight.state.attack).toMatchObject({ step: 'grip', maneuver: { grip: { level: 8, mode: 'tighten' } } })
    expect(gripOptions({ kind: 'clinch', mode: 'tighten', rolled: 8, current: pairIn(records), free: ['left', 'right'], droppable: [] }).map((option) => [option.row, option.level])).toEqual([['C3', 6], ['C4', 8]])
    expect(pairIn(act(tightened.records, { type: 'grip', actor: ROY, row: 'C4' }).records)).toMatchObject({ level: 8, row: 'C4' })
    const zero = act(records, { type: 'resist', actor: HERO, by: player, dice: [30] })
    expect(zero.plan.fight.state.lastAttack ?? zero.plan.fight.state.attack).toMatchObject({ outcome: 'failed', maneuver: { hold: { before: 5, level: 5 } } })
    expect(pairOf(zero.plan.fight.state, ROY)).toMatchObject({ level: 5, row: 'C3' })
  })

  it('loosens to a weaker row with the holder\'s hands kept, and says the new level once', () => {
    let records = round(holding('C2b', 4), { aim: maneuver(ROY, 'breakFree') }, { full: true, against: HERO })
    records = act(records, { type: 'roll', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree'), dice: [25] }).records
    records = act(records, { type: 'defend', actor: ROY, split: { amount: 0 }, dice: [75] }).records
    // Quality 2 + 1 for a Strength roll of 12 against 50: 4 - 3 leaves 1, a Collar grab, with no grip to choose.
    const { plan } = act(records, { type: 'strength', actor: HERO, by: player, dice: [12] })
    expect(plan.fight.state.lastAttack ?? plan.fight.state.attack).toMatchObject({ outcome: 'succeeded', maneuver: { result: 'Hold Level 4 → 1, Collar grab. Wayne is still held.' } })
    expect(pairIn({ ...records, fight: plan.fight })).toMatchObject({ level: 1, row: 'C1', holderHands: ['left'], pinned: [] })
  })

  it('says a hold maneuver\'s declaration the way the table does: "Break Free of Roy", "Release Wayne"', () => {
    const declared = act(holding('C1', 2), { type: 'declare', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree') })
    const approved = act(declared.records, { type: 'answerDeclaration', combatantKey: HERO, approve: true })
    expect(approved.plan.logs.map((log) => log.event)).toContain('Wayne declared: Break Free of Roy, ATK 60, no Defense.')
    const roys = act(approved.records, { type: 'declare', actor: ROY, aim: maneuver(HERO, 'release') })
    expect(roys.plan.logs.map((log) => log.event)).toContain('Roy declared: Release Wayne, no Defense.')
  })

  it('releases on the holder\'s own turn, spending the Action with no roll', () => {
    const records = round(holding('C1', 2), { aim: maneuver(ROY, 'breakFree') }, { aim: maneuver(HERO, 'release') })
    const { plan } = act(records, { type: 'roll', actor: ROY, aim: maneuver(HERO, 'release') })
    expect(plan.fight.state.pairs).toEqual([])
    expect(plan.logs.map((log) => log.event)).toContain('Roy let go of Wayne.')
    // Wayne's declared Break Free has nothing left to break: he chooses again.
    const next = act({ ...records, fight: plan.fight }, { type: 'continue' }).records
    expect(stateOf(next).attack).toMatchObject({ attackerKey: HERO, step: 'aim' })
    expect(() => act(next, { type: 'roll', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree'), dice: [10] })).toThrow('Wayne is not held. Choose again.')
  })
})

describe('being clinched before acting (R1.2, A09)', () => {
  const slash = { targetKey: ROY, weaponItemId: 'knife', attackId: 'slash', defense: null }

  /** Wayne declared a knife slash at Roy; Roy, faster, Clinches him first and takes the grip `row`. */
  function clinchedFirst(row: string, pin?: string) {
    let records = declaredRound(fight(), { aim: slash }, { aim: clinch })
    records = act(records, { type: 'roll', actor: ROY, aim: clinch, dice: [32] }).records
    records = act(records, { type: 'strength', actor: ROY, dice: [21] }).records
    records = act(records, { type: 'resist', actor: HERO, by: player, dice: [99] }).records
    records = act(records, { type: 'grip', actor: ROY, row, ...(pin ? { pin } : {}) }).records
    return act(records, { type: 'continue' }).records
  }

  it('keeps a declared attack that is still legal, rolled at Disadvantage', () => {
    const records = clinchedFirst('C1')
    expect(stateOf(records).attack).toMatchObject({ attackerKey: HERO, step: 'aim' })
    const rolled = act(records, { type: 'roll', actor: HERO, by: player, aim: slash, dice: [90, 95] })
    expect(rolled.plan.fight.state.attack).toMatchObject({ attackerKey: HERO, roll: { mode: 'disadvantage', because: expect.stringContaining('Attacking while held') } })
  })

  it('sends Held to Choose Again when the hold takes the attack away, with Break Free on offer', () => {
    const records = clinchedFirst('C3')
    expect(() => act(records, { type: 'roll', actor: HERO, by: player, aim: slash, dice: [10] })).toThrow('Both of Wayne\'s arms are pinned: Break Free is the only choice. Choose again.')
    const again = act(records, { type: 'aim', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree') })
    expect(again.plan.fight.state.attack).toMatchObject({ aim: { attackId: 'breakFree' }, frozen: { weaponName: 'Break Free' } })
  })

  it('takes a weapon in the arm Arm tied up pins; the other arm\'s sock, never called short, is no hold weapon either', () => {
    const records = clinchedFirst('C2a', 'right')
    expect(() => act(records, { type: 'roll', actor: HERO, by: player, aim: slash, dice: [10] })).toThrow('The Knife is in a hand the hold takes: Pinned by Roy. Choose again.')
    expect(() => act(records, { type: 'aim', actor: HERO, by: player, aim: { targetKey: ROY, weaponItemId: 'sock', attackId: 'swing', defense: null } })).toThrow('The Sock can be used in a hold only once the GM records it as short.')
    // No hand is free for a Punch: the sock fills the left and the hold the right.
    expect(() => act(records, { type: 'aim', actor: HERO, by: player, aim: { targetKey: ROY, weaponItemId: 'fisticuffs', attackId: 'punch', defense: null } })).toThrow('That weapon cannot make that attack now. Choose again.')
    expect(act(records, { type: 'aim', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree') }).plan.fight.state.attack).toMatchObject({ aim: { attackId: 'breakFree' } })
  })
})

describe('a hold ending as the fight changes', () => {
  const after = (records: CombatRecords, combatant: string, change: object) => ({
    ...records, fight: { ...records.fight!, state: { ...stateOf(records), combatants: stateOf(records).combatants.map((entry) => (entry.key === combatant ? { ...entry, ...change } : entry)) } },
  })
  const settle = (records: CombatRecords) => act(records, { type: 'takeOut', combatantKey: DALE }).plan

  it('ends when the holder goes Out, unconscious or down, or loses a holding hand, and for Held only on Out or down', () => {
    expect(settle(after(holding('C1', 2), ROY, { unconscious: true })).fight.state.pairs).toEqual([])
    expect(settle(after(holding('C1', 2), HERO, { unconscious: true })).fight.state.pairs).toHaveLength(1)
    expect(settle(after(holding('C1', 2), HERO, { condition: 'comatose' })).fight.state.pairs).toHaveLength(1)
    expect(settle(after(holding('C1', 2), HERO, { prone: true })).fight.state.pairs).toEqual([])
    expect(settle(after(holding('C1', 2), ROY, { handsOut: ['left'] })).fight.state.pairs).toEqual([])
    expect(settle(after(holding('C1', 2), ROY, { handsOut: ['right'] })).fight.state.pairs).toHaveLength(1)
    const out = act(holding('C1', 2), { type: 'takeOut', combatantKey: HERO }).plan
    expect(out.fight.state.pairs).toEqual([])
    expect(out.logs.map((log) => log.event)).toContain("Roy's hold on Wayne ends: Wayne is Out.")
  })

  it('never comes back on Return', () => {
    const out = act(holding('C1', 2), { type: 'takeOut', combatantKey: ROY }).records
    expect(stateOf(out).pairs).toEqual([])
    const back = act(out, { type: 'return', combatantKey: ROY })
    expect(back.plan.fight.state.pairs ?? []).toEqual([])
  })

  it('refuses Held\'s forbidden Movement in the command, with no map involved', () => {
    const moving = { ...holding('C1', 2) }
    const round2 = { ...moving, fight: { ...moving.fight!, state: { ...stateOf(moving), phase: 'movement', combatants: stateOf(moving).combatants.map((entry) => ({ ...entry, movement: null })) } } }
    for (const choice of ['run', 'evade', 'leave']) expect(() => act(round2, { type: 'move', actor: HERO, by: player, choice, pickup: null })).toThrow('Wayne is held by Roy: no Run, Evasive Movement, Stand or Leave until free.')
    expect(act(round2, { type: 'move', actor: HERO, by: player, choice: 'stay', pickup: null }).plan.fight.state.combatants.find((entry) => entry.key === HERO)!.movement).toMatchObject({ choice: 'stay' })
  })
})

describe('weapons in a hold (R2.2, A05)', () => {
  const stockItem = (sid: string) => LUBEC_STOCK.find((entry) => entry.sid === sid) as unknown as LubecItem
  const uses = (item: LubecItem | null) => lubecWeaponAttacks(item).map((choice) => [choice.id, pairWeaponRefusal(choice, item)])
  // A legacy copy of the stock revolver, saved before reach was recorded.
  const legacyRevolver = { ...stockItem('revolver'), reach: undefined } as LubecItem
  const customGun = { kind: 'weapon', name: 'Derringer', mode: 'firearm', wounds: ['gun'] } as unknown as LubecItem

  it('allows Punch, the Pocketknife and the .38, and nothing else, by recorded reach or the stock classification', () => {
    expect(uses(null)).toEqual([['punch', null], ['kick', 'A Kick has no place in a hold: Punch, or a short weapon.']])
    expect(uses(stockItem('knife'))).toEqual([['slash', null], ['stab', null]])
    expect(uses(stockItem('revolver'))).toEqual([['shoot', null]])
    expect(uses(legacyRevolver)).toEqual([['shoot', null]])
    expect(uses(stockItem('bat'))).toEqual([['swing', 'The Baseball bat is too long to use in a hold.']])
    expect(uses(stockItem('shotgun'))).toEqual([['shoot', "The Dad's shotgun is too long to use in a hold."]])
    expect(uses({ ...stockItem('shotgun'), reach: undefined } as LubecItem)).toEqual([['shoot', "The Dad's shotgun is too long to use in a hold."]])
    expect(uses(customGun)).toEqual([['shoot', 'The Derringer can be used in a hold only once the GM records it as short.']])
    expect(uses({ ...customGun, reach: 'short' })).toEqual([['shoot', null]])
    expect(uses({ ...stockItem('knife'), canThrow: true }).find(([id]) => id === 'throw')).toEqual(['throw', 'Nothing is thrown from a hold.'])
  })
})

describe('a holder\'s private pool falling (R6.2)', () => {
  /** Roy's sheet with a hand-made Handle effect, as a slashed wrist would leave it. */
  const weakened = (records: CombatRecords, amount: number): CombatRecords => ({
    ...records,
    sheets: records.sheets.map((sheet) => (sheet.sheetId === 'roy'
      ? { ...sheet, sheet: { ...sheet.sheet, effects: [{ id: 'cut', name: 'Wrist slashed', cause: 'by hand', steps: [{ modifiers: [{ target: 'Handle', amount }], labels: [] }] }] } }
      : sheet)),
  })
  const slash = { aim: { targetKey: ROY, weaponItemId: 'knife', attackId: 'slash', defense: null } }

  it('tells the table only that Roy\'s pool fell, and the GM how far and what is left to attack with', () => {
    // Tighten: Handle 50 + Athletics 10 = 60, all on the attack; a -30 leaves 30. Roy acts first.
    const tighten = maneuver(HERO, 'tighten')
    const records = weakened(declaredRound(holding('C2b', 4), slash, { aim: tighten }), -30)
    const { plan } = act(records, { type: 'roll', actor: ROY, aim: tighten, dice: [99, 99] })
    expect(plan.logs[0]).toEqual({ event: "Roy's Handle pool fell: the split is now no Defense.", actor: ROY, detail: { event: "Roy's Handle pool fell from 60 to 30: the split is now no Defense, ATK 30." } })
  })

  it('keeps the old and new pool out of the shared state while the GM chooses Roy\'s new Defense', () => {
    const tighten = maneuver(HERO, 'tighten', { against: HERO, amount: 20 })
    const records = weakened(declaredRound(holding('C2b', 4), slash, { aim: tighten }), -30)
    const { plan } = act(records, { type: 'roll', actor: ROY, aim: tighten })
    expect(plan.logs[0]).toEqual({ event: "Roy's Handle pool fell. They choose a new Defense before the next roll.", actor: ROY, detail: { event: "Roy's Handle pool fell from 60 to 30. They choose a new Defense before the next roll." } })
    let minted = 0
    const { shared, secrets } = concealCombatState(plan.fight.state, null, () => `secret-${minted++}`)
    expect(shared.attack!.splitRepair).toEqual({ combatantKey: ROY, against: HERO, attackSpent: false, secret: expect.any(String) })
    expect(revealCombatState(shared, secrets).attack!.splitRepair).toMatchObject({ pool: 30, was: 60 })
  })

  it('names a player\'s own pool to the table as before', () => {
    // Wayne slashes from the hold with his knife: Handle 50, no skill; -30 leaves 20.
    const records = declaredRound(holding('C2b', 4), slash, { aim: maneuver(HERO, 'tighten') })
    const hurt = { ...records, sheets: records.sheets.map((sheet) => (sheet.sheetId === 'hero' ? { ...sheet, sheet: { ...sheet.sheet, effects: [{ id: 'cut', name: 'Cramp', cause: 'by hand', steps: [{ modifiers: [{ target: 'Handle', amount: -30 }], labels: [] }] }] } } : sheet)) }
    expect(checkSplit(hurt.fight!, HERO, hurt, 'fight')).toMatchObject({ kind: 'repaired', log: { event: "Wayne's Handle pool fell from 50 to 20: the split is now no Defense, ATK 20.", actor: HERO } })
    expect(checkSplit(hurt.fight!, HERO, hurt, 'fight')).not.toHaveProperty('log.detail')
  })
})

describe('Release, which rolls nothing (R4.6)', () => {
  it('declares with no attack number in either log', () => {
    const wayne = act(act(holding('C2b', 4), { type: 'declare', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree') }).records, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    const { plan } = act(wayne, { type: 'declare', actor: ROY, aim: maneuver(HERO, 'release') })
    expect(plan.logs).toEqual([{ event: 'Roy declared: Release Wayne, no Defense.', actor: ROY }])
  })
})
