/**
 * A player's Clinch through the real transaction adapter and the real Firestore
 * rules (R4.1, R4.2, R5.2, A06, A22): the grip is the holder's own step, which
 * nobody else's account can take; a two-handed row's free drop moves the
 * holder's stack to the Floor and off their sheet in the same commit; a retried
 * grip replays from its receipt; and the hold is on the table for everyone.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, doc, getDoc, getDocs, setDoc, updateDoc, type Firestore } from 'firebase/firestore'
import { emulatorPort } from '../../../../vitest.emulatorEndpoint'
import { firestoreRules } from '../../../../vitest.firestoreRules'
import { lubecCharacterSheet } from '../../ruleSets/lubec/sheetFixtures'
import { LUBEC_MANEUVER_ID } from '../fight/lubecFightRequest'
import { commitCombatCommand, type CombatTransactionOptions } from './combatTransaction'
import { combatCommandJournal, createCombatCommand, type CombatJournalStorage } from './commandJournal'
import { combatEntropy } from './engine/commandEntropy'
import type { CombatCommand, CombatFight, CombatOutcome } from './engine/types'
import { drainCombatWounds } from './woundDelivery'

const scope = { groupId: 'grapple', campaignId: 'gym' }
const root = 'groups/grapple/campaigns/gym'
const FIGHT = 'fight-clinch'
const HERO = 'character:hero'
const ROY = 'npc:roy'
let env: RulesTestEnvironment
const as = (uid: string): Firestore => env.authenticatedContext(uid).firestore()
const ref = (db: Firestore, path: string) => doc(db, root, path)
const knife = { id: 'knife', kind: 'weapon', mode: 'melee', name: 'Knife', carrier: 'hands', slot: 0, size: 1, qty: 1, weight: 'normal', note: '', impact: 1, wounds: ['cut'] }
const sheet = (name: string, ownerUserId: string, items: object[] = []) => ({
  system: 'lubec', name, ownerUserId, creationStatus: 'active', schemaVersion: 1, sheetRevision: 2, schemaWrittenAt: new Date(123),
  lubec: lubecCharacterSheet({ base: { ...lubecCharacterSheet().base, Handle: 45, Strength: 45 }, skills: { free: 'Athletics', picked: [] }, gear: { items } as never }),
})

function storage(): CombatJournalStorage {
  const entries = new Map<string, string>()
  return { getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => { entries.set(key, value) }, removeItem: (key) => { entries.delete(key) }, key: (index) => [...entries.keys()][index] ?? null, get length() { return entries.size } }
}
const options = (userId: string): CombatTransactionOptions => ({ userId, journal: combatCommandJournal(storage(), userId) })
const readFight = async (db: Firestore) => (await getDoc(ref(db, `combats/${FIGHT}`))).data() as CombatFight

async function command(db: Firestore, id: string, actorKey: string | null, payload: CombatCommand['payload'], seed = 'seed'): Promise<CombatCommand> {
  const { state } = await readFight(db)
  const sequence = state.combatants.find((actor) => actor.key === actorKey)?.interactionSequence ?? 0
  return createCombatCommand({ ...scope, id, fightId: FIGHT, round: state.round, phase: state.phase, stageInstanceId: state.stageInstanceId, actorKey, interactionSequence: sequence }, payload, () => seed)
}
const commit = (db: Firestore, next: CombatCommand, userId: string): Promise<CombatOutcome> => commitCombatCommand(db, next, options(userId))
const act = async (uid: string, id: string, actorKey: string | null, payload: CombatCommand['payload']) =>
  commit(as(uid), await command(as(uid), id, actorKey, payload), uid)

/** The seed whose command-bound dice give each purpose's dice, in order, what `wants` asks of them. */
function seedWith(id: string, wants: Record<string, ((die: number) => boolean)[]>): string {
  for (let attempt = 0; ; attempt++) {
    const text = `seed-${attempt}`
    const probe = combatEntropy({ envelope: { id } as CombatCommand['envelope'], seed: text, payload: { type: 'probe' } })
    if (Object.entries(wants).every(([purpose, dice]) => dice.every((want) => want(probe.die(purpose, 100))))) return text
  }
}

/** Commit a command whose dice the seed decides. */
async function seeded(uid: string, id: string, actorKey: string | null, payload: CombatCommand['payload'], wants: Record<string, ((die: number) => boolean)[]>) {
  const plain = await command(as(uid), id, actorKey, payload)
  const next = { ...plain, seed: seedWith(id, wants) }
  return { next, outcome: await commit(as(uid), next, uid) }
}

const clinch = { targetKey: ROY, weaponItemId: LUBEC_MANEUVER_ID, attackId: 'clinch', defense: null }
const between = (low: number, high: number) => (die: number) => die >= low && die <= high

