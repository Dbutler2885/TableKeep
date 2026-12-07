import { parseLubecGear } from '../../../ruleSets/lubec/gear/gearRecord'
import { lubecCharacterSheet } from '../../../ruleSets/lubec/sheetFixtures'
import { LUBEC_MANEUVER_ID } from '../../fight/lubecFightRequest'
import { combatEntropy } from './commandEntropy'
import { planCombatCommand } from './lifecycle'
import type { CombatAim, CombatAuthority, CombatCommand, CombatPair, CombatPlan, CombatRecords, CombatSheet, CombatState } from './types'

// A three-fighter fight for the grappling suites: Wayne (a player's character)
// against two NPCs, Roy and Dale, with initiative scripted so Dale, then Roy,
// then Wayne act fastest first, and every die a command rolls scripted.

export const gm: CombatAuthority = { userId: 'gm', isGm: true }
export const player: CombatAuthority = { userId: 'player', isGm: false }
export const HERO = 'character:hero'
export const ROY = 'npc:roy'
export const DALE = 'npc:dale'

export const inHand = (id: string, name: string, slot: number, extra: Record<string, unknown> = {}) =>
  ({ id, kind: 'weapon', carrier: 'hands', slot, name, size: 1, qty: 1, weight: 'normal', note: '', mode: 'melee', impact: 1, wounds: ['blunt'], ...extra })
export const knife = inHand('knife', 'Knife', 1, { wounds: ['cut'], reach: 'short' })
export const sock = inHand('sock', 'Sock', 0)
export const bat = inHand('bat', 'Bat', 0, { reach: 'long' })

// A Working Kid's class adds 5: Handle 45 reads 50, Speed 51 reads 56, Strength 45 reads 50.
const base = { ...lubecCharacterSheet().base, Handle: 45, Speed: 51, Strength: 45 }

export const sheetOf = (sheetId: string, name: string, kind: 'character' | 'npc', items: Record<string, unknown>[] = [], skills: string[] = []): CombatSheet => ({
  kind, sheetId, name, ownerUserId: kind === 'npc' ? 'gm' : 'player', portraitPath: '', revision: 1,
  sheet: lubecCharacterSheet({ base, skills: { free: 'Athletics', picked: skills }, gear: parseLubecGear({ items }) }),
})

/** Before Start there is no fight state: the envelope binds to setup. */
const SETUP: Pick<CombatState, 'round' | 'phase' | 'stageInstanceId' | 'combatants'> = { round: 0, phase: 'setup', stageInstanceId: 'setup', combatants: [] }

function envelope(state: CombatState | null, actorKey: string | null, id: string) {
  const at = state ?? SETUP
  return { id, groupId: 'g', campaignId: 'c', fightId: 'fight', round: at.round, phase: at.phase, stageInstanceId: at.stageInstanceId, actorKey, interactionSequence: sequenceOf(at, actorKey) }
}

const sequenceOf = (state: Pick<CombatState, 'combatants'>, key: string | null): number => state.combatants.find((entry) => entry.key === key)?.interactionSequence ?? 0

export type Step = { type: string; actor?: string | null; by?: CombatAuthority; dice?: number[]; [key: string]: unknown }
let counter = 0

/** Plan one command with scripted dice and apply its fight and gear, as the transaction would. */
export function act(records: CombatRecords, { type, actor = null, by = gm, dice = [], ...payload }: Step): { plan: CombatPlan; records: CombatRecords } {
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

export const stateOf = (records: CombatRecords): CombatState => records.fight!.state

/**
 * Start, roll initiative (Dale 30, Roy 20, Wayne 10: Dale, Roy, Wayne fastest first) and settle round 1's Movement.
 * Any `others`, more of the player's characters, roll 5 and act last.
 */
export function settledFight(sheets: CombatSheet[], others: readonly string[] = []): CombatRecords {
  const start: CombatCommand = { envelope: envelope(null, null, 'start'), seed: 's', payload: { type: 'start', combatants: sheets.map(({ kind, sheetId }) => ({ kind, sheetId })), floor: [] } }
  let records: CombatRecords = { activeFightId: 'fight', fight: planCombatCommand(start, { activeFightId: null, fight: null, sheets, items: new Map() }, gm).fight, sheets, items: new Map() }
  records = act(records, { type: 'begin' }).records
  records = act(records, { type: 'npcInitiative', dice: [20, 30] }).records
  records = act(records, { type: 'initiative', actor: HERO, by: player, dice: [10] }).records
  for (const key of others) records = act(records, { type: 'initiative', actor: key, by: player, dice: [5] }).records
  const stay = { choice: 'stay', pickup: null }
  records = act(records, { type: 'move', actor: HERO, by: player, ...stay }).records
  for (const key of others) records = act(records, { type: 'move', actor: key, by: player, ...stay }).records
  records = act(records, { type: 'npcMovement', choices: { [ROY]: stay, [DALE]: stay } }).records
  return act(records, { type: 'settleMovement' }).records
}

/** Wayne declares (approved), then Roy, then Dale guards against Wayne. */
export function declaredRound(records: CombatRecords, wayne: object, roy: object): CombatRecords {
  let current = act(records, { type: 'declare', actor: HERO, by: player, ...wayne }).records
  current = act(current, { type: 'answerDeclaration', combatantKey: HERO, approve: true }).records
  current = act(current, { type: 'declare', actor: ROY, ...roy }).records
  return act(current, { type: 'declare', actor: DALE, full: true, against: HERO }).records
}

export const maneuver = (targetKey: string, attackId: string, defense: CombatAim['defense'] = null): CombatAim =>
  ({ targetKey, weaponItemId: LUBEC_MANEUVER_ID, attackId, defense })

/** A hold set straight into the fight, as a GM's start or an earlier round would leave it. */
export function withHold(records: CombatRecords, pair: Partial<CombatPair> & Pick<CombatPair, 'holderKey' | 'heldKey' | 'level' | 'row'>): CombatRecords {
  const full: CombatPair = { id: 'pair-1', kind: 'clinch', holderHands: ['left'], pinned: [], ...pair }
  return { ...records, fight: { ...records.fight!, state: { ...stateOf(records), pairs: [full] } } }
}

export const heldIds = (records: CombatRecords, sheetId: string) =>
  records.sheets.find((sheet) => sheet.sheetId === sheetId)!.sheet.gear.items.filter((item) => item.carrier === 'hands').map((item) => item.id)
