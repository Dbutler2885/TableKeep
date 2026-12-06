/**
 * What the Combat tab says of a grapple once it settles (R4.2-R4.7, R6.3): each maneuver's headline when it worked or
 * came to nothing, a Slam's headline, the contest card's titles and chips, a stopped maneuver, the cards' names, and
 * the Slam's armor chips.
 */
import { describe, expect, it } from 'vitest'
import { LUBEC_MANEUVERS } from '../../../ruleSets/lubec/gear/weaponAttacks'
import { LUBEC_MANEUVER_ID } from '../../fight/lubecFightRequest'
import type { CombatAttack, Combatant, CombatManeuver, CombatState } from '../engine/types'
import { outsiderNotice } from './attackNotices'
import { disarmItemName, heldItemName } from './attackWords'
import { outcomeBanner } from './outcomeWords'
import { cardName, contestChips, contestTitle, slamChips, stopWords } from './resultSequence'

const fighter = (key: string, name: string, kind: Combatant['kind'], outReason: string | null = null): Combatant =>
  ({ key, name, kind, sheetId: key, ownerUserId: kind === 'npc' ? 'gm' : 'player', portraitPath: '', speed: 50, armor: [], held: [], interactionSequence: 0, outReason, unconscious: false } as Combatant)
const WAYNE = 'character:hero'
const ROY = 'npc:roy'

/** Roy's maneuver at Wayne, settled as `outcome`; either may be Out. */
function settled(maneuverId: string, outcome: string, maneuver: CombatManeuver = {}, out: { roy?: boolean; wayne?: boolean } = {}, extra: Partial<CombatAttack> = {}) {
  const choice = { ...(LUBEC_MANEUVERS[maneuverId] ?? LUBEC_MANEUVERS.disarm), maneuver: maneuverId }
  const attack = {
    id: 'a', grantId: null, attackerKey: ROY, aim: { targetKey: WAYNE, weaponItemId: LUBEC_MANEUVER_ID, attackId: maneuverId, defense: null },
    frozen: { choice, weaponName: choice.name, ranges: [], sourceRevision: 1 }, detached: [], closed: true, step: 'done', outcome, net: 3,
    maneuver: { result: 'As it fell out.', ...maneuver }, ...extra,
  } as unknown as CombatAttack
  const state = { round: 1, phase: 'attack', stageInstanceId: 's', combatants: [fighter(WAYNE, 'Wayne', 'character', out.wayne ? 'gm' : null), fighter(ROY, 'Roy', 'npc', out.roy ? 'gm' : null)], floor: [], attack, woundOutbox: [], woundAcknowledgements: [] } as unknown as CombatState
  return outcomeBanner(state, attack)!
}