/** Round 1 (or `round`) with Wayne fastest: Roy guards against him with Full Defense (or declares `royAim`), Wayne declares `aim`, and Wayne's turn opens. */
async function toWayneTurn(aim: object = clinch, royAim: object | null = null, round = 1) {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore()
    const { state } = (await getDoc(ref(db, `combats/${FIGHT}`))).data() as CombatFight
    const order = [HERO, ROY]
    await updateDoc(ref(db, `combats/${FIGHT}`), { state: { ...state, round, phase: 'movement', stageInstanceId: 'movement-1', order, movementComplete: false, pendingActions: order.map((combatantKey) => ({ combatantKey, action: 'movement' })) } })
  })
  const stay = { choice: 'stay', pickup: null }
  expect(await act('player', 'move-hero', HERO, { type: 'move', ...stay })).toMatchObject({ ok: true })
  expect(await act('gm', 'npcs', null, { type: 'npcMovement', choices: { [ROY]: stay } })).toMatchObject({ ok: true })
  expect(await act('gm', 'settle', null, { type: 'settleMovement' })).toMatchObject({ ok: true })
  expect(await act('gm', 'd-roy', ROY, royAim ? { type: 'declare', aim: royAim } : { type: 'declare', full: true, against: HERO })).toMatchObject({ ok: true })
  expect(await act('player', 'd-hero', HERO, { type: 'declare', aim })).toMatchObject({ ok: true })
  expect(await act('gm', 'a-hero', null, { type: 'answerDeclaration', combatantKey: HERO, approve: true })).toMatchObject({ ok: true })
  expect((await readFight(as('player'))).state.attack).toMatchObject({ attackerKey: HERO, step: 'aim' })
}

/** Wayne's one-handed grab lands at Quality 5, Roy's guard fails, Wayne adds Strength and Roy's resistance adds nothing: the grip is Wayne's. */
async function toGrip() {
  await toWayneTurn()
  // Disadvantage, with the knife in one hand: both Handle dice between 50 and 60 read Quality 5.
  expect((await seeded('player', 'roll-hero', HERO, { type: 'roll', aim: clinch }, { attack: [between(50, 59), between(50, 59)] })).outcome).toMatchObject({ ok: true })
  expect((await seeded('gm', 'defend-roy', ROY, { type: 'defend', split: { amount: 0 } }, { defense: [between(90, 100)] })).outcome).toMatchObject({ ok: true })
  expect((await seeded('player', 'strength-hero', HERO, { type: 'strength' }, { 'maneuver-strength': [between(20, 29)] })).outcome).toMatchObject({ ok: true })
  expect((await seeded('gm', 'resist-roy', ROY, { type: 'resist' }, { 'maneuver-resist': [between(90, 100)] })).outcome).toMatchObject({ ok: true })
  const { state } = await readFight(as('player'))
  expect(state.attack).toMatchObject({ step: 'grip', maneuver: { impact: 7, grip: { level: 7, holderKey: HERO, mode: 'new' } } })
  expect(state.pendingActions).toEqual([{ combatantKey: HERO, action: 'grip' }])
}

const handsOf = async (uid: string) =>
  ((await getDoc(ref(as(uid), 'characters/hero'))).data()!.lubec.gear.items as { id: string; carrier: string }[]).filter((item) => item.carrier === 'hands').map((item) => item.id)

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: process.env.GCLOUD_PROJECT ?? 'homeboyshouse-dev', firestore: { host: '127.0.0.1', port: emulatorPort('FIRESTORE_EMULATOR_HOST', 8080), rules: firestoreRules() } })
})
afterAll(async () => env.cleanup())
beforeEach(async () => {
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore()
    for (const [uid, role] of [['gm', 'admin'], ['player', 'member']]) await setDoc(doc(db, 'groups/grapple/members', uid), { userId: uid, role, status: 'active' })
    await setDoc(ref(db, ''), { system: 'lubec', gmUserId: 'gm' })
    await setDoc(ref(db, 'characters/hero'), sheet('Wayne', 'player', [knife]))
    await setDoc(ref(db, 'npcSheets/roy'), sheet('Roy', 'gm'))
    await setDoc(ref(db, 'npcs/roy'), { name: 'Roy Carver', portraitPath: '' })
  })
  const start = createCombatCommand({ ...scope, id: 'start', fightId: FIGHT, round: 0, phase: 'setup', stageInstanceId: 'setup', actorKey: null, interactionSequence: 0 },
    { type: 'start', combatants: [{ kind: 'character', sheetId: 'hero' }, { kind: 'npc', sheetId: 'roy' }], floor: [] }, () => 'seed')
  expect(await commit(as('gm'), start, 'gm')).toMatchObject({ ok: true })
})

