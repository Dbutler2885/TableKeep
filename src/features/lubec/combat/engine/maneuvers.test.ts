/**
 * Disarm played through the engine with scripted dice (R3, R7.1, A08, A11, A16, A22):
 * the ordinary Handle roll and named Defense, then Way A's two Strength rolls on
 * each owner's turn, and the exact held stack moving to the Floor when the
 * target's owner commits the result.
 */
import { describe, expect, it } from 'vitest'
import { parseLubecGear } from '../../../ruleSets/lubec/gear/gearRecord'
import { lubecCharacterSheet } from '../../../ruleSets/lubec/sheetFixtures'
import { LUBEC_MANEUVER_ID } from '../../fight/lubecFightRequest'
import { combatEntropy } from './commandEntropy'
import { planCombatCommand } from './lifecycle'
import { rollContest } from './maneuvers'
import { concealCombatState, revealCombatState, secretsChanged } from './privacy'
import { checkSplit } from './splitRepair'
import type { CombatAuthority, CombatCommand, CombatPlan, CombatRecords, CombatSheet, CombatState } from './types'

const gm: CombatAuthority = { userId: 'gm', isGm: true }
const player: CombatAuthority = { userId: 'player', isGm: false }
const HERO = 'character:hero'
const ROY = 'npc:roy'
const DALE = 'npc:dale'

const inHand = (id: string, name: string, slot: number, extra: Record<string, unknown> = {}) =>
  ({ id, kind: 'weapon', carrier: 'hands', slot, name, size: 1, qty: 1, weight: 'normal', note: '', mode: 'melee', impact: 1, wounds: ['blunt'], ...extra })
const knife = inHand('knife', 'Knife', 1, { wounds: ['cut'] })
const sock = inHand('sock', 'Sock', 0)
const darts = inHand('darts', 'Dart', 0, { qty: 3, mode: 'thrown', wounds: ['pierce'] })
// A Working Kid's class adds 5: Handle 45 reads 50, Speed 51 reads 56, Strength 45 reads 50.
const base = { ...lubecCharacterSheet().base, Handle: 45, Speed: 51, Strength: 45 }
const sheetOf = (sheetId: string, name: string, kind: 'character' | 'npc', items: Record<string, unknown>[], skills: string[] = []): CombatSheet => ({
  kind, sheetId, name, ownerUserId: kind === 'npc' ? 'gm' : 'player', portraitPath: '', revision: 1,
  sheet: lubecCharacterSheet({ base, skills: { free: 'Athletics', picked: skills }, gear: parseLubecGear({ items }) }),
})
const hero = (items: Record<string, unknown>[] = [sock, knife]) => sheetOf('hero', 'Wayne', 'character', items)
const roy = (items: Record<string, unknown>[] = [darts, { ...knife, id: 'roy-knife' }]) => sheetOf('roy', 'Roy', 'npc', items)
const dale = () => sheetOf('dale', 'Dale', 'npc', [])

function envelope(state: CombatState | null, actorKey: string | null, id: string) {
  return {
    id, groupId: 'g', campaignId: 'c', fightId: 'fight', round: state?.round ?? 0, phase: state?.phase ?? 'setup',
    stageInstanceId: state?.stageInstanceId ?? 'setup', actorKey, interactionSequence: state?.combatants.find((entry) => entry.key === actorKey)?.interactionSequence ?? 0,
  }
}

type Step = { type: string; actor?: string | null; by?: CombatAuthority; dice?: number[]; [key: string]: unknown }
let counter = 0

function act(records: CombatRecords, { type, actor = null, by = gm, dice = [], ...payload }: Step): { plan: CombatPlan; records: CombatRecords } {
  const command: CombatCommand = { envelope: envelope(records.fight!.state, actor, `${type}-${counter++}`), seed: 's', payload: { type, ...payload } }
  const entropy = combatEntropy(command)
  const queue = [...dice]
  const scripted = { ...entropy, die: (purpose: string) => { const value = queue.shift(); if (value === undefined) throw new Error(`Unscripted ${purpose}`); return value } }
  const plan = planCombatCommand(command, records, by, undefined, scripted)
  const sheets = records.sheets.map((sheet) => {
    const written = plan.sheets?.find((entry) => entry.selection.kind === sheet.kind && entry.selection.sheetId === sheet.sheetId)
    return written ? { ...sheet, sheet: { ...sheet.sheet, gear: written.gear } } : sheet
  })
  return { plan, records: { ...records, sheets, fight: plan.fight } }
}