describe('a grapple\'s headline', () => {
  it('names what worked, by maneuver', () => {
    expect(settled('clinch', 'succeeded').title).toBe('Clinched: Wayne')
    expect(settled('pinMount', 'succeeded').title).toBe('Pinned: Wayne')
    expect(settled('tighten', 'succeeded').title).toBe('Hold tightened')
    expect(settled('disarm', 'succeeded')).toEqual({ tone: 'hit', title: 'Disarmed: Wayne', text: 'As it fell out.' })
  })

  it('tells a Reversal, a loosened hold, an escape and a broken Clinch apart', () => {
    expect(settled('breakFree', 'succeeded', { hold: { level: 3, row: 'G2' }, grip: { level: 3, holderKey: ROY, mode: 'reverse' } }).title).toBe('Roy reversed')
    expect(settled('breakFree', 'succeeded', { hold: { before: 5, level: 2, row: 'C1' } }).title).toBe('Hold loosened')
    expect(settled('breakFree', 'succeeded', { hold: { before: 2, level: 0, row: null, kind: 'ground' } }).title).toBe('Roy escaped')
    expect(settled('breakFree', 'succeeded', { hold: { before: 2, level: 0, row: null, kind: 'clinch' } }).title).toBe('Roy broke free')
    expect(settled('breakFree', 'succeeded').title).toBe('Roy broke free')
  })

  it('names what came to nothing, by maneuver, and a Tackle\'s wipeout', () => {
    expect(settled('clinch', 'failed').title).toBe('Wayne slips free')
    expect(settled('pinMount', 'failed').title).toBe('Wayne squirms out')
    expect(settled('tighten', 'failed').title).toBe('No tighter')
    expect(settled('tripThrow', 'failed').title).toBe('Wayne keeps their feet')
    expect(settled('tackle', 'failed').title).toBe('Wayne keeps their feet')
    expect(settled('tackle', 'failed', { wipeout: true }).title).toBe('Roy wipes out')
    expect(settled('disarm', 'failed')).toEqual({ tone: 'safe', title: 'Wayne keeps hold', text: 'As it fell out.' })
    expect(settled('tackle', 'miss', { wipeout: true, result: 'Roy wipes out: down, unheld.' })).toEqual({ tone: 'out', title: 'Roy wipes out', text: 'Roy wipes out: down, unheld.' })
  })

  it('heads a Slam by how it went down, and by who is Out', () => {
    const slam = { impact: 4, zone: 'torso' as const, armor: 0, adjusted: 4, row: 'S2', side: null }
    const row = { row: { name: 'Winded', severity: 'Minor', trauma: 0, text: '' }, rowOutcome: 'winded.' } as unknown as Partial<CombatAttack>
    expect(settled('tackle', 'wounded', { slam }, {}, row).title).toBe('Tackled: Wayne')
    expect(settled('tripThrow', 'wounded', { slam }, {}, row).title).toBe('Taken down: Wayne')
    expect(settled('tripThrow', 'wounded', { slam }, { wayne: true }, row)).toMatchObject({ tone: 'out', title: 'Wayne is Out' })
    expect(settled('tripThrow', 'wounded', { slam }, { wayne: true, roy: true }, row).title).toBe('Wayne and Roy are Out')
    expect(settled('tripThrow', 'wounded', {}, {}, row).title).toBe('Wayne: Minor wound')
  })
})

describe('the contest card\'s words', () => {
  const side = (contribution: number) => ({ roll: 40, strength: 50, success: true, contribution, dice: [40], mode: 'normal' }) as never

  it('titles each side before and after its roll', () => {
    expect(contestTitle('attacker', null)).toBe('Strength roll')
    expect(contestTitle('target', undefined)).toBe('Strength to resist')
    expect(contestTitle('attacker', side(0))).toBe('Strength roll: adds nothing')
    expect(contestTitle('attacker', side(3))).toBe('Strength roll: adds +3')
    expect(contestTitle('target', side(2))).toBe('Resistance: takes off 2')
    expect(contestTitle('target', null, true)).toBe('Cannot resist: adds nothing')
  })

  it('chips only what has been rolled, an idle target taking off 0', () => {
    const attack = (maneuver: CombatManeuver | null) => ({ net: 2, maneuver }) as unknown as CombatAttack
    const chips = (maneuver: CombatManeuver | null) => contestChips(attack(maneuver), 'Roy', 'Wayne').map((chip) => `${chip.op}${chip.term} ${chip.value}`)
    expect(chips(null)).toEqual(['Quality left 2'])
    expect(chips({ attacker: side(2) })).toEqual(['Quality left 2', "+Roy's Strength +2"])
    expect(chips({ attacker: side(2), targetIdle: true, impact: 4 })).toEqual(['Quality left 2', "+Roy's Strength +2", "−Wayne's resistance 0", '=Impact 4'])
  })

  it('stops a maneuver before Strength, and a throw or an attack with how far below 0', () => {
    const at = (net: number, maneuver?: string, mode = 'melee') => ({ net, frozen: { choice: { maneuver, mode }, weaponName: 'Bat' } }) as unknown as CombatAttack
    expect(stopWords(at(2, 'clinch'))).toBeNull()
    expect(stopWords(at(0, 'clinch'))).toEqual({ title: 'Down to 0.', text: 'Stopped before Strength: neither side rolls it.' })
    expect(stopWords(at(-2))).toEqual({ title: 'Below 0.', text: 'The attack is dodged. That is 2 below 0.' })
    expect(stopWords(at(0))).toEqual({ title: 'Down to 0.', text: 'The attack is dodged.' })
  })

  it('names the cards: a Save or a Check by what it rolls against, and a Break Free\'s one roll', () => {
    const at = (maneuver: string | undefined, check: object | null = null) => ({ frozen: { choice: { maneuver } }, row: { check } }) as unknown as CombatAttack
    expect(cardName(at(undefined, { against: 'Body', kind: 'save' }), 'check')).toBe('Body Save')
    expect(cardName(at(undefined, { against: 'Fear', kind: 'check' }), 'check')).toBe('Fear Check')
    expect(cardName(at('breakFree'), 'contest')).toBe('Strength to break free')
    expect(cardName(at('clinch'), 'contest')).toBe('Strength against Strength')
    expect(cardName(at('breakFree'), 'grip')).toBe('The hold')
  })

  it('chips a Slam\'s armor by zone, never below 1', () => {
    const chips = (slam: object) => slamChips(slam as never).map((chip) => `${chip.op}${chip.term} ${chip.value}`)
    expect(chips({ impact: 8, zone: 'head', armor: 9, adjusted: 1 })).toEqual(['Impact 8', '−Head armor 9', '=Slam (never below 1) 1'])
    expect(chips({ impact: 5, zone: 'torso', armor: 2, adjusted: 3 })).toEqual(['Impact 5', '−Torso armor 2', '=Slam 3'])
  })
})

