/**
 * Tackle through the engine with scripted dice (R2.3, R4.3, A01, A02, A19, A22): fresh hands from outside a hold and
 * the Clinch grip reused from inside one, one armor-adjusted number for both the Slam row and the starting Ground
 * Hold Level, a weaker grip that changes only the level, a plain Tighten that adds to it with no second Slam, and the
 * wipeout on a missed double or Impact -2 or less.
 */
import { describe, expect, it } from 'vitest'
import { act, DALE, declaredRound, HERO, knife, maneuver, player, ROY, settledFight, sheetOf, sock, stateOf, withHold } from './grappleFixtures'
import { pairOf } from './pairs'
import type { CombatAttack, CombatRecords } from './types'

const armorPiece = (id: string, locs: string[], blunt: number) =>
  ({ id, name: id, kind: 'armor', carrier: 'worn', size: 1, qty: 1, weight: 'normal', note: '', armor: { cut: 0, pierce: 0, blunt, gun: 0 }, locs })
const helmet = armorPiece('helmet', ['head'], 2)
const vest = armorPiece('vest', ['torso'], 4)

const fight = (heroItems: Record<string, unknown>[] = [], royItems: Record<string, unknown>[] = []) =>
  settledFight([sheetOf('hero', 'Wayne', 'character', heroItems), sheetOf('roy', 'Roy', 'npc', royItems), sheetOf('dale', 'Dale', 'npc')])

const tackle = maneuver(HERO, 'tackle')
const guard = { full: true, against: ROY }

const attackOf = (records: CombatRecords): CombatAttack => stateOf(records).attack ?? stateOf(records).lastAttack!
const fighter = (records: CombatRecords, key: string) => stateOf(records).combatants.find((entry) => entry.key === key)!
const events = (plan: { logs: { event: string }[] }) => plan.logs.map((log) => log.event)

/** Roy's Handle 60 (50 + Athletics): 32 is Quality 3, 52 Quality 5. His Strength 50: 11 adds 1, 21 adds 2, 31 adds 3. */
function royTackles(records: CombatRecords, roll: number[], strength: number, resist = [99, 99]) {
  let current = declaredRound(records, guard, { aim: tackle })
  current = act(current, { type: 'roll', actor: ROY, aim: tackle, dice: roll }).records
  current = act(current, { type: 'defend', actor: HERO, by: player, split: { amount: 0 }, dice: [99] }).records
  current = act(current, { type: 'strength', actor: ROY, dice: [strength] }).records
  return act(current, { type: 'resist', actor: HERO, by: player, dice: resist })
}

