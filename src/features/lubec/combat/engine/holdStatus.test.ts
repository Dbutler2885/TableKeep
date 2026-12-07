/**
 * What the table reads of a hold, and the free drop beside it (R4.2, R4.4, R6.3, R7.2, R1.3): each role's status line
 * and menu, a choke's countdown in the status, the GM's correction waiting on a grip that changes the hold, and a
 * fighter's free drop from Gear onto the Floor.
 */
import { describe, expect, it } from 'vitest'
import { LUBEC_STALE_MOVE } from '../../../ruleSets/lubec/gear/containers'
import { act, DALE, HERO, knife, player, ROY, settledFight, sheetOf, sock, stateOf, withHold } from './grappleFixtures'
import { holdChoices, holdStatus } from './pairs'
import type { CombatAttack, CombatPair, CombatRecords } from './types'

const fight = () => settledFight([sheetOf('hero', 'Wayne', 'character', [sock, knife]), sheetOf('roy', 'Roy', 'npc'), sheetOf('dale', 'Dale', 'npc')])
const held = (pair: Partial<CombatPair> & Pick<CombatPair, 'level' | 'row'>) => stateOf(withHold(fight(), { holderKey: ROY, heldKey: HERO, ...pair }))

describe('a hold as each side reads it', () => {
  it('names the partner and the row from both sides, with a choke\'s countdown or its end', () => {
    expect(holdStatus(held({ level: 3, row: 'C2a', pinned: ['left'] }), ROY)).toBe('Holding Wayne · Clinch 3 · Arm tied up (left arm pinned)')
    expect(holdStatus(held({ level: 3, row: 'C2a', pinned: ['left'] }), HERO)).toBe('Held by Roy · Clinch 3 · Arm tied up (left arm pinned)')
    const choke = { started: 1, due: 3, roll: 2 }
    expect(holdStatus(held({ kind: 'ground', level: 6, row: 'G4', choke }), ROY)).toBe('On top of Wayne · Ground 6 · Chokehold · choke due at the end of round 3')
    expect(holdStatus(held({ kind: 'ground', level: 6, row: 'G4', choke: { ...choke, landed: 3 } }), HERO)).toBe('Pinned under Roy · Ground 6 · Chokehold · choked out')
    expect(holdStatus(held({ level: 2, row: 'C1' }), DALE)).toBeNull()
  })

  it('gives each role the menu its row leaves it', () => {
    expect(holdChoices(held({ level: 2, row: 'C1' }), ROY)).toBe('Tighten, Release, Full Defense, or Attack at Disadvantage with a free hand.')
    expect(holdChoices(held({ kind: 'ground', level: 2, row: 'G1' }), ROY)).toBe('Tighten, Release, Full Defense, or Attack at Advantage with a free hand.')
    expect(holdChoices(held({ level: 5, row: 'C3', holderHands: ['left', 'right'], pinned: ['left', 'right'] }), ROY)).toBe('Tighten, Release or Full Defense: the Bear hug takes both hands.')
    expect(holdChoices(held({ level: 5, row: 'C3', holderHands: ['left', 'right'], pinned: ['left', 'right'] }), HERO)).toBe('Both arms are pinned: Break Free is the only choice.')
    expect(holdChoices(held({ level: 3, row: 'C2a', pinned: ['left'] }), HERO)).toBe('Break Free, or Attack at Disadvantage with a free arm. No Full Defense while held.')
    expect(holdChoices(held({ kind: 'ground', level: 2, row: 'G1' }), HERO)).toBe('Break Free, or Attack at Disadvantage with a free hand. No Full Defense while pinned.')
    expect(holdChoices(held({ level: 2, row: 'C1' }), DALE)).toBeNull()
  })
})

describe('the GM\'s correction while a grip changes the hold', () => {
  /** Roy's Tighten, waiting on his grip, or still at its aim. */
  const tightening = (step: string): CombatRecords => {
    const records = withHold(fight(), { holderKey: ROY, heldKey: HERO, level: 2, row: 'C1' })
    const attack = { id: 'a', attackerKey: ROY, closed: false, step, frozen: { choice: { name: 'Tighten', maneuver: 'tighten' } }, maneuver: { grip: { level: 4, holderKey: ROY, mode: 'tighten' } } } as unknown as CombatAttack
    return { ...records, fight: { ...records.fight!, state: { ...stateOf(records), phase: 'attack', attack } } }
  }

  it('waits for the grip, and corrects freely while the Tighten has only been aimed', () => {
    expect(() => act(tightening('grip'), { type: 'adjustHold', pairId: 'pair-1', level: 3, row: 'C2b' })).toThrow("Finish Roy's Tighten first, then correct the hold.")
    expect(stateOf(act(tightening('aim'), { type: 'adjustHold', pairId: 'pair-1', level: 3, row: 'C2b' }).records).pairs).toEqual([expect.objectContaining({ level: 3, row: 'C2b' })])
  })
})

describe('a free drop onto the Floor (R7.2)', () => {
  const seen = { carrier: 'hands', pocket: null, slot: 1 }

  it('takes the thing off Wayne\'s sheet and lays it on the Floor in one commit', () => {
    const { plan, records } = act(fight(), { type: 'drop', actor: HERO, by: player, itemId: 'knife', seen })
    expect(stateOf(records).floor.map((entry) => entry.item.id)).toEqual(['knife'])
    expect(records.sheets.find((sheet) => sheet.sheetId === 'hero')!.sheet.gear.items.map((item) => item.id)).toEqual(['sock'])
    expect(plan.logs.map((log) => log.event)).toEqual(['Wayne dropped the Knife on the Floor, free.'])
  })

  it('refuses a drop from a stale view, a sheet the fight cannot read, and anyone Out', () => {
    expect(() => act(fight(), { type: 'drop', actor: HERO, by: player, itemId: 'knife', seen: { ...seen, slot: 0 } })).toThrow(LUBEC_STALE_MOVE)
    expect(() => act(fight(), { type: 'drop', actor: HERO, by: player, itemId: 'knife' })).toThrow(LUBEC_STALE_MOVE)
    expect(() => act({ ...fight(), sheets: fight().sheets.filter((sheet) => sheet.sheetId !== 'hero') }, { type: 'drop', actor: HERO, by: player, itemId: 'knife', seen })).toThrow("Wayne's sheet is missing or unreadable.")
    const out = act(fight(), { type: 'takeOut', combatantKey: HERO }).records
    expect(() => act(out, { type: 'drop', actor: HERO, by: player, itemId: 'knife', seen })).toThrow("Wayne is out of the fight: their drops go to the GM's Items.")
  })
})