describe('a Disarm\'s item words', () => {
  const state = {
    combatants: [{ ...fighter(WAYNE, 'Wayne', 'character'), held: [{ itemId: 'darts', name: 'Dart', qty: 3, hands: 'left' }] }],
    floor: [{ item: { id: 'knife', name: 'Knife', qty: 1 } }],
  } as unknown as CombatState

  it('names the held stack, then the same thing on the Floor, then any held item', () => {
    expect(heldItemName(state, WAYNE, 'darts')).toBe('3 × Dart')
    expect(heldItemName(state, WAYNE, 'knife')).toBe('Knife')
    expect(heldItemName(state, ROY, 'gone')).toBe('held item')
    const attack = (moved: object | null) => ({ aim: { targetKey: WAYNE, targetItemId: 'darts' }, maneuver: { moved } }) as unknown as CombatAttack
    expect(disarmItemName(state, attack({ itemId: 'bat', name: 'Bat', qty: 1 }))).toBe('Bat')
    expect(disarmItemName(state, attack(null))).toBe('3 × Dart')
  })
})

describe('striking into a hold from outside (R5.1)', () => {
  const DALE = 'npc:dale'
  const MIA = 'character:mia'
  const holding = (level: number) => ({
    combatants: [fighter(WAYNE, 'Wayne', 'character'), fighter(ROY, 'Roy', 'npc'), fighter(DALE, 'Dale', 'npc'), fighter(MIA, 'Mia', 'character')],
    pairs: [{ id: 'p', kind: 'clinch', holderKey: ROY, heldKey: WAYNE, level, row: level >= 3 ? 'C2b' : 'C1', holderHands: ['left'], pinned: [] }],
  }) as unknown as CombatState
  const dale = fighter(DALE, 'Dale', 'npc')
  const mia = fighter(MIA, 'Mia', 'character')

  it('rolls at Advantage at the one held, and at Disadvantage at a Holder behind a Human Shield', () => {
    expect(outsiderNotice(holding(3), dale, WAYNE)!.words).toBe('Wayne is held by Roy. You roll at Advantage.')
    expect(outsiderNotice(holding(3), dale, ROY)!.words).toBe('Human Shield: Roy is holding Wayne. You roll at Disadvantage. A missed strike hits Wayne at Quality 0.')
    expect(outsiderNotice(holding(3), mia, ROY)!.words).not.toContain('missed strike')
  })

  it('says nothing below Arm tied up, at someone in no hold, or with no target', () => {
    expect(outsiderNotice(holding(2), dale, ROY)).toBeNull()
    expect(outsiderNotice(holding(3), dale, MIA)).toBeNull()
    expect(outsiderNotice(holding(3), dale, null)).toBeNull()
  })
})
