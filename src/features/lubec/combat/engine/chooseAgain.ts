import { lubecPlaceDetached, lubecTakeDetached } from '../../../ruleSets/lubec/gear/detachedItems'
import { lubecNoHandWhy } from '../../../ruleSets/lubec/gear/placement'
import { lubecFightAttack } from '../../fight/lubecFightWeapons'
import { closeAttack } from './attackFlow'
import { attackAt, attackRepair, combatantOf, combatSheetOf } from './attackParty'
import { requireLiveContext } from './context'
import { isRoundAttack } from './roundAttacks'
import { combatHands, type CombatInputRound } from './inputModifiers'
import { combatantPosture, postureRefusal } from './posture'
import { disarmItemGone } from './maneuvers'
import { combatFighterHands, holdHandLimits, holdRefusal } from './pairs'
import { combatantKey } from './inputs'
import type { CombatAim, CombatAttack, CombatCommand, CombatFight, CombatHandler, CombatPlan, CombatRecords, CombatSheet, CombatState } from './types'

/** The weapon and its use are still in a usable hand. Whether this attacker may kick was settled when the attack was aimed. */
/** With `state`, a hand the fighter's hold takes counts as out of use too. */
export const weaponInHand = (record: CombatSheet, aim: Pick<CombatAim, 'weaponItemId' | 'attackId'>, context: CombatInputRound | null = null, state: CombatState | null = null): boolean =>
  Boolean(lubecFightAttack(record.sheet.gear, aim.weaponItemId, true, aim.attackId, state ? combatFighterHands(state, combatantKey(record), record.sheet, context) : combatHands(record.sheet, context)))

/** Why the declared attack no longer works from where the fighters are now, or null when it still does. */
export function declaredPostureRefusal(state: CombatState, attack: CombatAttack, records: Pick<CombatRecords, 'sheets'>, context: CombatInputRound | null): string | null {
  const attacker = combatantOf(state, attack.attackerKey)
  const target = combatantOf(state, attack.aim!.targetKey)
  const read = { activeFightId: null, fight: null, items: new Map(), ...records }
  return postureRefusal(
    { name: attacker.name, posture: combatantPosture(read, attacker, context) },
    { name: target.name, posture: combatantPosture(read, target, context) },
    attack.frozen!.choice,
  ) ?? declaredHoldRefusal(state, attack, records.sheets[0] ?? null, context)
}

/**
 * Why a hold made since Declare, or one that has ended, takes the declared action off the attacker's menu: being
 * clinched, a pinned weapon arm, a hold to Tighten or Break Free that is gone. Null while it is still legal (R1.2).
 */
function declaredHoldRefusal(state: CombatState, attack: CombatAttack, record: CombatSheet | null, context: CombatInputRound | null): string | null {
  const attacker = combatantOf(state, attack.attackerKey)
  const item = record?.sheet.gear.items.find((entry) => entry.id === attack.aim!.weaponItemId) ?? null
  const refusal = holdRefusal(state, attacker, attack.aim!, attack.frozen!.choice, item)
  if (refusal || !record) return refusal
  // In hand, but in a hand the hold now takes.
  if (!weaponInHand(record, attack.aim!, context) || weaponInHand(record, attack.aim!, context, state)) return null
  const why = holdHandLimits(state, attacker.key).map((limit) => limit.why)[0]
  return `The ${attack.frozen!.weaponName} is in a hand the hold takes: ${why}.`
}

/**
 * The round attack as it was declared. Choosing again changes the open attack's aim, but what has gone is always judged
 * against the declaration, so a fighter who picked another use can still change it, pick up, or pass until they roll.
 */
export function declaredAttack(state: CombatState, attack: CombatAttack): CombatAttack {
  const declaration = combatantOf(state, attack.attackerKey).declaration
  if (!isRoundAttack(state, attack) || !declaration?.aim || !declaration.frozen) return attack
  return { ...attack, aim: declaration.aim, frozen: declaration.frozen }
}

/** What has gone since Declare: the target Out, the weapon out of hand or out of use, or the position the attack needed. */
export function goneSinceDeclare(state: CombatState, attack: CombatAttack, record: CombatSheet, context: CombatInputRound | null = null) {
  const declared = declaredAttack(state, attack)
  return {
    target: combatantOf(state, declared.aim!.targetKey).outReason !== null,
    weapon: !weaponInHand(record, declared.aim!) || disarmItemGone(state, declared.aim!),
    position: declaredPostureRefusal(state, declared, { sheets: [record] }, context),
  }
}

