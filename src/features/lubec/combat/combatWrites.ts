import { serverTimestamp, type Firestore, type Transaction } from 'firebase/firestore'
import type { CombatEntropy } from './engine/commandEntropy'
import { concealCombatState, secretsChanged } from './engine/privacy'
import type { CombatAuthority, CombatCommand, CombatOutcome, CombatPlan, CombatSecrets } from './engine/types'
import { combatRef } from './combatReads'

const json = <T>(value: T): T => JSON.parse(JSON.stringify(value))

/** Who sent the command, and the GM's secrets it was planned with (null for a player, who never reads them). */
export type CombatWritePrivacy = { authority: CombatAuthority; secrets: CombatSecrets | null }

const NO_PRIVACY: CombatWritePrivacy = { authority: { userId: '', isGm: false }, secrets: null }

/**
 * No reads below this boundary. State is always written whole; receipts and logs are immutable.
 * An NPC's maneuver numbers never reach a document the table reads (R6.2): the shared state names its
 * secrets, which the GM's own document holds; a log entry's fuller detail goes to the GM's own log; and a
 * command that rolled or froze an NPC's private numbers keeps its receipt, seed included, in the GM's receipts.
 */
export function writeCombatPlan(db: Firestore, tx: Transaction, command: CombatCommand, plan: CombatPlan, entropy: CombatEntropy, privacy: CombatWritePrivacy = NO_PRIVACY): CombatOutcome {
  const fightId = command.envelope.fightId
  const logIds = plan.logs.map((_, ordinal) => entropy.id('log', ordinal))
  let minted = 0
  const concealed = concealCombatState(plan.fight.state, privacy.secrets, () => `${command.envelope.id}:secret:${minted++}`)
  // The state names the rolls it was rolled in, so no viewer shows it before their cards have revealed them.
  const state = json({ ...concealed.shared, revealRolls: logIds.filter((_, ordinal) => plan.logs[ordinal].roll) })
  writeFight(db, tx, command, plan, state)
  const gm = privacy.authority.isGm
  const changed = gm && secretsChanged(privacy.secrets, concealed.secrets)
  if (changed) tx.set(combatRef(db, command, 'combats', fightId, 'gmState', 'current'), { entries: json(concealed.secrets.entries) })
  if (plan.control !== undefined) tx.set(combatRef(db, command, 'combatControl', 'current'), { activeFightId: plan.control })
  writeItems(db, tx, command, plan)
  writeLogs(db, tx, command, plan, logIds, gm)
  const outcome: CombatOutcome = { ok: true, fightId, generatedIds: generatedIdsOf(plan, entropy, fightId), rolls: entropy.rolls }
  const secret = changed || gmDetailed(gm, plan)
  tx.set(combatRef(db, command, 'combats', fightId, secret ? 'gmReceipts' : 'commands', command.envelope.id), { command: json(command), outcome, at: serverTimestamp() })
  return outcome
}

/** Whether the GM's command logged a private roll, whose receipt must stay with the GM. */
const gmDetailed = (gm: boolean, plan: CombatPlan): boolean => gm && plan.logs.some((log) => log.detail)

/** Start creates the document; later commands replace `state` whole, so no stale nested key survives a merge. */
function writeFight(db: Firestore, tx: Transaction, command: CombatCommand, plan: CombatPlan, state: unknown): void {
  const fight = combatRef(db, command, 'combats', command.envelope.fightId)
  if (command.payload.type === 'start') tx.set(fight, { ...json(plan.fight), state, updatedAt: serverTimestamp() })
  else tx.update(fight, { state, status: plan.fight.status, updatedAt: serverTimestamp() })
}

/** The GM's Items the plan places or takes away. */
function writeItems(db: Firestore, tx: Transaction, command: CombatCommand, plan: CombatPlan): void {
  plan.items.forEach(({ id, value }) => {
    const ref = combatRef(db, command, 'gmItems', id)
    if (value === null) tx.delete(ref)
    else tx.set(ref, { ...json(value), updatedAt: serverTimestamp() })
  })
}

/** Each log line for the table, and beside it the GM's whole record of a private roll when the GM wrote it. */
function writeLogs(db: Firestore, tx: Transaction, command: CombatCommand, plan: CombatPlan, logIds: string[], gm: boolean): void {
  const fightId = command.envelope.fightId
  plan.logs.forEach(({ detail, ...log }, ordinal) => {
    tx.set(combatRef(db, command, 'combats', fightId, 'log', logIds[ordinal]), { ...json(log), ordinal, at: serverTimestamp() })
    if (detail && gm) tx.set(combatRef(db, command, 'combats', fightId, 'gmLog', logIds[ordinal]), { ...json(detail), ordinal, at: serverTimestamp() })
  })
}

/** Every id this command minted or placed, for the client's journal. */
function generatedIdsOf(plan: CombatPlan, entropy: CombatEntropy, fightId: string): string[] {
  const placed = [fightId, plan.fight.state.stageInstanceId, ...plan.fight.state.floor.map((record) => record.item.id), ...plan.items.map((item) => item.id)]
  return [...new Set([...entropy.generatedIds, ...placed])]
}
