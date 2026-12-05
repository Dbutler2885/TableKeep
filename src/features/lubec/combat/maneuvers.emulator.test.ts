/**
 * An NPC's Disarm through the real transaction adapter and the real Firestore
 * rules (R6.2, A11): the table's fight state, log and receipts never hold the
 * NPC's numbers, dice or seed; the GM's own documents do, and no player can
 * read them; a player's command plans on the shared state and keeps the GM's
 * secrets; the GM's retried command replays from the GM's own receipt.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { initializeTestEnvironment, assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, doc, getDoc, getDocs, setDoc, updateDoc, type Firestore } from 'firebase/firestore'
import { emulatorPort } from '../../../../vitest.emulatorEndpoint'
import { firestoreRules } from '../../../../vitest.firestoreRules'
import { lubecCharacterSheet } from '../../ruleSets/lubec/sheetFixtures'
import { LUBEC_MANEUVER_ID } from '../fight/lubecFightRequest'
import { commitCombatCommand, type CombatTransactionOptions } from './combatTransaction'
import { combatCommandJournal, createCombatCommand, type CombatJournalStorage } from './commandJournal'
import { combatEntropy } from './engine/commandEntropy'
import { revealCombatState } from './engine/privacy'
import type { CombatCommand, CombatFight, CombatOutcome, CombatSecrets, CombatState } from './engine/types'

const scope = { groupId: 'grapple', campaignId: 'gym' }
const root = 'groups/grapple/campaigns/gym'
const FIGHT = 'fight-grapple'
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

/** The seed whose command-bound dice give each purpose's first die what `wants` asks of it. */
function seedWith(id: string, wants: Record<string, (die: number) => boolean>): string {
  for (let attempt = 0; ; attempt++) {
    const text = `seed-${attempt}`
    const probe = combatEntropy({ envelope: { id } as CombatCommand['envelope'], seed: text, payload: { type: 'probe' } })
    if (Object.entries(wants).every(([purpose, want]) => want(probe.die(purpose, 100)))) return text
  }
}

const disarm = { targetKey: HERO, weaponItemId: LUBEC_MANEUVER_ID, attackId: 'disarm', targetItemId: 'knife', defense: null }

/** Round 1 with Roy fastest: Wayne declares Full Defense against Roy, Roy declares a Disarm of Wayne's knife, and Roy's turn opens. */
async function toRoyTurn() {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore()
    const { state } = (await getDoc(ref(db, `combats/${FIGHT}`))).data() as CombatFight
    const order = [ROY, HERO]
    await updateDoc(ref(db, `combats/${FIGHT}`), { state: { ...state, round: 1, phase: 'movement', stageInstanceId: 'movement-1', order, movementComplete: false, pendingActions: order.map((combatantKey) => ({ combatantKey, action: 'movement' })) } })
  })
  const stay = { choice: 'stay', pickup: null }
  expect(await act('player', 'move-hero', HERO, { type: 'move', ...stay })).toMatchObject({ ok: true })
  expect(await act('gm', 'npcs', null, { type: 'npcMovement', choices: { [ROY]: stay } })).toMatchObject({ ok: true })
  expect(await act('gm', 'settle', null, { type: 'settleMovement' })).toMatchObject({ ok: true })
  expect(await act('player', 'd-hero', HERO, { type: 'declare', full: true, against: ROY })).toMatchObject({ ok: true })
  expect(await act('gm', 'a-hero', null, { type: 'answerDeclaration', combatantKey: HERO, approve: true })).toMatchObject({ ok: true })
  expect(await act('gm', 'd-roy', ROY, { type: 'declare', aim: disarm })).toMatchObject({ ok: true })
  expect((await readFight(as('player'))).state.attack).toMatchObject({ attackerKey: ROY, step: 'aim' })
}

/** The GM rolls Roy's Disarm with a die that hits Wayne's Full Defense hard enough to reach Strength. */
async function royRolls() {
  const plain = await command(as('gm'), 'roll-roy', ROY, { type: 'roll', aim: disarm })
  const rolled = { ...plain, seed: seedWith('roll-roy', { attack: (die) => die <= 15 }) }
  expect(await commit(as('gm'), rolled, 'gm')).toMatchObject({ ok: true })
  return rolled
}

const secretsOf = async () => (await getDoc(ref(as('gm'), `combats/${FIGHT}/gmState/current`))).data() as CombatSecrets
const fullState = async (): Promise<CombatState> => revealCombatState((await readFight(as('gm'))).state, await secretsOf())
/** Every number-like field the table can read of Roy's side of the attack. */
const royNumbers = (state: CombatState) => JSON.stringify([state.attack?.roll, state.attack?.frozen, state.attack?.maneuver?.attacker, state.combatants.find((entry) => entry.key === ROY)?.declaration])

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