describe('a player\'s Clinch, gripped through the transaction', () => {
  it('keeps the grip Wayne\'s own: nobody else\'s account can take it, and a two-handed row needs the knife dropped', async () => {
    await toGrip()
    expect(await act('player', 'grip-roy', ROY, { type: 'grip', row: 'C1' })).toEqual({ ok: false, reason: 'That combatant belongs to someone else.' })
    expect(await act('player', 'grip-keep', HERO, { type: 'grip', row: 'C4' })).toEqual({ ok: false, reason: 'The hands changed. Choose the grip again.' })
    expect((await readFight(as('player'))).state.pairs ?? []).toEqual([])
    expect(await handsOf('player')).toEqual(['knife'])
  })

  it('drops the knife to the Floor and off Wayne\'s sheet in the grip\'s own commit, once, and puts the hold on the table', async () => {
    await toGrip()
    const grip = await command(as('player'), 'grip-hero', HERO, { type: 'grip', row: 'C4', drop: ['knife'] })
    const first = await commit(as('player'), grip, 'player')
    expect(first).toMatchObject({ ok: true })
    expect(await commit(as('player'), grip, 'player')).toEqual(first)
    const { state } = await readFight(as('player'))
    expect(state.pairs).toEqual([{ id: expect.any(String), kind: 'clinch', holderKey: HERO, heldKey: ROY, level: 7, row: 'C4', holderHands: expect.arrayContaining(['left', 'right']), pinned: ['left', 'right'] }])
    expect(state.floor.map((record) => record.item.id)).toEqual(['knife'])
    expect(await handsOf('player')).toEqual([])
    expect((await readFight(as('gm'))).state.pairs).toEqual(state.pairs)
  })
})

describe('the GM\'s Release / Adjust Hold, through the transaction (R1.3, A15)', () => {
  it('corrects only the current hold, once, and a captured correction of the hold it replaced cannot touch the replacement', async () => {
    await toGrip()
    expect(await act('player', 'grip-hero', HERO, { type: 'grip', row: 'C4', drop: ['knife'] })).toMatchObject({ ok: true })
    const held = (await readFight(as('gm'))).state.pairs![0]
    expect(await act('player', 'fix-player', null, { type: 'adjustHold', pairId: held.id, level: 2, row: 'C1' })).toMatchObject({ ok: false })
    // Two corrections made from the same view of the hold: the first replaces it, so the second is stale.
    const first = await command(as('gm'), 'fix-1', null, { type: 'adjustHold', pairId: held.id, level: 2, row: 'C1' })
    const captured = await command(as('gm'), 'fix-2', null, { type: 'adjustHold', pairId: held.id, release: true })
    const done = await commit(as('gm'), first, 'gm')
    expect(done).toMatchObject({ ok: true })
    const replacement = (await readFight(as('player'))).state.pairs!
    expect(replacement).toEqual([expect.objectContaining({ holderKey: HERO, heldKey: ROY, level: 2, row: 'C1', pinned: [] })])
    expect(replacement[0].id).not.toBe(held.id)
    expect(await commit(as('gm'), captured, 'gm')).toEqual({ ok: false, reason: 'That hold has changed. Look at it again.' })
    // The correction replayed returns its first outcome and applies nothing more.
    expect(await commit(as('gm'), first, 'gm')).toEqual(done)
    expect((await readFight(as('gm'))).state.pairs).toEqual(replacement)
    // Released by the GM against the replacement's own id: the hold is gone for everyone.
    expect(await act('gm', 'fix-3', null, { type: 'adjustHold', pairId: replacement[0].id, release: true })).toMatchObject({ ok: true })
    expect((await readFight(as('player'))).state.pairs).toEqual([])
  })
})

