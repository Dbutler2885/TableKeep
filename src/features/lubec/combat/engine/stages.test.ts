import { describe, expect, it } from 'vitest'
import { lubecCharacterSheet } from '../../../ruleSets/lubec/sheetFixtures'
import { publicCombatant } from './inputs'
import { combatEntropy } from './commandEntropy'
import { withDeclareRequests, combatAttackers, RAN } from './declare'
import { withMovementRequests } from './movement'
import { lostStageWords, stoppedDeclarationLogs, withLostStages } from './stages'
import { declaredRound, gm, HERO, ROY, settledFight, sheetOf } from './grappleFixtures'
import { planCombatCommand } from './lifecycle'
import type { CombatCommand, CombatHandler, CombatState } from './types'

const key = 'character:hero'
const command = { envelope: { id: 'x' }, seed: 's' } as CombatCommand
const state = (attacked: string[] = []): CombatState => ({
  round: 3, phase: 'attack', stageInstanceId: 's', attacked, order: [key], floor: [], attack: null,
  woundOutbox: [], woundAcknowledgements: [], combatants: [publicCombatant({ kind: 'character', sheetId: 'hero', name: 'Hero', ownerUserId: 'p', portraitPath: '', sheet: lubecCharacterSheet() })],
})

describe('stage loss in the fight', () => {
  it('unions overlapping losses and stops remaining Defense without changing the recorded roll', () => {
    const current = state()
    current.combatants[0].declaration = { ...RAN, ran: false, full: true, lines: [{ against: 'npc:foe', amount: 40 }], defenseRolled: true }
    const rolled = { id: 'done', closed: true, defense: { roll: 20 } }
    current.lastAttack = rolled as CombatState['lastAttack']
    const loss = { movement: [4], action: [3] }
    const after = withLostStages(withLostStages(current, key, loss, 'Dazed'), key, loss, 'Dazed')
    expect(after.lost?.[key]).toEqual({ ...loss, reason: 'Dazed' })
    expect(after.combatants[0].declaration).toMatchObject({ stopped: true, lost: true, defenseRolled: true })
    expect(after.lastAttack).toBe(rolled)
    expect(combatAttackers(after)).toEqual([])
  })

  it('automatically fills lost Movement and Action without asking or approval', () => {
    const current = withLostStages({ ...state(), phase: 'movement', round: 4 }, key, { movement: [4], action: [4] }, 'Dazed')
    const moved = withMovementRequests(current)
    expect(moved).toMatchObject({ pendingActions: [], movementComplete: true, combatants: [{ movement: { choice: 'stay', lost: true } }] })
    const declared = withDeclareRequests({ ...moved, phase: 'declare' }, combatEntropy(command)).state
    expect(declared).toMatchObject({ phase: 'attack', pendingActions: [], combatants: [{ declaration: { stopped: true, lost: true, lines: [] } }] })
    expect(combatAttackers(declared)).toEqual([])
    expect(JSON.parse(JSON.stringify(declared)).lost).toEqual(declared.lost)
  })
})

it.each(['comatose', 'dead'] as const)('skips Movement, Action and Defense for %s without Out or changing completed rolls', (condition) => {
  const current = { ...state(), phase: 'movement' }
  current.combatants[0].condition = condition
  const moved = withMovementRequests(current)
  expect(moved).toMatchObject({ pendingActions: [], movementComplete: true, combatants: [{ condition, outReason: null, movement: { lost: true } }] })
  const declared = withDeclareRequests({ ...moved, phase: 'declare' }, combatEntropy(command)).state
  expect(declared.combatants[0].declaration).toMatchObject({ stopped: true, lines: [] })
  expect(combatAttackers(declared)).toEqual([])
  expect(lostStageWords(declared, key)).toEqual([`Unresolved stages lost - ${condition === 'dead' ? 'Dead' : 'Comatose'}`])
})

describe('saying a loss that stops a standing declaration', () => {
  /** Hero has declared Full Defense against a foe; a wound that knocks them down this round takes it. */
  const guarding = (attacked: string[] = []): CombatState => {
    const current = state(attacked)
    current.combatants[0].declaration = { ...RAN, ran: false, full: true, lines: [{ against: 'npc:foe', amount: 50 }] }
    return current
  }
  const knocked = (before: CombatState) => withLostStages(before, key, { movement: [], action: [3] }, 'Knocked down', 'Knocked down')

  it('tells the table the Action and Defense are gone, and why', () => {
    const before = guarding()
    expect(stoppedDeclarationLogs(before, knocked(before))).toEqual([{ event: "Hero loses this round's Action and Defense: Knocked down.", actor: key }])
  })

  it('names only the Defense once the attack is made, and the bare reason when no wound is named', () => {
    const before = guarding([key])
    expect(stoppedDeclarationLogs(before, knocked(before))[0].event).toBe('Hero loses any Defense left this round: Knocked down.')
    expect(stoppedDeclarationLogs(before, withLostStages(before, key, { movement: [], action: [3] }, 'Dazed'))[0].event).toBe('Hero loses any Defense left this round: Dazed.')
  })

  it('says nothing for a declaration already stopped, a loss in a later round, a new round, or a fight just begun', () => {
    const before = guarding()
    const stopped = knocked(before)
    expect(stoppedDeclarationLogs(stopped, knocked(stopped))).toEqual([])
    expect(stoppedDeclarationLogs(before, withLostStages(before, key, { movement: [], action: [4] }, 'Rocked'))).toEqual([])
    expect(stoppedDeclarationLogs(before, { ...knocked(before), round: 4 })).toEqual([])
    expect(stoppedDeclarationLogs(null, knocked(before))).toEqual([])
  })
})

describe('a command whose wound stops a declaration', () => {
  it('adds the line to the command\'s own log, before the round moves on', () => {
    // Wayne guards against Roy with Full Defense while Roy is still to punch; a wound landed in this command knocks him down.
    const records = declaredRound(settledFight([sheetOf('hero', 'Wayne', 'character'), sheetOf('roy', 'Roy', 'npc'), sheetOf('dale', 'Dale', 'npc')]), { full: true, against: ROY }, { aim: { targetKey: HERO, weaponItemId: 'fisticuffs', attackId: 'punch', defense: null } })
    const fight = records.fight!
    const knock: CombatHandler = () => ({ fight: { ...fight, state: withLostStages(fight.state, HERO, { movement: [], action: [fight.state.round] }, 'Knocked down', 'Knocked down') }, items: [], logs: [{ event: 'It hits Wayne\'s head.', actor: ROY }] })
    const command = { envelope: { ...{ id: 'k', groupId: 'g', campaignId: 'c', fightId: 'fight' }, round: fight.state.round, phase: fight.state.phase, stageInstanceId: fight.state.stageInstanceId, actorKey: null, interactionSequence: 0 }, seed: 's', payload: { type: 'knock' } } as CombatCommand
    const plan = planCombatCommand(command, records, gm, { knock })
    expect(plan.logs.map((log) => log.event).slice(0, 2)).toEqual(["It hits Wayne's head.", "Wayne loses this round's Action and Defense: Knocked down."])
  })
})