const changedWeapon = (before: CombatAim, after: CombatAim): boolean =>
  before.weaponItemId !== after.weaponItemId || before.attackId !== after.attackId || before.targetItemId !== after.targetItemId

/**
 * Before the Roll a round's attacker chooses again only what has gone; the declared split stays.
 * A changed position (knocked down, or the target now standing) reopens the whole choice.
 */
export function requireChooseAgain(state: CombatState, attack: CombatAttack, record: CombatSheet, next: CombatAim, context: CombatInputRound | null = null) {
  const gone = goneSinceDeclare(state, attack, record, context)
  if (gone.position) return
  const declared = declaredAttack(state, attack).aim!
  if (next.targetKey !== declared.targetKey && !gone.target) throw new Error('Your declared target is still in the fight.')
  if (changedWeapon(declared, next) && !gone.weapon) throw new Error('Your declared weapon is still in hand.')
}

/** The open round attack on its aim step, and the attacker's sheet, ready for a choose-again act. */
function chooseAgainContext(command: CombatCommand, records: CombatRecords, authority: Parameters<CombatHandler>[2]) {
  const fight = requireLiveContext(command, records, authority)
  const attack = attackAt(fight.state, command, 'aim')
  if (!isRoundAttack(fight.state, attack)) throw new Error('Choosing again is for a declared attack.')
  const attacker = combatantOf(fight.state, attack.attackerKey)
  const record = combatSheetOf(records, attacker)
  const repair = attackRepair(attacker, record)
  if (repair) throw new Error(repair)
  return { fight, attack, attacker, record: record!, gone: goneSinceDeclare(fight.state, attack, record!, { fightId: command.envelope.fightId, round: fight.state.round }) }
}

/** The turn is used: the attacker's interaction moves on and the attack closes without a roll. */
function usedTurn(fight: CombatFight, attack: CombatAttack, outcome: 'passed' | 'picked-up', state: Partial<CombatState> = {}): CombatFight {
  const combatants = fight.state.combatants.map((entry) => (entry.key === attack.attackerKey ? { ...entry, interactionSequence: entry.interactionSequence + 1 } : entry))
  return { ...fight, state: closeAttack({ ...fight.state, ...state, combatants }, attack, outcome) }
}

/** With nothing left to choose, the attacker gives up the turn. */
const pass: CombatHandler = (command, records, authority) => {
  const { fight, attack, attacker, gone } = chooseAgainContext(command, records, authority)
  if (!gone.target && !gone.weapon && !gone.position) throw new Error('Pass is only for a target, a weapon or a position that has gone.')
  return { fight: usedTurn(fight, attack, 'passed'), items: [], logs: [{ event: `${attacker.name} passes.`, actor: attacker.key }] }
}

/** With the weapon gone, taking one from the Floor uses the action: it goes into a free hand and the turn ends. */
const floorPickup: CombatHandler = (command, records, authority): CombatPlan => {
  const { fight, attack, attacker, record, gone } = chooseAgainContext(command, records, authority)
  if (!gone.weapon) throw new Error('Your declared weapon is still in hand.')
  const itemCommand = { commandId: command.envelope.id, role: 'pickup' }
  const taken = lubecTakeDetached(fight.state.floor, String(command.payload.itemId), 1, itemCommand)
  const arrival = lubecPlaceDetached(record.sheet.gear, taken.detached, itemCommand, 'hands', combatFighterHands(fight.state, attacker.key, record.sheet, { fightId: command.envelope.fightId, round: fight.state.round }))
  if (!arrival.ok) throw new Error(`${attacker.name} has no free hand for the ${taken.detached.item.name}.${lubecNoHandWhy(arrival.msg)}`)
  const event = `${attacker.name} picked up the ${taken.detached.item.name}, using the action.`
  return { fight: usedTurn(fight, attack, 'picked-up', { floor: taken.records }), items: [], logs: [{ event, actor: attacker.key }], sheets: [{ selection: { kind: attacker.kind, sheetId: attacker.sheetId }, gear: arrival.gear }] }
}

export const combatChooseAgainHandlers: Readonly<Record<string, CombatHandler>> = { pass, floorPickup }