describe('a player\'s Trip / Throw, through the transaction (R4.3, A02, A03)', () => {
  const trip = { targetKey: ROY, weaponItemId: LUBEC_MANEUVER_ID, attackId: 'tripThrow', defense: null }
  const punch = { targetKey: HERO, weaponItemId: 'fisticuffs', attackId: 'punch', defense: null }

  it('lands S1 on Roy before his turn: he is down, unheld, keeps his Action, and his punch at standing Wayne becomes Choose Again', async () => {
    await toWayneTurn(trip, punch)
    // Quality 1, no Defense line from Roy, Wayne's Strength adds nothing and Roy resists nothing at Advantage: Impact 1, S1.
    expect((await seeded('player', 'roll-hero', HERO, { type: 'roll', aim: trip }, { attack: [between(10, 19), between(10, 19)] })).outcome).toMatchObject({ ok: true })
    expect((await seeded('player', 'strength-hero', HERO, { type: 'strength' }, { 'maneuver-strength': [between(90, 100)] })).outcome).toMatchObject({ ok: true })
    const resist = await command(as('gm'), 'resist-roy', ROY, { type: 'resist' })
    const thrown = await commit(as('gm'), { ...resist, seed: seedWith('resist-roy', { 'maneuver-resist': [between(90, 100), between(90, 100)] }) }, 'gm')
    expect(thrown).toMatchObject({ ok: true })
    const landed = (await readFight(as('player'))).state
    expect(landed.lastAttack ?? landed.attack).toMatchObject({ outcome: 'wounded', maneuver: { impact: 1, slam: { row: 'S1', adjusted: 1 } }, row: { name: 'Taken down' } })
    expect(landed.pairs ?? []).toEqual([])
    // The GM moves on from the result; Roy's turn is next, but the takedown reaches his sheet first.
    expect(await act('gm', 'continue', null, { type: 'continue' })).toMatchObject({ ok: true })
    expect(await act('gm', 'roll-roy-early', ROY, { type: 'roll', aim: punch })).toEqual({ ok: false, reason: 'Waiting for wounds to reach the sheet' })
    await drainCombatWounds(as('gm'), { ...scope, fightId: FIGHT }, 'gm')
    const effects = (await getDoc(ref(as('gm'), 'npcSheets/roy'))).data()!.lubec.effects as { part: string }[]
    expect(effects.map((effect) => effect.part)).toEqual(['Taken down'])
    // The GM's table republishes what the sheet now says: Roy is down for every seat.
    expect(await act('gm', 'refresh', null, { type: 'refresh' })).toMatchObject({ ok: true })
    expect((await readFight(as('player'))).state.combatants.find((entry) => entry.key === ROY)).toMatchObject({ prone: true })
    // Down, Roy's punch no longer reaches Wayne, standing: the turn is his to choose again, and Pass is open.
    expect(await act('gm', 'roll-roy', ROY, { type: 'roll', aim: punch })).toMatchObject({ ok: false, reason: 'Roy Carver is on the ground: only a ranged attack reaches Wayne, who is standing. Choose again.' })
    expect(await act('gm', 'pass-roy', ROY, { type: 'pass' })).toMatchObject({ ok: true })
    const after = (await readFight(as('player'))).state
    expect(after.lastAttack ?? after.attack).toMatchObject({ attackerKey: ROY, outcome: 'passed' })
    expect(after.combatants.find((entry) => entry.key === HERO)!.prone).toBeUndefined()
  })
})

describe('a player\'s Tackle, through the transaction (R4.3, A02, A03)', () => {
  const tackle = { targetKey: ROY, weaponItemId: LUBEC_MANEUVER_ID, attackId: 'tackle', defense: null }
  const punch = { targetKey: HERO, weaponItemId: 'fisticuffs', attackId: 'punch', defense: null }

  it('takes Roy down under Wayne with one number for the Slam and the hold, lands S3 on Roy\'s sheet before his turn, and replays the grip from its receipt', async () => {
    await toWayneTurn(tackle, punch)
    // A fresh grab with the knife in one hand: Disadvantage, both dice reading Quality 1. Roy has no Defense line;
    // Wayne's Strength adds 2 and Roy resists nothing: raw 3, no armor, S3 Winded and Ground 3.
    const rolled = await seeded('player', 'roll-hero', HERO, { type: 'roll', aim: tackle }, { attack: [between(10, 19), between(10, 19)] })
    expect(rolled.outcome).toMatchObject({ ok: true })
    expect((await readFight(as('player'))).state.attack!.roll).toMatchObject({ mode: 'disadvantage', because: expect.stringContaining('Grabbing with one free hand') })
    expect((await seeded('player', 'strength-hero', HERO, { type: 'strength' }, { 'maneuver-strength': [between(20, 29)] })).outcome).toMatchObject({ ok: true })
    expect((await seeded('gm', 'resist-roy', ROY, { type: 'resist' }, { 'maneuver-resist': [between(90, 100)] })).outcome).toMatchObject({ ok: true })
    const gripping = (await readFight(as('player'))).state
    expect(gripping.attack).toMatchObject({ step: 'grip', maneuver: { impact: 3, slam: { adjusted: 3, row: 'S3' }, grip: { level: 3, holderKey: HERO, mode: 'new', kind: 'ground' } } })
    expect(gripping.woundOutbox).toEqual([])
    // The grip is Wayne's own; Mounted traps Roy's right arm and keeps the knife in Wayne's hand.
    const mounted = await command(as('player'), 'grip-hero', HERO, { type: 'grip', row: 'G2', pin: 'right', drop: [] })
    const first = await commit(as('player'), mounted, 'player')
    expect(first).toMatchObject({ ok: true })
    expect(await commit(as('player'), mounted, 'player')).toEqual(first)
    for (const uid of ['player', 'gm']) {
      const { state } = await readFight(as(uid))
      expect(state.pairs).toEqual([expect.objectContaining({ kind: 'ground', holderKey: HERO, heldKey: ROY, level: 3, row: 'G2', pinned: ['right'] })])
      expect(state.combatants.find((entry) => entry.key === HERO)).toMatchObject({ grounded: true })
      expect(state.lastAttack ?? state.attack).toMatchObject({ outcome: 'wounded', row: { name: 'Winded' }, maneuver: { result: 'Wayne tackled Roy Carver: Ground 3 · Mounted (right arm trapped).' } })
    }
    expect(await handsOf('player')).toEqual(['knife'])
    // Roy's turn waits for the Slam to reach his sheet; then he is down, pinned, and strikes from underneath.
    expect(await act('gm', 'continue', null, { type: 'continue' })).toMatchObject({ ok: true })
    expect(await act('gm', 'roll-roy-early', ROY, { type: 'roll', aim: punch })).toEqual({ ok: false, reason: 'Waiting for wounds to reach the sheet' })
    await drainCombatWounds(as('gm'), { ...scope, fightId: FIGHT }, 'gm')
    const effects = (await getDoc(ref(as('gm'), 'npcSheets/roy'))).data()!.lubec.effects as { part: string }[]
    expect(effects.map((effect) => effect.part)).toEqual(['Taken down', 'Winded'])
    expect(await act('gm', 'refresh', null, { type: 'refresh' })).toMatchObject({ ok: true })
    expect((await readFight(as('player'))).state.combatants.find((entry) => entry.key === ROY)).toMatchObject({ prone: true })
    expect((await seeded('gm', 'roll-roy', ROY, { type: 'roll', aim: punch }, { attack: [between(90, 98), between(90, 98)] })).outcome).toMatchObject({ ok: true })
    const after = (await readFight(as('player'))).state
    expect(after.attack).toMatchObject({ attackerKey: ROY, roll: { mode: 'disadvantage', because: expect.stringContaining('Attacking from underneath') } })
  })
})