describe('an NPC Disarm, as the table and the GM read it', () => {
  it('shows the table what Roy declared and rolled but none of his numbers, dice or seed; the GM reads them whole', async () => {
    await toRoyTurn()
    const declared = (await readFight(as('player'))).state.combatants.find((entry) => entry.key === ROY)!.declaration!
    expect(declared).toMatchObject({ aim: { attackId: 'disarm', targetItemId: 'knife' }, secret: expect.any(String) })
    expect(declared).not.toHaveProperty('total')
    const log = (await getDocs(collection(as('player'), root, 'combats', FIGHT, 'log'))).docs.map((entry) => entry.data().event as string)
    expect(log).toContain('Roy Carver declared: Disarm at Wayne, no Defense.')
    expect(log.join('\n')).not.toMatch(/ATK \d/)

    await royRolls()
    const table = (await readFight(as('player'))).state
    expect(table.attack).toMatchObject({ step: 'defense', roll: { hit: true, secret: expect.any(String) } })
    expect(royNumbers(table)).not.toMatch(/"(roll|attackNumber|strength|attack|total|handle|bonus|dice)":/)
    // The roll's own receipt, seed included, is the GM's: the table's receipts never saw this command.
    expect((await getDoc(ref(as('player'), `combats/${FIGHT}/commands/roll-roy`))).exists()).toBe(false)
    expect((await getDoc(ref(as('gm'), `combats/${FIGHT}/gmReceipts/roll-roy`))).data()).toMatchObject({ command: { seed: expect.stringMatching(/^seed-/) } })
    const card = (await getDocs(collection(as('player'), root, 'combats', FIGHT, 'log'))).docs.map((entry) => entry.data()).find((entry) => entry.roll?.secret)!
    expect(card.roll).toMatchObject({ who: 'Roy Carver', roll: '··', target: 'rolled by the GM', secret: true })
    const full = await fullState()
    expect(full.attack).toMatchObject({ roll: { hit: true, roll: expect.any(Number), attackNumber: expect.any(Number) }, frozen: { attack: expect.any(Number) } })
    expect(full.combatants.find((entry) => entry.key === ROY)!.declaration).toMatchObject({ total: expect.any(Number) })
  })

  it('lets no player read or write the GM\'s secrets, the GM\'s log or the GM\'s receipts', async () => {
    await toRoyTurn()
    await royRolls()
    const player = as('player')
    const gmLogIds = (await getDocs(collection(as('gm'), root, 'combats', FIGHT, 'gmLog'))).docs.map((entry) => entry.id)
    expect(gmLogIds.length).toBeGreaterThan(0)
    await assertFails(getDoc(ref(player, `combats/${FIGHT}/gmState/current`)))
    await assertFails(getDocs(collection(player, root, 'combats', FIGHT, 'gmLog')))
    await assertFails(getDoc(ref(player, `combats/${FIGHT}/gmLog/${gmLogIds[0]}`)))
    await assertFails(getDoc(ref(player, `combats/${FIGHT}/gmReceipts/roll-roy`)))
    await assertFails(setDoc(ref(player, `combats/${FIGHT}/gmState/current`), { entries: {} }))
    await assertFails(setDoc(ref(player, `combats/${FIGHT}/gmReceipts/forged`), { command: {}, outcome: {} }))
    await assertSucceeds(getDoc(ref(as('gm'), `combats/${FIGHT}/gmState/current`)))
  })

  it('lets Wayne defend on the shared state alone, keeps the GM\'s secrets through his command, and replays the GM\'s retried roll', async () => {
    await toRoyTurn()
    const rolled = await royRolls()
    const before = await secretsOf()
    const fresh = await fullState()
    expect(await commit(as('gm'), rolled, 'gm')).toEqual(await commit(as('gm'), rolled, 'gm'))
    expect((await readFight(as('gm'))).state.attack).toMatchObject({ step: 'defense' })
    expect(await act('player', 'roy-defends', ROY, { type: 'defend', split: { amount: 0 } })).toEqual({ ok: false, reason: 'That combatant belongs to someone else.' })
    expect(await act('player', 'defend-hero', HERO, { type: 'defend', split: { amount: 0 } })).toMatchObject({ ok: true })
    // Wayne's command could not read the GM's secrets and did not need to: they are as the roll left them.
    expect(await secretsOf()).toEqual(before)
    const after = await fullState()
    expect(after.attack!.roll).toEqual(fresh.attack!.roll)
    expect(after.attack!.frozen).toEqual(fresh.attack!.frozen)
    // Wayne's own Defense is his, and stays on the table whole.
    expect((await readFight(as('player'))).state.attack!.defense).toMatchObject({ roll: expect.any(Number), value: expect.any(Number) })
  })
})
