/**
 * What the Combat tab says of a Disarm (R6.2, R6.3, R7.1): the two-sided card's
 * comparison, an NPC's concealed side as what it did, the declaration lines
 * without the NPC's attack number, and a draft that names one held stack.
 */
import { describe, expect, it } from 'vitest'
import { LUBEC_MANEUVERS } from '../../../ruleSets/lubec/gear/weaponAttacks'
import { LUBEC_MANEUVER_ID } from '../../fight/lubecFightRequest'
import type { CombatAttack, Combatant, CombatDeclaration, CombatState } from '../engine/types'
import { completeAim, withHeldItem } from './attackDraft'
import { attackLine } from './attackWords'
import { completedResultText } from './completedResultText'
import { declarationShort, declarationText, miniParts } from './declarationsModel'
import { outcomeBanner } from './outcomeWords'
import { activeCard, contestChips, contestTitle, resultProgress } from './resultSequence'

const fighter = (key: string, name: string, kind: Combatant['kind'], held: Combatant['held'] = []): Combatant =>
  ({ key, name, kind, sheetId: key, ownerUserId: kind === 'npc' ? 'gm' : 'player', portraitPath: '', speed: 50, armor: [], held, interactionSequence: 0, outReason: null, unconscious: false } as Combatant)
const wayne = fighter('character:hero', 'Wayne', 'character', [{ itemId: 'knife', name: 'Knife', qty: 1, hands: 'right' }, { itemId: 'darts', name: 'Dart', qty: 3, hands: 'left' }])
const roy = fighter('npc:roy', 'Roy', 'npc')
const aim = { targetKey: wayne.key, weaponItemId: LUBEC_MANEUVER_ID, attackId: 'disarm', defense: null, targetItemId: 'darts' }
const choice = LUBEC_MANEUVERS.disarm
/** Roy's Disarm as the table reads it: his numbers concealed, Wayne's own whole. */
const tableFrozen = { choice, weaponName: 'Disarm', ranges: [], sourceRevision: 1, secret: 'c:secret:0' } as unknown as CombatAttack['frozen']
const state = (attack: CombatAttack | null = null, declaration?: CombatDeclaration): CombatState => ({
  round: 1, phase: 'attack', stageInstanceId: 's', combatants: [wayne, { ...roy, declaration }], floor: [], attack, woundOutbox: [], woundAcknowledgements: [],
})
const attack = (extra: Partial<CombatAttack>): CombatAttack => ({
  id: 'a', grantId: null, attackerKey: roy.key, aim, frozen: tableFrozen, detached: [], closed: false, step: 'strength',
  roll: { hit: true, critical: false, quality: 4, secret: 'c:secret:1' } as CombatAttack['roll'],
  defense: { amount: 0, full: false, value: 0, roll: 25, success: false, removes: 0 }, net: 4, ...extra,
})

describe('the Strength contest card', () => {
  it('is one card for both Strength rolls, active through the attacker\'s and then the target\'s turn, with no wound card', () => {
    expect(activeCard(attack({ step: 'strength' }))).toBe('contest')
    expect(activeCard(attack({ step: 'resist' }))).toBe('contest')
    expect(resultProgress(attack({ step: 'resist' })).steps).toEqual(['Attack', 'Defense', 'Strength', 'Results'])
  })

  it('derives Impact from both contributions, an NPC\'s as what it added or took off', () => {
    const settled = attack({ step: 'done', closed: true, outcome: 'succeeded', maneuver: { attacker: { success: true, contribution: 4, secret: 'c:secret:2' } as never, target: { roll: 99, strength: 50, success: false, contribution: 0, dice: [], mode: 'normal' } as never, impact: 8, result: 'Wayne lost 3 × Dart to the Floor.', moved: { itemId: 'darts', name: 'Dart', qty: 3 } } })
    expect(contestChips(settled, 'Roy', 'Wayne').map((chip) => `${chip.op}${chip.term} ${chip.value}`)).toEqual(['Quality left 4', "+Roy's Strength +4", "−Wayne's resistance 0", '=Impact 8'])
    expect(contestTitle('attacker', settled.maneuver!.attacker)).toBe('Strength roll: adds +4')
    expect(contestTitle('target', settled.maneuver!.target)).toBe('Resistance: takes off nothing')
    expect(completedResultText(settled, 'contest')).toBe('Impact 8: Wayne lost 3 × Dart to the Floor.')
    expect(outcomeBanner(state(settled), settled)).toEqual({ tone: 'hit', title: 'Disarmed: Wayne', text: 'Wayne lost 3 × Dart to the Floor.' })
  })

  it('says an NPC\'s concealed rolls by what they did, never as a number', () => {
    const rolled = attack({})
    expect(completedResultText(rolled, 'attack')).toBe('Rolled by the GM · A hit. Attack Quality 4.')
    expect(attackLine(state(rolled), rolled)).toBe("Disarm Wayne's 3 × Dart.")
  })

  it('names the stopped, failed and interrupted endings', () => {
    const stopped = attack({ closed: true, outcome: 'stopped', net: 0, maneuver: { result: "Wayne's Defense took it to 0: stopped before Strength." } })
    expect(outcomeBanner(state(stopped), stopped)).toMatchObject({ title: 'Stopped', text: "Wayne's Defense took it to 0: stopped before Strength." })
    const failed = attack({ closed: true, outcome: 'failed', maneuver: { impact: 0, result: 'Wayne keeps hold of the Dart.' } })
    expect(outcomeBanner(state(failed), failed)).toMatchObject({ tone: 'safe', title: 'Wayne keeps hold' })
    const out = { ...state(), combatants: [{ ...wayne, outReason: 'gm' }, roy] } as CombatState
    expect(outcomeBanner(out, attack({ closed: true, outcome: 'interrupted' }))).toMatchObject({ title: 'Interrupted: Wayne is Out' })
  })
})

describe('an NPC\'s declared Disarm on the table', () => {
  const declaration = { ran: false, full: false, aim, frozen: tableFrozen, lines: [{ against: wayne.key, amount: 20 }], sourceRevision: 1, secret: 'c:secret:3' } as unknown as CombatDeclaration
  it('names the stack and the Defense line, and leaves out the attack number and the pool', () => {
    expect(declarationText(state(null, declaration), declaration)).toBe("Disarm Wayne's 3 × Dart. Defense 20 against Wayne.")
    expect(declarationShort(state(null, declaration), declaration)).toBe('→ Wayne · Disarm · DEF 20')
    expect(miniParts(declaration)).toEqual([{ kind: 'd', width: 20 }, { kind: 'u', width: 80 }])
  })
})

describe('a Disarm draft', () => {
  const draft = { targetKey: wayne.key, weaponItemId: LUBEC_MANEUVER_ID, attackId: 'disarm', defense: null }
  it('is an aim only once it names one thing the target holds, keeping it while they hold it', () => {
    expect(completeAim(draft)).toBeNull()
    const named = withHeldItem(draft, state())
    expect(named.targetItemId).toBe('knife')
    expect(completeAim({ ...named, targetItemId: 'darts' })).toEqual(aim)
    expect(withHeldItem({ ...named, targetItemId: 'darts' }, state()).targetItemId).toBe('darts')
    expect(withHeldItem({ ...named, targetKey: roy.key }, state()).targetItemId).toBeNull()
  })

  it('drops the named item for any other weapon', () => {
    expect(completeAim(withHeldItem({ ...draft, weaponItemId: 'knife', attackId: 'slash', targetItemId: 'darts' }, state()))).toEqual({ targetKey: wayne.key, weaponItemId: 'knife', attackId: 'slash', defense: null })
  })
})