describe('a landed Tackle (R4.3, A19)', () => {
  it('reads S6 and starts Ground at 6 from raw 8 against head Blunt 2, whatever the torso wears, and lands the Slam as the grip is taken', () => {
    // Quality 5 + 3 Strength - 0 = raw 8: the head's 2 leaves 6. The vest's 4 never counts.
    const { records } = royTackles(fight([helmet, vest]), [52], 31)
    const waiting = attackOf(records)
    expect(waiting).toMatchObject({ step: 'grip', maneuver: { impact: 8, slam: { impact: 8, zone: 'head', armor: 2, adjusted: 6, row: 'S6', side: null }, grip: { level: 6, holderKey: ROY, mode: 'new', kind: 'ground' } } })
    // Nothing has landed yet: no wound, no Ground pair, nobody down.
    expect(stateOf(records).woundOutbox).toEqual([])
    expect(stateOf(records).pairs ?? []).toEqual([])
    expect(fighter(records, ROY).grounded).toBeUndefined()

    const gripped = act(records, { type: 'grip', actor: ROY, row: 'G4', drop: [], dice: [2] })
    const attack = attackOf(gripped.records)
    expect(pairOf(stateOf(gripped.records), HERO)).toMatchObject({ kind: 'ground', holderKey: ROY, heldKey: HERO, level: 6, row: 'G4', holderHands: ['left', 'right'], choke: { started: 1, due: 3, roll: 2 } })
    expect(attack).toMatchObject({
      closed: true, outcome: 'wounded', landing: { table: 'slam', part: 'head' }, row: { name: 'Bruised ribs', severity: 'Serious', trauma: 1 },
      maneuver: { hold: { level: 6, row: 'G4', kind: 'ground' }, result: 'Roy tackled Wayne: Ground 6 · Chokehold.' },
    })
    expect(stateOf(gripped.records).woundOutbox).toHaveLength(1)
    expect(stateOf(gripped.records).woundOutbox[0]).toMatchObject({ target: { kind: 'character', sheetId: 'hero' }, traumaDelta: 1 })
    expect(fighter(gripped.records, ROY).grounded).toBe(true)
    expect(fighter(gripped.records, HERO).grounded).toBe(true)
    expect(events(gripped.plan)).toEqual([
      'Roy tackled Wayne: Ground 6 · Chokehold.',
      'Taken down: Impact 8 − 2 head Blunt armor = 6: S6 Bruised ribs.',
      "Roy's choke on Wayne is on: it is due at the end of round 3 (d4 2).",
    ])
  })

  it('records only the weaker grip\'s level, leaving the Slam row as it was read (A22)', () => {
    const { records } = royTackles(fight([helmet]), [52], 31)
    const mounted = act(records, { type: 'grip', actor: ROY, row: 'G2', pin: 'left', drop: [] }).records
    expect(pairOf(stateOf(mounted), HERO)).toMatchObject({ level: 4, row: 'G2', pinned: ['left'] })
    expect(pairOf(stateOf(mounted), HERO)!.choke).toBeUndefined()
    expect(attackOf(mounted)).toMatchObject({ maneuver: { slam: { adjusted: 6, row: 'S6' } }, row: { name: 'Bruised ribs' } })
  })

  it('offers no row above the adjusted number, and the Slam floors at 1 on heavy armor', () => {
    // Quality 3 + 1 = raw 4 against the vest's 4: S1 and Ground 1, Scramble on top.
    const { records } = royTackles(fight([vest]), [32], 11)
    expect(attackOf(records).maneuver).toMatchObject({ slam: { adjusted: 1, row: 'S1' }, grip: { level: 1 } })
    expect(() => act(records, { type: 'grip', actor: ROY, row: 'G2', pin: 'left', drop: [] })).toThrow('Choose one of the holds offered.')
    const down = act(records, { type: 'grip', actor: ROY, row: 'G1', drop: [] }).records
    expect(pairOf(stateOf(down), HERO)).toMatchObject({ level: 1, row: 'G1' })
    expect(attackOf(down).row).toMatchObject({ name: 'Taken down', severity: 'Minor', trauma: 0 })
  })

  it('keeps an S8 Bottom held: unconscious under Top, with the hold still standing (A03)', () => {
    // Quality 5 + 3 = raw 8, no armor: S8. The minutes roll 3 and 4, the Minimum Stress 2.
    const { records } = royTackles(fight(), [52], 31)
    const out = act(records, { type: 'grip', actor: ROY, row: 'G5', drop: [], dice: [3, 4, 2] }).records
    expect(attackOf(out).row).toMatchObject({ name: 'Slammed senseless', severity: 'Severe' })
    expect(fighter(out, HERO).unconscious).toBe(true)
    expect(pairOf(stateOf(out), HERO)).toMatchObject({ holderKey: ROY, level: 8, row: 'G5' })
  })
})

describe('a Tackle from outside a hold uses fresh hands (R2.3)', () => {
  it('rolls Handle at Disadvantage with one free hand, and cannot be tried with none', () => {
    let current = declaredRound(fight([], [sock]), guard, { aim: tackle })
    current = act(current, { type: 'roll', actor: ROY, aim: tackle, dice: [32, 99] }).records
    expect(attackOf(current).roll).toMatchObject({ mode: 'disadvantage', because: expect.stringContaining('Grabbing with one free hand') })
    const full = fight([], [sock, knife])
    expect(() => declaredRound(full, guard, { aim: tackle })).toThrow('Roy has no free hand to grab with. Drop something first: dropping is free.')
  })

  it('is refused at someone already in another hold, or already on the ground', () => {
    const held = withHold(fight(), { holderKey: DALE, heldKey: HERO, level: 2, row: 'C1' })
    expect(() => declaredRound(held, { aim: maneuver(DALE, 'breakFree') }, { aim: tackle })).toThrow('Wayne is already in a hold.')
  })
})