describe('Ground holds, through the transaction (R4.4, R4.5, the choke countdown, A02, A21)', () => {
  const pin = { targetKey: ROY, weaponItemId: LUBEC_MANEUVER_ID, attackId: 'pinMount', defense: null }
  const down = { id: 'down', name: 'Knocked down', cause: 'Sweep', steps: [{ modifiers: [], labels: [], until: 'combat-end', restrictions: [{ kind: 'down' }] }] }

  /** Roy is knocked down on his sheet, and the GM's table publishes it. */
  async function royDown() {
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(ref(context.firestore(), 'npcSheets/roy'), { 'lubec.effects': [down] })
    })
    expect(await act('gm', 'refresh-down', null, { type: 'refresh' })).toMatchObject({ ok: true })
  }

  it('lets Wayne pin Roy, who is down, keeps the grip Wayne\'s own, and puts both on the ground with no Stand for either', async () => {
    await royDown()
    await toWayneTurn(pin)
    // One free hand and Pin / Mount's Advantage cancel: one die, Quality 5. Roy's guard fails; Wayne's Strength adds 2;
    // Roy resists at Disadvantage and adds nothing: Impact 7, no Slam.
    expect((await seeded('player', 'roll-hero', HERO, { type: 'roll', aim: pin }, { attack: [between(50, 59)] })).outcome).toMatchObject({ ok: true })
    expect((await seeded('gm', 'defend-roy', ROY, { type: 'defend', split: { amount: 0 } }, { defense: [between(90, 100)] })).outcome).toMatchObject({ ok: true })
    expect((await seeded('player', 'strength-hero', HERO, { type: 'strength' }, { 'maneuver-strength': [between(20, 29)] })).outcome).toMatchObject({ ok: true })
    expect((await seeded('gm', 'resist-roy', ROY, { type: 'resist' }, { 'maneuver-resist': [between(90, 100), between(90, 100)] })).outcome).toMatchObject({ ok: true })
    const gripping = (await readFight(as('gm'))).state
    expect(gripping.attack).toMatchObject({ step: 'grip', maneuver: { impact: 7, grip: { level: 7, holderKey: HERO, mode: 'new', kind: 'ground' } } })
    expect(gripping.attack!.maneuver!.slam).toBeUndefined()
    // Wayne takes Mounted, trapping Roy's left arm, which takes no hand.
    const mounted = { type: 'grip', row: 'G2', pin: 'left', drop: [] }
    expect(await act('player', 'grip-hero', HERO, mounted)).toMatchObject({ ok: true })
    for (const uid of ['player', 'gm']) {
      const { state } = await readFight(as(uid))
      expect(state.pairs).toEqual([expect.objectContaining({ kind: 'ground', holderKey: HERO, heldKey: ROY, level: 4, row: 'G2', holderHands: [], pinned: ['left'] })])
      expect(state.combatants.find((entry) => entry.key === HERO)).toMatchObject({ grounded: true })
    }
    // The knife stays in Wayne's hand: Mounted takes no hand.
    expect(await handsOf('player')).toEqual(['knife'])
    // Round 2: neither can Stand while the hold lasts.
    expect(await act('gm', 'continue', null, { type: 'continue' })).toMatchObject({ ok: true })
    expect((await readFight(as('player'))).state).toMatchObject({ round: 2, phase: 'movement' })
    expect(await act('player', 'stand-hero', HERO, { type: 'move', choice: 'stand', pickup: null })).toMatchObject({ ok: false, reason: 'Wayne is on top of Roy Carver: Release or let them escape to get up.' })
    expect(await act('gm', 'stand-roy', null, { type: 'npcMovement', choices: { [ROY]: { choice: 'stand', pickup: null } } })).toMatchObject({ ok: false, reason: 'Roy Carver is pinned under Wayne: no Movement until free.' })
  })

  it('lands GC3 on Roy\'s sheet once as the round ends, with the hold still on and Roy unconscious under it', async () => {
    await royDown()
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      const { state } = (await getDoc(ref(db, `combats/${FIGHT}`))).data() as CombatFight
      const choke = { id: 'pair-choke', kind: 'ground', holderKey: HERO, heldKey: ROY, level: 6, row: 'G4', holderHands: ['left', 'right'], pinned: [], choke: { started: 0, due: 1, roll: 1 } }
      const combatants = state.combatants.map((entry) => (entry.key === HERO ? { ...entry, grounded: true } : entry))
      await updateDoc(ref(db, `combats/${FIGHT}`), { 'state.pairs': [choke], 'state.combatants': combatants })
      // Both of Wayne's hands are on the choke: the knife waits on his belt.
      await updateDoc(ref(db, 'characters/hero'), { 'lubec.gear.items': [] })
    })
    await toWayneTurn({ targetKey: ROY, weaponItemId: LUBEC_MANEUVER_ID, attackId: 'tighten', defense: null }, { targetKey: HERO, weaponItemId: LUBEC_MANEUVER_ID, attackId: 'breakFree', defense: null })
    // Wayne's Tighten misses, and so does Roy's Break Free: the round ends with the choke still on.
    const tighten = { targetKey: ROY, weaponItemId: LUBEC_MANEUVER_ID, attackId: 'tighten', defense: null }
    expect((await seeded('player', 'roll-hero', HERO, { type: 'roll', aim: tighten }, { attack: [between(90, 99)] })).outcome).toMatchObject({ ok: true })
    expect(await act('gm', 'continue-hero', null, { type: 'continue' })).toMatchObject({ ok: true })
    const missed = await seeded('gm', 'roll-roy', ROY, { type: 'roll', aim: { targetKey: HERO, weaponItemId: LUBEC_MANEUVER_ID, attackId: 'breakFree', defense: null } }, { attack: [between(90, 99)] })
    expect(missed.outcome).toMatchObject({ ok: true })
    expect(await act('gm', 'continue', null, { type: 'continue' })).toMatchObject({ ok: true })
    const ended = (await readFight(as('player'))).state
    expect(ended.round).toBe(2)
    expect(ended.pairs).toEqual([expect.objectContaining({ id: 'pair-choke', choke: { started: 0, due: 1, roll: 1, landed: 1 } })])
    expect(ended.combatants.find((entry) => entry.key === ROY)).toMatchObject({ unconscious: true })
    await drainCombatWounds(as('gm'), { ...scope, fightId: FIGHT }, 'gm')
    const roy = (await getDoc(ref(as('gm'), 'npcSheets/roy'))).data()!.lubec
    expect((roy.effects as { name: string }[]).map((effect) => effect.name).sort()).toEqual(['Knocked down', 'Knocked unconscious'])
    // Serious, +1 Trauma, and the 1d5 Minimum Stress on top of the starting 2.
    expect(roy.counters.trauma).toBe(1)
    expect(roy.counters.minimumStress).toBeGreaterThan(2)
    // Reloaded, the choke has landed once and does not land again.
    expect(await act('gm', 'refresh-after', null, { type: 'refresh' })).toMatchObject({ ok: true })
    expect((await readFight(as('gm'))).state.woundOutbox).toEqual([])
  })
})

