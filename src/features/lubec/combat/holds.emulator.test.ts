/**
 * A player's Clinch through the real transaction adapter and the real Firestore
 * rules (R4.1, R4.2, R5.2, A06, A22): the grip is the holder's own step, which
 * nobody else's account can take; a two-handed row's free drop moves the
 * holder's stack to the Floor and off their sheet in the same commit; a retried
 * grip replays from its receipt; and the hold is on the table for everyone.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { doc, getDoc, setDoc, updateDoc, type Firestore } from 'firebase/firestore'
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

/** Round 1 with Wayne fastest: Roy guards against him with Full Defense (or declares `royAim`), Wayne declares `aim`, and Wayne's turn opens. */
async function toWayneTurn(aim: object = clinch, royAim: object | null = null) {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore()
    const { state } = (await getDoc(ref(db, `combats/${FIGHT}`))).data() as CombatFight
    const order = [HERO, ROY]
    await updateDoc(ref(db, `combats/${FIGHT}`), { state: { ...state, round: 1, phase: 'movement', stageInstanceId: 'movement-1', order, movementComplete: false, pendingActions: order.map((combatantKey) => ({ combatantKey, action: 'movement' })) } })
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