const state = (records: CombatRecords) => records.fight!.state

/** Start, roll initiative (Dale 30, Roy 20, Wayne 10: Dale, Roy, Wayne fastest first) and settle round 1's Movement. */
function settled(sheets: CombatSheet[] = [hero(), roy(), dale()]): CombatRecords {
  const start: CombatCommand = { envelope: envelope(null, null, 'start'), seed: 's', payload: { type: 'start', combatants: sheets.map(({ kind, sheetId }) => ({ kind, sheetId })), floor: [] } }
  let records: CombatRecords = { activeFightId: 'fight', fight: planCombatCommand(start, { activeFightId: null, fight: null, sheets, items: new Map() }, gm).fight, sheets, items: new Map() }
  records = act(records, { type: 'begin' }).records
  records = act(records, { type: 'npcInitiative', dice: [20, 30] }).records
  records = act(records, { type: 'initiative', actor: HERO, by: player, dice: [10] }).records
  const stay = { choice: 'stay', pickup: null }
  records = act(records, { type: 'move', actor: HERO, by: player, ...stay }).records
  records = act(records, { type: 'npcMovement', choices: { [ROY]: stay, [DALE]: stay } }).records
  return act(records, { type: 'settleMovement' }).records
}

const disarm = (targetKey: string, targetItemId: string, defense: { against: string; amount: number } | null = null) =>
  ({ targetKey, weaponItemId: LUBEC_MANEUVER_ID, attackId: 'disarm', targetItemId, defense })
const stab = (targetKey: string, defense: { against: string; amount: number } | null = null) =>
  ({ targetKey, weaponItemId: 'roy-knife', attackId: 'slash', defense })