describe('GC4, choked past out, through the transaction (A23)', () => {
  const breakFree = { targetKey: ROY, weaponItemId: LUBEC_MANEUVER_ID, attackId: 'breakFree', defense: null }

  /** Roy has kept a choke on Wayne since GC3 landed at the end of round 1; Wayne's Break Free misses in round 2 and the round ends. */
  async function pastOut() {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      const { state } = (await getDoc(ref(db, `combats/${FIGHT}`))).data() as CombatFight
      const choke = { id: 'pair-choke', kind: 'ground', holderKey: ROY, heldKey: HERO, level: 6, row: 'G4', holderHands: ['left', 'right'], pinned: [], choke: { started: 0, due: 1, roll: 1, landed: 1 } }
      const combatants = state.combatants.map((entry) => (entry.key === HERO || entry.key === ROY ? { ...entry, grounded: true } : entry))
      await updateDoc(ref(db, `combats/${FIGHT}`), { 'state.pairs': [choke], 'state.combatants': combatants })
    })
    await toWayneTurn(breakFree, null, 2)
    expect((await seeded('player', 'roll-hero', HERO, { type: 'roll', aim: breakFree }, { attack: [between(90, 99)] })).outcome).toMatchObject({ ok: true })
    expect(await act('gm', 'continue', null, { type: 'continue' })).toMatchObject({ ok: true })
  }

  it('triggers one Body Save for both seats; the fight cannot close over it, and the player\'s failed Save, replayed once, lands Stress and one countdown from round 2', async () => {
    await pastOut()
    for (const uid of ['player', 'gm']) {
      const { state } = await readFight(as(uid))
      expect(state).toMatchObject({ round: 3, phase: 'movement', chokeSaves: [{ heldKey: HERO, holderKey: ROY, round: 2 }] })
      expect(state.pairs).toEqual([expect.objectContaining({ id: 'pair-choke', choke: expect.objectContaining({ landed: 1, escalated: 2 }) })])
    }
    expect(await act('gm', 'close', null, { type: 'close' })).toEqual({ ok: false, reason: "Wayne's Body Save for the choke comes first." })
    // Roy's account has no Save to roll: it is Wayne's.
    expect(await act('gm', 'save-roy', ROY, { type: 'chokeSave' })).toEqual({ ok: false, reason: 'There is no Body Save waiting.' })
    const before = (await getDoc(ref(as('player'), 'characters/hero'))).data()!.lubec.counters
    const { next, outcome } = await seeded('player', 'save-hero', HERO, { type: 'chokeSave' }, { check: [between(95, 100)] })
    expect(outcome).toMatchObject({ ok: true })
    expect(await commit(as('player'), structuredClone(next), 'player')).toEqual(outcome)
    const { state } = await readFight(as('player'))
    expect(state.chokeSaves).toEqual([])
    const countdown = state.countdowns!.find((entry) => entry.key === HERO)!
    expect(countdown).toMatchObject({ kind: 'critical' })
    expect(countdown.dueRound - 2).toBeGreaterThanOrEqual(1)
    expect(countdown.dueRound - 2).toBeLessThanOrEqual(4)
    await drainCombatWounds(as('gm'), { ...scope, fightId: FIGHT }, 'gm')
    const wayne = (await getDoc(ref(as('player'), 'characters/hero'))).data()!.lubec
    expect(wayne.counters.trauma).toBe(before.trauma)
    expect(wayne.counters.stress).toBe(before.stress + 1)
    const card = (wayne.effects as { name: string; countdown?: { rounds: number }; combatOrigin?: { originatingRound: number } }[]).find((effect) => effect.name === 'Choked past out')!
    expect(card.combatOrigin).toMatchObject({ originatingRound: 2 })
    expect(2 + card.countdown!.rounds).toBe(countdown.dueRound)
    // The GM's Release after the Save ends the hold, not the countdown.
    expect(await act('gm', 'release', null, { type: 'adjustHold', pairId: 'pair-choke', release: true })).toMatchObject({ ok: true })
    expect((await readFight(as('gm'))).state.countdowns).toEqual(state.countdowns)
  })

  it('lets the GM roll the Save for an absent player, and a Save that succeeds starts no countdown and charges nothing', async () => {
    await pastOut()
    const before = (await getDoc(ref(as('player'), 'characters/hero'))).data()!.lubec.counters
    expect((await seeded('gm', 'save-for-hero', HERO, { type: 'chokeSave' }, { check: [between(1, 5)] })).outcome).toMatchObject({ ok: true })
    const { state } = await readFight(as('player'))
    expect(state.chokeSaves).toEqual([])
    expect(state.countdowns ?? []).toEqual([])
    expect(state.woundOutbox).toEqual([])
    expect((await getDoc(ref(as('player'), 'characters/hero'))).data()!.lubec.counters).toEqual(before)
  })
})