describe('a Tackle from inside a Clinch reuses its grip (R2.3, R4.2, R4.3)', () => {
  const royHolds = (records: CombatRecords, row: string, level: number, pinned: ('left' | 'right')[] = []) =>
    withHold(records, { holderKey: ROY, heldKey: HERO, level, row, holderHands: level >= 5 ? ['left', 'right'] : ['left'], pinned })

  /** Wayne, held, tries to Break Free; Roy tackles him on Roy's earlier turn. */
  function royTacklesFromHold(records: CombatRecords) {
    let current = act(records, { type: 'declare', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree') }).records
    current = act(current, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    current = act(current, { type: 'declare', actor: ROY, aim: tackle }).records
    return act(current, { type: 'declare', actor: DALE, full: true, against: HERO }).records
  }

  it('from the Bear hug, with hands already holding: Handle at Advantage, no fresh-hands test, and the Clinch replaced once by the Ground hold', () => {
    // Both of Roy's hands hold Wayne and also a sock and a knife: no fresh grab is asked of them.
    let records = royTacklesFromHold(royHolds(fight([helmet], [sock, knife]), 'C3', 5, ['left', 'right']))
    records = act(records, { type: 'roll', actor: ROY, aim: tackle, dice: [80, 52] }).records
    expect(attackOf(records).roll).toMatchObject({ roll: 52, mode: 'advantage', because: expect.stringContaining('Takedown from the Bear hug') })
    records = act(records, { type: 'strength', actor: ROY, dice: [31] }).records
    records = act(records, { type: 'resist', actor: HERO, by: player, dice: [99] }).records
    expect(attackOf(records).maneuver!.grip).toMatchObject({ level: 6, kind: 'ground' })
    // The Clinch holds until the grip is taken; then the Ground hold alone stands.
    expect(pairOf(stateOf(records), HERO)).toMatchObject({ kind: 'clinch', id: 'pair-1' })
    const gripped = act(records, { type: 'grip', actor: ROY, row: 'G2', pin: 'right', drop: [] })
    expect(stateOf(gripped.records).pairs).toEqual([expect.objectContaining({ kind: 'ground', holderKey: ROY, heldKey: HERO, level: 4, row: 'G2' })])
    expect(events(gripped.plan).some((event) => event.includes('hold on Wayne ends'))).toBe(false)
  })

  it('wipes out a Held tackler at Impact -2 and ends the Clinch: down, unheld', () => {
    const atRoy = maneuver(ROY, 'tackle')
    let records = act(royHolds(fight(), 'C2b', 3), { type: 'declare', actor: HERO, by: player, aim: atRoy }).records
    records = act(records, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    records = act(records, { type: 'declare', actor: ROY, full: true, against: HERO }).records
    records = act(records, { type: 'declare', actor: DALE, full: true, against: HERO }).records
    // Wayne's Quality 1 (12, at Disadvantage with 15), a missed Strength, and Roy's 31 resisting 3: Impact -2.
    records = act(records, { type: 'roll', actor: HERO, by: player, aim: atRoy, dice: [12, 15] }).records
    records = act(records, { type: 'defend', actor: ROY, split: { amount: 0 }, dice: [99] }).records
    records = act(records, { type: 'strength', actor: HERO, by: player, dice: [99] }).records
    const wiped = act(records, { type: 'resist', actor: ROY, dice: [31] })
    expect(attackOf(wiped.records)).toMatchObject({ outcome: 'failed', maneuver: { impact: -2, wipeout: true, result: 'Roy keeps their feet. Wayne wipes out: down, unheld.' } })
    expect(stateOf(wiped.records).pairs).toEqual([])
    expect(fighter(wiped.records, HERO).grounded).toBe(true)
    expect(fighter(wiped.records, ROY).grounded).toBeUndefined()
    expect(events(wiped.plan)).toContain("Roy's hold on Wayne ends: Wayne is down.")
  })
})

describe('a failed Tackle (R4.3, A01)', () => {
  it('wipes the tackler out at Impact -2, but not at -1 or 0, and reads no Slam either way', () => {
    // Quality 1 + 0 - 3 = -2; Quality 1 + 0 - 2 = -1.
    const wiped = royTackles(fight(), [12], 99, [31, 99]).records
    expect(attackOf(wiped)).toMatchObject({ outcome: 'failed', maneuver: { impact: -2, wipeout: true } })
    expect(fighter(wiped, ROY).grounded).toBe(true)
    expect(attackOf(wiped).maneuver!.slam).toBeUndefined()
    expect(stateOf(wiped).woundOutbox).toEqual([])

    const close = royTackles(fight(), [12], 99, [21, 99]).records
    expect(attackOf(close)).toMatchObject({ outcome: 'failed', maneuver: { impact: -1, result: 'Wayne keeps their feet.' } })
    expect(attackOf(close).maneuver!.wipeout).toBeUndefined()
    expect(fighter(close, ROY).grounded).toBeUndefined()
  })

  it('wipes the tackler out on a missed double, but not on an ordinary miss or a Defense stop', () => {
    const roll = (dice: number[]) => act(declaredRound(fight(), guard, { aim: tackle }), { type: 'roll', actor: ROY, aim: tackle, dice })
    const double = roll([77])
    expect(attackOf(double.records)).toMatchObject({ outcome: 'miss', maneuver: { wipeout: true, result: 'Roy misses on a double. Roy wipes out: down, unheld.' } })
    expect(fighter(double.records, ROY).grounded).toBe(true)
    expect(events(double.plan)).toContain('Roy misses on a double. Roy wipes out: down, unheld.')

    const miss = roll([78]).records
    expect(attackOf(miss)).toMatchObject({ outcome: 'miss' })
    expect(attackOf(miss).maneuver?.wipeout).toBeUndefined()
    expect(fighter(miss, ROY).grounded).toBeUndefined()

    // A hit at Quality 1 that Wayne's Defense (05: removes 1) takes to 0: stopped before Strength.
    let stopped = roll([12]).records
    stopped = act(stopped, { type: 'defend', actor: HERO, by: player, split: { amount: 0 }, dice: [5] }).records
    expect(attackOf(stopped)).toMatchObject({ outcome: 'stopped' })
    expect(fighter(stopped, ROY).grounded).toBeUndefined()
  })
})

describe('a Tackle no hand can hold (R2.3)', () => {
  it('lands its Slam and leaves both down and unheld', () => {
    // Wayne, held at C1 by Roy with both arms broken, tackles him: Quality 1 + 1 = 2, so only G1, which needs a hand.
    const arms = { id: 'arms', name: 'Broken arms', cause: 'Fall', steps: [{ modifiers: [], labels: [], until: 'combat-end' as const, restrictions: [{ kind: 'arm-unusable' as const, side: 'L' as const }, { kind: 'arm-unusable' as const, side: 'R' as const }] }] }
    const base = fight()
    const records0: CombatRecords = { ...base, sheets: base.sheets.map((sheet) => (sheet.sheetId === 'hero' ? { ...sheet, sheet: { ...sheet.sheet, effects: [arms] } } : sheet)) }
    const atRoy = maneuver(ROY, 'tackle')
    let records = act(withHold(records0, { holderKey: ROY, heldKey: HERO, level: 2, row: 'C1' }), { type: 'declare', actor: HERO, by: player, aim: atRoy }).records
    records = act(records, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
    records = act(records, { type: 'declare', actor: ROY, full: true, against: HERO }).records
    records = act(records, { type: 'declare', actor: DALE, full: true, against: HERO }).records
    records = act(records, { type: 'roll', actor: HERO, by: player, aim: atRoy, dice: [12, 15] }).records
    records = act(records, { type: 'defend', actor: ROY, split: { amount: 0 }, dice: [99] }).records
    records = act(records, { type: 'strength', actor: HERO, by: player, dice: [11] }).records
    records = act(records, { type: 'resist', actor: ROY, dice: [99] }).records
    expect(() => act(records, { type: 'grip', actor: HERO, by: player, row: 'G1', drop: [] })).toThrow('Wayne has no usable hands for that hold.')
    const escaped = act(records, { type: 'grip', actor: HERO, by: player, row: 'escape', drop: [] })
    expect(stateOf(escaped.records).pairs).toEqual([])
    expect(attackOf(escaped.records)).toMatchObject({
      outcome: 'wounded', row: { name: 'Guard knocked aside' }, maneuver: { hold: { level: 0, row: null }, result: 'Wayne took Roy down with no hand to hold on: both are down, unheld.' },
    })
    expect(fighter(escaped.records, HERO).grounded).toBe(true)
    expect(fighter(escaped.records, ROY).grounded).toBe(true)
  })

  it('offers no Escape while a grip can be taken', () => {
    const { records } = royTackles(fight([helmet]), [52], 31)
    expect(() => act(records, { type: 'grip', actor: ROY, row: 'escape', drop: [] })).toThrow('Choose one of the holds offered.')
  })
})

describe('Top\'s later Tighten after a Tackle (R4.7, A19)', () => {
  it('adds a plain Way A Impact of 2 to Ground 6 for 8, with no armor, no Slam and no second wound', () => {
    let records = royTackles(fight([helmet]), [52], 31).records
    records = act(records, { type: 'grip', actor: ROY, row: 'G4', drop: [], dice: [2] }).records
    // The S6 wound is delivered; the round runs out and round 2 begins.
    records = { ...records, fight: { ...records.fight!, state: { ...stateOf(records), woundOutbox: [] } } }
    records = act(records, { type: 'continue' }).records
    expect(stateOf(records)).toMatchObject({ round: 2, phase: 'movement' })
    records = act(records, { type: 'move', actor: HERO, by: player, choice: 'stay', pickup: null }).records
    records = act(records, { type: 'npcMovement', choices: { [ROY]: { choice: 'stay', pickup: null }, [DALE]: { choice: 'stay', pickup: null } } }).records
    records = act(records, { type: 'settleMovement' }).records
    const tighten = maneuver(HERO, 'tighten')
    records = declaredRound(records, { aim: maneuver(ROY, 'breakFree') }, { aim: tighten })
    records = act(records, { type: 'roll', actor: ROY, aim: tighten, dice: [12] }).records
    expect(attackOf(records).roll!.mode ?? 'normal').toBe('normal')
    records = act(records, { type: 'strength', actor: ROY, dice: [11] }).records
    records = act(records, { type: 'resist', actor: HERO, by: player, dice: [99] }).records
    // The target's ordinary Strength: one die, no mode.
    expect(attackOf(records).maneuver!.target).toMatchObject({ roll: 99, contribution: 0 })
    expect(attackOf(records).maneuver!.target!.mode).toBeUndefined()
    expect(attackOf(records)).toMatchObject({ step: 'grip', maneuver: { impact: 2, grip: { level: 8, mode: 'tighten', kind: 'ground' } } })
    expect(attackOf(records).maneuver!.slam).toBeUndefined()
    const tighter = act(records, { type: 'grip', actor: ROY, row: 'G5c', drop: [] }).records
    expect(pairOf(stateOf(tighter), HERO)).toMatchObject({ level: 8, row: 'G5c', choke: { started: 1, due: 3, roll: 2 } })
    expect(stateOf(tighter).woundOutbox).toEqual([])
  })
})