/** Wayne declares `wayne` (approved), Roy `roy` (or Full Defense against Wayne), Dale Full Defense against Wayne. */
function declared(records: CombatRecords, wayne: object, royDeclares: object = { full: true, against: HERO }) {
  let current = act(records, { type: 'declare', actor: HERO, by: player, ...wayne }).records
  current = act(current, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
  current = act(current, { type: 'declare', actor: ROY, ...royDeclares }).records
  return act(current, { type: 'declare', actor: DALE, full: true, against: HERO }).records
}

const heldIds = (records: CombatRecords, sheetId: string) => records.sheets.find((sheet) => sheet.sheetId === sheetId)!.sheet.gear.items.filter((item) => item.carrier === 'hands').map((item) => item.id)

/** Wayne Disarms Roy's darts with both his own hands full; Roy guards with Full Defense against him. */
const wayneDisarmsRoy = () => declared(settled(), { aim: disarm(ROY, 'darts') })

describe('Disarm', () => {
  it('is declared with both hands full, naming one thing the target holds, and adds Athletics to Handle once', () => {
    const records = wayneDisarmsRoy()
    const attack = state(records).attack!
    expect(attack).toMatchObject({ attackerKey: HERO, step: 'aim', aim: disarm(ROY, 'darts') })
    // Handle 50 + Athletics 10, all of it on the attack: no Defense line was split off.
    expect(attack.frozen).toMatchObject({ handle: 50, skill: { name: 'Athletics', bonus: 10 }, total: 60, attack: 60, weaponName: 'Disarm' })
    expect(heldIds(records, 'hero')).toEqual(['sock', 'knife'])
  })

  it('refuses a Disarm naming nothing, something the target is not holding, or a strike naming an item', () => {
    const records = settled()
    const declare = (aim: object) => act(records, { type: 'declare', actor: HERO, by: player, aim })
    expect(() => declare({ ...disarm(ROY, 'darts'), targetItemId: undefined })).toThrow("Choose what to knock out of Roy's hands.")
    expect(() => declare(disarm(ROY, 'sock'))).toThrow('Roy is not holding that any more. Choose again.')
    expect(() => declare({ targetKey: ROY, weaponItemId: 'knife', attackId: 'slash', defense: null, targetItemId: 'darts' })).toThrow('Only a Disarm names something the target holds.')
  })

  it('puts the exact stack on the Floor at Impact 1 or more, once, and takes it off the target sheet the target owner writes', () => {
    // Handle 60: 32 hits for Quality 3. Roy's Full Defense rolls under his Handle 50 + 10 = 60: 75 fails, taking off nothing.
    let records = act(wayneDisarmsRoy(), { type: 'roll', actor: HERO, by: player, aim: disarm(ROY, 'darts'), dice: [32] }).records
    expect(state(records).attack).toMatchObject({ step: 'defense', roll: { hit: true, quality: 3 } })
    records = act(records, { type: 'defend', actor: ROY, split: { amount: 0 }, dice: [75] }).records
    expect(state(records).attack).toMatchObject({ step: 'strength', net: 3, defense: { value: 60, success: false, removes: 0 } })
    expect(state(records).pendingActions).toEqual([{ combatantKey: HERO, action: 'strength' }])
    // Wayne's Strength 50: 21 adds 2. Roy resists with 30: adds 3. Impact 3 + 2 - 3 = 2.
    records = act(records, { type: 'strength', actor: HERO, by: player, dice: [21] }).records
    expect(state(records).attack).toMatchObject({ step: 'resist', maneuver: { attacker: { roll: 21, strength: 50, success: true, contribution: 2 } } })
    expect(state(records).pendingActions).toEqual([{ combatantKey: ROY, action: 'resist' }])
    expect(() => act(records, { type: 'resist', actor: ROY, by: player, dice: [30] })).toThrow()
    const { plan, records: done } = act(records, { type: 'resist', actor: ROY, dice: [30] })
    expect(plan.fight.state.attack).toMatchObject({ closed: true, outcome: 'succeeded', maneuver: { impact: 2, moved: { itemId: 'darts', name: 'Dart', qty: 3 }, result: 'Roy lost 3 × Dart to the Floor.' } })
    expect(plan.fight.state.floor.map((record) => [record.item.id, record.item.qty])).toEqual([['darts', 3]])
    expect(plan.sheets).toEqual([{ selection: { kind: 'npc', sheetId: 'roy' }, gear: expect.objectContaining({ items: [expect.objectContaining({ id: 'roy-knife' })] }) }])
    expect(plan.fight.state.combatants.find((entry) => entry.key === ROY)!.held!.map((entry) => entry.itemId)).toEqual(['roy-knife'])
    expect(plan.logs.map((log) => log.event)).toEqual(['Roy rolled Strength to resist.', 'Impact 2 = Quality 3 + 2 Strength − 3 resistance.', 'Disarmed: Roy lost 3 × Dart to the Floor.'])
    expect(heldIds(done, 'roy')).toEqual(['roy-knife'])
  })

  it('leaves everything where it was at Impact 0, with no counter-seize', () => {
    let records = act(wayneDisarmsRoy(), { type: 'roll', actor: HERO, by: player, aim: disarm(ROY, 'darts'), dice: [32] }).records
    records = act(records, { type: 'defend', actor: ROY, split: { amount: 0 }, dice: [75] }).records
    records = act(records, { type: 'strength', actor: HERO, by: player, dice: [21] }).records
    // Roy's 50 is exactly his Strength: it adds 5, and 3 + 2 - 5 is 0.
    const { plan } = act(records, { type: 'resist', actor: ROY, dice: [50] })
    expect(plan.fight.state.attack).toMatchObject({ outcome: 'failed', maneuver: { impact: 0, target: { contribution: 5 }, result: 'Roy keeps hold of the Dart.' } })
    expect(plan.fight.state.floor).toEqual([])
    expect(plan.sheets).toEqual([])
  })

  it('stops before Strength when Defense takes Quality to 0, and on a hit at Quality 0 with no Defense', () => {
    let records = act(wayneDisarmsRoy(), { type: 'roll', actor: HERO, by: player, aim: disarm(ROY, 'darts'), dice: [32] }).records
    const defended = act(records, { type: 'defend', actor: ROY, split: { amount: 0 }, dice: [25] })
    expect(defended.plan.fight.state.attack).toMatchObject({ closed: true, outcome: 'stopped', net: 0, defense: { success: true, removes: 3 }, maneuver: { result: "Roy's Defense took it to 0: stopped before Strength." } })
    expect(defended.plan.fight.state.attack!.maneuver!.attacker).toBeUndefined()
    records = declared(settled(), { aim: disarm(ROY, 'darts') }, { aim: stab(HERO) })
    // Roy goes first: his slash misses; then Wayne's Disarm hits Roy, who guards nobody, at Quality 0.
    records = act(act(records, { type: 'roll', actor: ROY, aim: stab(HERO), dice: [99] }).records, { type: 'continue' }).records
    const quality0 = act(records, { type: 'roll', actor: HERO, by: player, aim: disarm(ROY, 'darts'), dice: [5] })
    expect(quality0.plan.fight.state.attack).toMatchObject({ outcome: 'stopped', net: 0, roll: { hit: true, quality: 0 }, maneuver: { result: 'Quality 0: stopped before Strength.' } })
  })

  it('never takes a replacement: a named stack that left the hands before the commit leaves the new one alone', () => {
    let records = act(wayneDisarmsRoy(), { type: 'roll', actor: HERO, by: player, aim: disarm(ROY, 'darts'), dice: [32] }).records
    records = act(records, { type: 'defend', actor: ROY, split: { amount: 0 }, dice: [75] }).records
    records = act(records, { type: 'strength', actor: HERO, by: player, dice: [21] }).records
    const swapped = { ...records, sheets: records.sheets.map((sheet) => (sheet.sheetId === 'roy' ? roy([{ ...darts, id: 'other-darts' }, { ...knife, id: 'roy-knife' }]) : sheet)) }
    const { plan } = act(swapped, { type: 'resist', actor: ROY, dice: [5] })
    expect(plan.fight.state.attack).toMatchObject({ outcome: 'failed', maneuver: { result: "The Dart is no longer in Roy's hands: nothing was knocked loose." } })
    expect(plan.sheets).toEqual([])
    expect(plan.fight.state.floor).toEqual([])
  })

  it('is interrupted when the GM takes the target Out before the result commits: nothing moves and the rolls stay', () => {
    let records = act(wayneDisarmsRoy(), { type: 'roll', actor: HERO, by: player, aim: disarm(ROY, 'darts'), dice: [32] }).records
    records = act(records, { type: 'defend', actor: ROY, split: { amount: 0 }, dice: [75] }).records
    records = act(records, { type: 'strength', actor: HERO, by: player, dice: [21] }).records
    const { plan, records: out } = act(records, { type: 'takeOut', combatantKey: ROY })
    // An interrupted turn has no Results to hold: Wayne was the last attacker, so round 2 begins with it in view.
    expect(plan.fight.state).toMatchObject({ round: 2, phase: 'movement', attack: null, lastAttack: { closed: true, outcome: 'interrupted', roll: { roll: 32 }, maneuver: { attacker: { roll: 21 } } } })
    expect(plan.fight.state.pendingActions!.some((entry) => entry.action === 'resist')).toBe(false)
    expect(plan.sheets ?? []).toEqual([])
    expect(heldIds(out, 'roy')).toEqual(['darts', 'roy-knife'])
    expect(() => act(out, { type: 'resist', actor: ROY, dice: [5] })).toThrow()
  })

  it('lets an NPC disarm a player, whose own seat resists and writes their own sheet; the slower stab chooses again', () => {
    // Roy (faster) disarms Wayne's knife; Wayne had declared a stab with it.
    let records = declared(settled(), { aim: { targetKey: ROY, weaponItemId: 'knife', attackId: 'slash', defense: { against: ROY, amount: 20 } } }, { aim: disarm(HERO, 'knife') })
    records = act(records, { type: 'roll', actor: ROY, aim: disarm(HERO, 'knife'), dice: [41] }).records
    // Wayne's line against Roy: 20, and 25 fails it.
    records = act(records, { type: 'defend', actor: HERO, by: player, split: { amount: 0 }, dice: [25] }).records
    records = act(records, { type: 'strength', actor: ROY, dice: [40] }).records
    expect(() => act(records, { type: 'resist', actor: HERO, by: gm, dice: [99] })).not.toThrow()
    const { plan, records: done } = act(records, { type: 'resist', actor: HERO, by: player, dice: [99] })
    expect(plan.fight.state.attack).toMatchObject({ outcome: 'succeeded', maneuver: { impact: 4 + 4 - 0, moved: { itemId: 'knife', qty: 1 } } })
    expect(plan.sheets).toEqual([{ selection: { kind: 'character', sheetId: 'hero' }, gear: expect.anything() }])
    expect(heldIds(done, 'hero')).toEqual(['sock'])
    const turn = act(done, { type: 'continue' }).records
    expect(state(turn).attack).toMatchObject({ attackerKey: HERO, step: 'aim' })
    expect(() => act(turn, { type: 'roll', actor: HERO, by: player, aim: state(turn).attack!.aim, dice: [10] })).toThrow('Choose again.')
    expect(act(turn, { type: 'pass', actor: HERO, by: player }).plan.fight.state.lastAttack).toMatchObject({ attackerKey: HERO, outcome: 'passed' })
  })

  /** Roy (faster) disarms Wayne's declared knife; Wayne's turn opens on its aim step with the knife on the Floor. */
  function disarmedTurn(): CombatRecords {
    let records = declared(settled(), { aim: { targetKey: ROY, weaponItemId: 'knife', attackId: 'slash', defense: null } }, { aim: disarm(HERO, 'knife') })
    records = act(records, { type: 'roll', actor: ROY, aim: disarm(HERO, 'knife'), dice: [41] }).records
    records = act(records, { type: 'strength', actor: ROY, dice: [40] }).records
    records = act(records, { type: 'resist', actor: HERO, by: player, dice: [99] }).records
    return act(records, { type: 'continue' }).records
  }
  const punch = { targetKey: ROY, weaponItemId: 'fisticuffs', attackId: 'punch', defense: null }

  it('lets the disarmed fighter roll the use they chose again, keeping the declared split', () => {
    const turn = disarmedTurn()
    expect(state(turn).attack).toMatchObject({ attackerKey: HERO, step: 'aim' })
    // A split cannot be read from the knife on the Floor: nothing to repair until Wayne chooses again, and no refusal.
    expect(checkSplit(turn.fight!, HERO, turn, 'fight')).toEqual({ kind: 'fits' })
    const chosen = act(turn, { type: 'aim', actor: HERO, by: player, aim: punch }).records
    expect(state(chosen).attack).toMatchObject({ aim: { weaponItemId: 'fisticuffs', attackId: 'punch' }, frozen: { weaponName: 'Punch' } })
    const { plan } = act(chosen, { type: 'roll', actor: HERO, by: player, aim: punch, dice: [99] })
    expect(plan.fight.state.attack).toMatchObject({ attackerKey: HERO, outcome: 'miss', frozen: { weaponName: 'Punch', attack: 50 }, roll: { roll: 99, attackNumber: 50 } })
  })

  it('keeps Pick up, Pass and another weapon open after choosing again, until the roll', () => {
    const chosen = act(disarmedTurn(), { type: 'aim', actor: HERO, by: player, aim: punch }).records
    const picked = act(chosen, { type: 'floorPickup', actor: HERO, by: player, itemId: 'knife' })
    expect(picked.plan.fight.state.lastAttack).toMatchObject({ attackerKey: HERO, outcome: 'picked-up' })
    expect(heldIds(picked.records, 'hero')).toEqual(['sock', 'knife'])
    expect(act(chosen, { type: 'pass', actor: HERO, by: player }).plan.fight.state.lastAttack).toMatchObject({ attackerKey: HERO, outcome: 'passed' })
    const sock = { targetKey: ROY, weaponItemId: 'sock', attackId: 'swing', defense: null }
    expect(state(act(chosen, { type: 'aim', actor: HERO, by: player, aim: sock }).records).attack!.aim).toMatchObject({ weaponItemId: 'sock' })
  })

  it('keeps an NPC side out of the table\'s log card: only its part, with the dice in the GM\'s detail', () => {
    let records = declared(settled(), { aim: { targetKey: ROY, weaponItemId: 'knife', attackId: 'slash', defense: null } }, { aim: disarm(HERO, 'knife') })
    records = act(records, { type: 'roll', actor: ROY, aim: disarm(HERO, 'knife'), dice: [41] }).records
    const { plan } = act(records, { type: 'strength', actor: ROY, dice: [40] })
    const log = plan.logs[0]
    expect(log.roll).toEqual({ who: 'Roy', what: 'Strength', roll: '··', target: 'rolled by the GM', tone: 'neutral', result: 'Adds +4', secret: true })
    expect(log.detail!.roll).toMatchObject({ roll: '40', target: 'at or under 50', result: 'Adds 4' })
  })
})

describe('Way A Strength (A11)', () => {
  const die = (values: number[]) => { const queue = [...values]; return { die: () => queue.shift()!, id: () => '', generatedIds: [], rolls: [] } }
  const mode = (value: 'advantage' | 'disadvantage' | 'normal') => ({ mode: value, because: null })

  it('keeps the better success under Advantage and the worse under Disadvantage, adding the kept tens digit', () => {
    expect(rollContest(50, mode('advantage'), die([41, 78]), 's').contribution).toBe(4)
    expect(rollContest(50, mode('disadvantage'), die([41, 78]), 's').contribution).toBe(0)
    expect(rollContest(50, mode('advantage'), die([21, 49]), 's').contribution).toBe(4)
    expect(rollContest(50, mode('disadvantage'), die([21, 49]), 's').contribution).toBe(2)
  })

  it('succeeds exactly at Strength', () => {
    expect(rollContest(50, mode('normal'), die([50]), 's')).toMatchObject({ success: true, contribution: 5 })
    expect(rollContest(50, mode('normal'), die([51]), 's')).toMatchObject({ success: false, contribution: 0 })
  })
})

describe('what the table can read of an NPC maneuver (R6.2, A11)', () => {
  /** Roy (NPC) Disarms Wayne up to his own Strength roll, with Wayne's line rolled. */
  function royAtResist() {
    let records = declared(settled(), { aim: { targetKey: ROY, weaponItemId: 'knife', attackId: 'slash', defense: { against: ROY, amount: 20 } } }, { aim: disarm(HERO, 'knife') })
    records = act(records, { type: 'roll', actor: ROY, aim: disarm(HERO, 'knife'), dice: [41] }).records
    records = act(records, { type: 'defend', actor: HERO, by: player, split: { amount: 0 }, dice: [25] }).records
    return act(records, { type: 'strength', actor: ROY, dice: [40] }).records
  }
  let n = 0
  const mint = () => `cmd:secret:${n++}`

  it('keeps only what each NPC roll did, naming secrets the GM holds; the GM reads it back whole', () => {
    const full = state(royAtResist())
    const { shared, secrets } = concealCombatState(full, null, mint)
    const attack = shared.attack!
    expect(attack.roll).toEqual({ hit: true, critical: false, quality: 4, secret: expect.any(String) })
    expect(attack.frozen).toEqual(expect.objectContaining({ choice: expect.objectContaining({ maneuver: 'disarm' }), weaponName: 'Disarm', secret: expect.any(String) }))
    expect(attack.frozen).not.toHaveProperty('attack')
    expect(attack.maneuver!.attacker).toEqual({ success: true, contribution: 4, secret: expect.any(String) })
    // Wayne's own side is his: it stays whole on the table.
    expect(attack.defense).toMatchObject({ roll: 25, value: 20, success: false })
    const roy = shared.combatants.find((entry) => entry.key === ROY)!
    expect(roy.declaration).not.toHaveProperty('total')
    expect(roy.declaration!.frozen).not.toHaveProperty('attack')
    // Nothing of Roy's on the table spells his dice (41, 40), attack number (60), pool or Strength (50).
    expect(JSON.stringify([attack.roll, attack.frozen, attack.maneuver!.attacker, roy.declaration])).not.toMatch(/"(roll|attackNumber|strength|attack|total|handle|bonus|dice)":/)
    const back = revealCombatState(shared, secrets)
    expect(back.attack!.roll).toMatchObject(full.attack!.roll!)
    expect(back.attack!.frozen).toMatchObject(full.attack!.frozen!)
    expect(back.attack!.maneuver!.attacker).toMatchObject(full.attack!.maneuver!.attacker!)
    expect(back.combatants.find((entry) => entry.key === ROY)!.declaration).toMatchObject({ total: 60, frozen: { attack: 60 } })
  })

  it('lets a player plan on the shared state alone: Wayne resists and commits with the NPC numbers concealed', () => {
    const { shared } = concealCombatState(state(royAtResist()), null, mint)
    const records = { ...royAtResist(), fight: { ...royAtResist().fight!, state: shared } }
    const { plan } = act(records, { type: 'resist', actor: HERO, by: player, dice: [99] })
    expect(plan.fight.state.attack).toMatchObject({ outcome: 'succeeded', maneuver: { impact: 8, attacker: { contribution: 4 } } })
    // Passing a concealed record on keeps it concealed under the same secret.
    const again = concealCombatState(plan.fight.state, null, mint).shared
    expect(again.lastAttack ?? again.attack).toMatchObject({ roll: { secret: shared.attack!.roll!.secret } })
  })

  it('keeps a secret id across commands while its record is unchanged, so the GM\'s document is not rewritten', () => {
    const full = state(royAtResist())
    const first = concealCombatState(full, null, mint)
    const second = concealCombatState(revealCombatState(first.shared, first.secrets), first.secrets, mint)
    expect(second.shared).toEqual(first.shared)
    expect(secretsChanged(first.secrets, second.secrets)).toBe(false)
  })

  it('leaves an ordinary strike as the table has always seen it', () => {
    let records = declared(settled(), { aim: disarm(ROY, 'darts') }, { aim: stab(HERO) })
    records = act(records, { type: 'roll', actor: ROY, aim: stab(HERO), dice: [99] }).records
    const { shared, secrets } = concealCombatState(state(records), null, mint)
    expect(shared.attack!.roll).toMatchObject({ roll: 99 })
    expect(secrets.entries).toEqual({})
  })
})
