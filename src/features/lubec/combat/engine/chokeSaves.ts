import { landWoundLifetime } from '../../../ruleSets/lubec/woundLifetime'
import { LUBEC_CHOKE_GC4, LUBEC_CHOKE_PART, LUBEC_CHOKE_TABLE } from '../../../ruleSets/lubec/woundTables/choke'
import type { CombatWound } from '../woundTypes'
import { combatantOf, combatSheetOf } from './attackParty'
import { rollLanding, snapshotCheck, storedRow, withWoundSchedule } from './attackTableRow'
import type { CombatLog } from './combatFeedback'
import { calledSources } from './combatModes'
import type { CombatEntropy } from './commandEntropy'
import { requireLiveContext } from './context'
import { requireDue } from './declare'
import { valueBreakdownOf } from './rollBreakdown'
import type { CombatChokeSave, CombatHandler, CombatPair, CombatState } from './types'
import { checkLog } from './woundCheck'
import { chokeSource, landedChoke, withCards } from './chokeWounds'
import { lubecRollAmounts } from './woundLanding'

// GC4, choked past out (A23): a choke kept on through the end of the round after GC3 triggers the existing Critical
// countdown procedure once. The trigger is recorded at that round's end, apart from the pair, so a later Release
// cannot take it back; Bottom's controller then rolls the Body Save against Bottom's own sheet, as any landing Save is.

const GC4 = { table: LUBEC_CHOKE_TABLE, location: LUBEC_CHOKE_TABLE.locations[0], row: LUBEC_CHOKE_GC4 }

const nameIn = (state: CombatState, key: string) => state.combatants.find((entry) => entry.key === key)?.name ?? 'Someone'

/** At a round's end: every choke whose GC3 landed last round, still on, triggers GC4 once. */
export function withChokesEscalated(state: CombatState, entropy: CombatEntropy): { state: CombatState; logs: CombatLog[] } {
  const due = (state.pairs ?? []).filter((pair) => escalatesNow(pair, state.round))
  if (!due.length) return { state, logs: [] }
  const saves: CombatChokeSave[] = due.map((pair, index) => ({ id: entropy.id('choke-save', index), heldKey: pair.heldKey, holderKey: pair.holderKey, round: state.round }))
  const ids = new Set(due.map((pair) => pair.id))
  const pairs = state.pairs!.map((pair) => (ids.has(pair.id) ? markEscalated(pair, state.round) : pair))
  const logs = due.map((pair) => ({
    event: `${nameIn(state, pair.heldKey)} is still choked by ${nameIn(state, pair.holderKey)}, past out: ${LUBEC_CHOKE_GC4.name}. A Body Save decides whether a Death Save countdown starts.`,
    actor: pair.holderKey,
  }))
  return { state: { ...state, pairs, chokeSaves: [...(state.chokeSaves ?? []), ...saves] }, logs }
}

/** A choke that landed GC3 last round and has not yet gone past out. */
const escalatesNow = (pair: CombatPair, round: number): boolean => pair.choke?.landed === round - 1 && pair.choke.escalated === undefined

const markEscalated = (pair: CombatPair, round: number): CombatPair => ({ ...pair, choke: { ...pair.choke!, escalated: round } })

/** Whether a triggered GC4 Body Save still waits: the round it waits in cannot end. */
export const chokeSavesWaiting = (state: CombatState): boolean => (state.chokeSaves ?? []).length > 0

/** The GC4 Body Save waiting on this fighter, if any. */
export const chokeSaveOf = (state: CombatState, key: string): CombatChokeSave | null => (state.chokeSaves ?? []).find((entry) => entry.heldKey === key) ?? null

/** The Critical countdown GC4's failed Save starts, from the end of the round GC4 triggered in, with the Save's Stress. */
function countdownWound(state: CombatState, save: CombatChokeSave, checks: ReturnType<typeof rollLanding>, entropy: CombatEntropy) {
  const row = LUBEC_CHOKE_GC4
  const landed = landedChoke(row, checks)
  const { rolled, dice } = lubecRollAmounts(landed.outcome, entropy)
  const source = chokeSource(row, { dice, checks: checks.map(snapshotCheck), trauma: 0, stress: landed.stress, minimumStress: 0 })
  const cause = `Choke, held by ${nameIn(state, save.holderKey)} past out: ${row.severity} ${row.name}`
  const lifetime = landWoundLifetime({ outcome: landed.outcome, context: { source, cause, rolled }, at: { round: save.round, actionTaken: true } })
  const bottom = combatantOf(state, save.heldKey)
  const wound: CombatWound = {
    id: entropy.id('choke-save-wound', 0), target: { kind: bottom.kind, sheetId: bottom.sheetId }, originatingRound: save.round, effectiveRound: save.round,
    // GC4 charges no Trauma of its own: only the failed Save's Stress and the countdown.
    traumaDelta: 0, stressDelta: landed.stress, ...withCards(lifetime.cards),
  }
  return { wound, landing: lifetime.public!, rounds: countdownRounds(rolled) }
}

/** The rounds GC4's d4 countdown runs. */
const countdownRounds = (rolled: { timers?: { rounds: number }[] }): number => rolled.timers?.[0]?.rounds ?? 0

/** Bottom's controller rolls GC4's Body Save once: success stops the countdown, failure starts it with the usual Stress. */
const chokeSave: CombatHandler = (command, records, authority, entropy) => {
  const fight = requireLiveContext(command, records, authority)
  const { state } = fight
  const save = chokeSaveOf(state, command.envelope.actorKey ?? '')
  if (!save) throw new Error('There is no Body Save waiting.')
  const bottom = combatantOf(state, save.heldKey)
  const record = combatSheetOf(records, bottom)
  if (!record) throw new Error(`${bottom.name}'s sheet is not readable.`)
  requireDue(state, bottom, record)
  const row = storedRow(GC4, null)
  const checks = rollLanding(record, row, LUBEC_CHOKE_PART, command.envelope.fightId, state.round, entropy, calledSources(command.payload))
  const rolledLogs = checks.map((check) => checkLog(bottom, row, check, valueBreakdownOf(record, check.against, check.target, { fightId: command.envelope.fightId, round: state.round })))
  const waiting = (state.chokeSaves ?? []).filter((entry) => entry.id !== save.id)
  if (checks.every((check) => check.success)) {
    return { fight: { ...fight, state: { ...state, chokeSaves: waiting } }, items: [], logs: [...rolledLogs, { event: `${bottom.name}'s Body Save stops the Critical countdown.`, actor: bottom.key }] }
  }
  const { wound, landing, rounds } = countdownWound(state, save, checks, entropy)
  const next: CombatState = { ...state, chokeSaves: waiting, woundOutbox: [...state.woundOutbox, wound], ...withWoundSchedule(state, wound, landing) }
  const due = save.round + rounds
  return {
    fight: { ...fight, state: next }, items: [],
    logs: [...rolledLogs, { event: `${bottom.name}'s Body Save fails: +${wound.stressDelta} Stress, and a Death Save is due at the end of round ${due} (d4 ${rounds}).`, actor: bottom.key }],
  }
}

export const combatChokeSaveHandlers: Readonly<Record<string, CombatHandler>> = { chokeSave }