describe('starting in a hold, a granted grapple, and End, through the transaction (R5.3, R5.4, R7.2, A14)', () => {
  const choke = { type: 'startHold', holderKey: ROY, heldKey: HERO, kind: 'ground', level: 6, row: 'G4' }
  const gmDropped = async () => (await getDocs(collection(as('gm'), root, 'gmItems'))).docs.filter((entry) => entry.data().status === 'dropped').map((entry) => entry.id).sort()
  const sameState = async () => {
    const [gm, player] = [(await readFight(as('gm'))).state, (await readFight(as('player'))).state]
    expect(player.pairs).toEqual(gm.pairs)
    return gm
  }

  it('starts Roy choking Wayne before initiative: the GM\'s alone, replayed once, on the table for both, and gone with End', async () => {
    expect(await act('player', 'start-hold-player', null, choke)).toMatchObject({ ok: false })
    const start = await command(as('gm'), 'start-hold', null, choke)
    const first = await commit(as('gm'), start, 'gm')
    expect(first).toMatchObject({ ok: true })
    expect(await commit(as('gm'), structuredClone(start), 'gm')).toEqual(first)
    const state = await sameState()
    expect(state.pairs).toEqual([expect.objectContaining({ kind: 'ground', holderKey: ROY, heldKey: HERO, level: 6, row: 'G4', holderHands: ['left', 'right'], choke: expect.objectContaining({ started: 0 }) })])
    expect(state.combatants.filter((entry) => entry.grounded).map((entry) => entry.key).sort()).toEqual([HERO, ROY])
    // Wayne is already held: a second start is refused, and the hold rides into initiative.
    expect(await act('gm', 'start-again', null, { ...choke, holderKey: HERO, heldKey: ROY })).toEqual({ ok: false, reason: 'Wayne is already in a hold.' })
    expect(await act('gm', 'begin', null, { type: 'begin' })).toMatchObject({ ok: true })
    expect((await sameState()).pairs).toHaveLength(1)
    expect(await act('gm', 'start-late', null, choke)).toEqual({ ok: false, reason: 'A fight starts in a hold only before initiative.' })
    expect(await act('gm', 'end', null, { type: 'end' })).toMatchObject({ ok: true })
    expect(await readFight(as('player'))).toMatchObject({ status: 'ended', state: { pairs: [] } })
  })

  it('finishes a granted Clinch before initiative, drops the knife to the Floor, and End exports exactly that; the next fight starts unheld', async () => {
    expect(await act('gm', 'grant', null, { type: 'grant', combatantKey: HERO })).toMatchObject({ ok: true })
    expect(await act('player', 'aim-hero', HERO, { type: 'aim', aim: clinch })).toMatchObject({ ok: true })
    expect((await seeded('player', 'roll-hero', HERO, { type: 'roll', aim: clinch }, { attack: [between(50, 59), between(50, 59)] })).outcome).toMatchObject({ ok: true })
    // Roy, who declared nothing, defends on the spot.
    expect((await readFight(as('gm'))).state.attack).toMatchObject({ step: 'defense', attackerKey: HERO })
    expect((await seeded('gm', 'defend-roy', ROY, { type: 'defend', split: { amount: 0 } }, { defense: [between(90, 100)] })).outcome).toMatchObject({ ok: true })
    expect((await seeded('player', 'strength-hero', HERO, { type: 'strength' }, { 'maneuver-strength': [between(20, 29)] })).outcome).toMatchObject({ ok: true })
    expect((await seeded('gm', 'resist-roy', ROY, { type: 'resist' }, { 'maneuver-resist': [between(90, 100)] })).outcome).toMatchObject({ ok: true })
    expect(await act('gm', 'begin-early', null, { type: 'begin' })).toMatchObject({ ok: false })
    expect(await act('gm', 'start-hold-mid', null, { ...choke, holderKey: ROY, heldKey: HERO })).toEqual({ ok: false, reason: 'Finish the granted attack first.' })
    expect(await act('player', 'grip-hero', HERO, { type: 'grip', row: 'C4', drop: ['knife'] })).toMatchObject({ ok: true })
    const state = await sameState()
    expect(state).toMatchObject({ round: 0, phase: 'before-initiative', attack: { closed: true, outcome: 'succeeded' } })
    expect(state.pairs).toEqual([expect.objectContaining({ kind: 'clinch', holderKey: HERO, heldKey: ROY, level: 7, row: 'C4' })])
    expect(state.floor.map((record) => record.item.id)).toEqual(['knife'])
    expect(await act('gm', 'end', null, { type: 'end' })).toMatchObject({ ok: true })
    expect(await gmDropped()).toEqual(['knife'])
    expect(await readFight(as('player'))).toMatchObject({ status: 'ended', state: { pairs: [], floor: [] } })
    expect(await act('gm', 'end-again', null, { type: 'end' })).toMatchObject({ ok: false })
    expect(await gmDropped()).toEqual(['knife'])
    // A second fight is its own session: nobody held, nobody down from the first.
    const next = createCombatCommand({ ...scope, id: 'start-2', fightId: 'fight-2', round: 0, phase: 'setup', stageInstanceId: 'setup', actorKey: null, interactionSequence: 0 },
      { type: 'start', combatants: [{ kind: 'character', sheetId: 'hero' }, { kind: 'npc', sheetId: 'roy' }], floor: [] }, () => 'seed')
    expect(await commit(as('gm'), next, 'gm')).toMatchObject({ ok: true })
    const second = ((await getDoc(ref(as('player'), 'combats/fight-2'))).data() as CombatFight).state
    expect(second.pairs ?? []).toEqual([])
    expect(second.combatants.some((entry) => entry.grounded)).toBe(false)
  })
})
