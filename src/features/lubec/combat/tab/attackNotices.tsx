import type { CombatAttack, Combatant, CombatState } from '../engine/types'
import { isRoundAttack } from '../engine/roundAttacks'
import { declaredAttack } from '../engine/chooseAgain'
import { combatOpponent } from '../engine/attackParty'
import { holdChoices, holdStatus, outsidePair, shieldsHolder } from '../engine/pairs'
import type { AttackGone } from './attackWindowModel'
import { combatantName } from './attackWords'
import type { SlotNotice } from './CombatParts'

type NoticeInputs = { state: CombatState; attacker: Combatant; attack: CombatAttack; gone: AttackGone; gm: boolean; reach: string | null; refusal: string | null; /** Why the aim in the window is closed from where the fighters are. */ aimRefusal?: string | null; /** Whom the window aims at now. */ targetKey?: string | null }

const notice = (key: string, tone: SlotNotice['tone'], role: SlotNotice['role'], lead: string, rest = ''): SlotNotice =>
  ({ key, tone, role, body: <><b>{lead}</b>{rest ? ` ${rest}` : ''}</>, words: rest ? `${lead} ${rest}` : lead })

type Context = NoticeInputs & { declared: boolean }

/** The hold this fighter is in, and what it leaves them to choose (R6.3). */
export const holdNotice = (state: CombatState, fighter: Combatant): SlotNotice =>
  notice('hold', 'cool', 'status', `${holdStatus(state, fighter.key)}.`, holdChoices(state, fighter.key)!)

/**
 * Striking into someone else's hold (R5.1): Advantage at Held; at a Holder from Clinch 3, Disadvantage, and a missed
 * strike hits Held at Quality 0 when Held is someone this attacker may hit.
 */
export function outsiderNotice(state: CombatState, attacker: Combatant, targetKey: string | null | undefined): SlotNotice | null {
  const pair = targetKey ? outsidePair(state, attacker.key, targetKey) : null
  if (!pair) return null
  const holder = combatantName(state, pair.holderKey)
  const held = state.combatants.find((entry) => entry.key === pair.heldKey)!
  if (pair.heldKey === targetKey) return notice('outsider', 'cool', 'status', `${held.name} is held by ${holder}.`, 'You roll at Advantage.')
  return shieldsHolder(pair) ? shieldNotice(attacker, holder, held) : null
}

/** Human Shield: the Holder behind the one held, and where a miss lands when the one held is the attacker's opponent too. */
function shieldNotice(attacker: Combatant, holder: string, held: Combatant): SlotNotice {
  const lands = combatOpponent(attacker, held) ? ` A missed strike hits ${held.name} at Quality 0.` : ''
  return notice('outsider', 'cool', 'status', `Human Shield: ${holder} is holding ${held.name}.`, `You roll at Disadvantage.${lands}`)
}

type Rule = { when: (context: Context) => boolean; make: (context: Context) => SlotNotice }

/** What has gone is what was declared, named even after choosing again; the GM reads it as the NPC's, the player as their own. */
const weaponGoneWords = ({ state, attack, gm, attacker }: Context) =>
  `The ${declaredAttack(state, attack).frozen!.weaponName.toLowerCase()} is no longer in ${gm ? `${attacker.name}'s` : 'your'} hand.`

const grantWords = ({ gm, attacker }: Context) => (gm ? `${attacker.name} has a Sneak Attack.` : 'The GM granted you a Sneak Attack.')

/** Most pressing first: what the table refused, what has gone since Declare, a repair, the reach reminder, the grant. */
const RULES: readonly Rule[] = [
  { when: (c) => Boolean(c.refusal), make: (c) => notice('refusal', 'hot', 'alert', c.refusal!) },
  { when: (c) => c.declared && c.gone.target, make: (c) => notice('target-gone', 'hot', 'status', `${combatantName(c.state, declaredAttack(c.state, c.attack).aim!.targetKey)} is Out.`, 'Choose again.') },
  { when: (c) => c.declared && c.gone.weapon, make: (c) => notice('weapon-gone', 'hot', 'status', weaponGoneWords(c), 'Choose again.') },
  { when: (c) => c.declared && c.gone.position !== null, make: (c) => notice('position-gone', 'hot', 'status', c.gone.position!, 'Choose again.') },
  { when: (c) => Boolean(c.aimRefusal) && !(c.declared && c.gone.position), make: (c) => notice('aim-refused', 'cool', 'status', c.aimRefusal!) },
  { when: (c) => Boolean(c.attack.repair), make: (c) => notice('repair', 'hot', 'alert', 'Waiting for a repair.', `${c.attack.repair} Nothing has been spent or rolled.`) },
  { when: (c) => Boolean(c.reach), make: (c) => notice('reach', 'cool', 'status', c.reach!) },
  { when: (c) => holdStatus(c.state, c.attacker.key) !== null, make: (c) => holdNotice(c.state, c.attacker) },
  { when: (c) => outsiderNotice(c.state, c.attacker, c.targetKey) !== null, make: (c) => outsiderNotice(c.state, c.attacker, c.targetKey)! },
  { when: (c) => !c.declared, make: (c) => notice('granted', 'cool', undefined, grantWords(c)) },
]

/**
 * Everything the attack window has to say, most pressing first: what the table refused, what has gone since the
 * attack was declared, a repair it waits on, the reach reminder, and why a Sneak Attack runs now.
 */
export function attackNotices(inputs: NoticeInputs): SlotNotice[] {
  const context = { ...inputs, declared: isRoundAttack(inputs.state, inputs.attack) }
  return RULES.filter((rule) => rule.when(context)).map((rule) => rule.make(context))
}
