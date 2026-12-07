import { poolIsPrivate } from './splitRepair'
import type { CombatAttack, Combatant, CombatDeclaration, CombatFrozenAim, CombatManeuver, CombatSecrets, CombatState } from './types'

// The shared fight state is read by every member of the group, so it cannot
// carry an NPC's private numbers (R6.2). In a maneuver, an NPC's Handle and
// Defense numbers and dice and its Strength rolls stay with the GM: the shared
// copy keeps what each roll did (hit, Quality, what Defense took off, what
// Strength added) and names a secret, and the secret's full record lives in a
// document only the GM can read. The engine plans on the full state when the GM
// sends a command and on the shared state when a player does; no handler a
// player runs needs a concealed number. A secret id is opaque: it is minted
// from the command id, never from what it hides.

type Concealable = { secret?: string }

/** The keys each concealed record leaves out of the shared copy. */
const FROZEN_KEYS = ['handle', 'skill', 'total', 'attack'] as const
const ROLL_KEYS = ['roll', 'attackNumber', 'dice', 'mode', 'because'] as const
const DEFENSE_KEYS = ['amount', 'value', 'roll', 'dice', 'mode', 'because'] as const
const SPLIT_KEYS = ['amount'] as const
const CONTEST_KEYS = ['roll', 'strength', 'dice', 'mode', 'because'] as const
const DECLARATION_KEYS = ['total'] as const
const REPAIR_KEYS = ['pool', 'was'] as const

type Pass = {
  entries: Record<string, unknown>
  previous: Record<string, unknown>
  mint: () => string
}

/** Whether a shared copy is already concealed: none of its private keys are there (a player's command passes it on as it is). */
const isConcealed = (value: Concealable, keys: readonly string[]): boolean =>
  Boolean(value.secret) && keys.every((key) => !(key in value))

function conceal<T extends Concealable>(value: T | null | undefined, keys: readonly string[], pass: Pass, inner: (full: T) => T = (full) => full): T | null | undefined {
  if (!value) return value
  if (isConcealed(value, keys)) {
    // Nothing to hide again; the GM's record of it, if this pass cannot see it, carries over.
    if (value.secret! in pass.previous) pass.entries[value.secret!] = pass.previous[value.secret!]
    return value
  }
  const token = value.secret ?? pass.mint()
  const full = { ...value }
  delete full.secret
  pass.entries[token] = full
  const shared: Record<string, unknown> = { ...inner(full) }
  for (const key of keys) delete shared[key]
  return { ...shared, secret: token } as T
}

function reveal<T extends Concealable>(value: T | null | undefined, secrets: CombatSecrets): T | null | undefined {
  if (!value?.secret) return value
  const full = secrets.entries[value.secret] as T | undefined
  return full ? { ...full, secret: value.secret } : value
}

const kindOf = (state: CombatState, key: string | undefined): Combatant['kind'] | null =>
  state.combatants.find((entry) => entry.key === key)?.kind ?? null

const isNpc = (state: CombatState, key: string | undefined) => kindOf(state, key) === 'npc'

/** A split repair names an NPC's pool when that NPC declared a maneuver; the table sees only that it fell. */
function concealRepair(state: CombatState, attack: CombatAttack, pass: Pass): CombatAttack {
  const repair = attack.splitRepair
  const owner = repair ? state.combatants.find((entry) => entry.key === repair.combatantKey) : undefined
  return owner && poolIsPrivate(owner) ? { ...attack, splitRepair: conceal(repair, REPAIR_KEYS, pass) } : attack
}

function concealAttack(state: CombatState, full: CombatAttack | null | undefined, pass: Pass): CombatAttack | null | undefined {
  const attack = full && concealRepair(state, full, pass)
  if (!attack?.frozen?.choice.maneuver) return attack
  const npcAttacker = isNpc(state, attack.attackerKey)
  const npcTarget = isNpc(state, attack.aim?.targetKey)
  return {
    ...attack,
    frozen: concealIf(npcAttacker, attack.frozen, FROZEN_KEYS, pass),
    roll: concealIf(npcAttacker, attack.roll, ROLL_KEYS, pass),
    defense: concealIf(npcTarget, attack.defense, DEFENSE_KEYS, pass),
    defenseSplit: concealIf(npcTarget, attack.defenseSplit, SPLIT_KEYS, pass),
    ...concealedManeuver(attack.maneuver, npcAttacker, npcTarget, pass),
  }
}

/** An NPC's side of the contest, concealed; a player's as it is. */
function concealedManeuver(maneuver: CombatManeuver | null | undefined, npcAttacker: boolean, npcTarget: boolean, pass: Pass): { maneuver?: CombatManeuver } {
  if (!maneuver) return {}
  return { maneuver: { ...maneuver, attacker: concealIf(npcAttacker, maneuver.attacker, CONTEST_KEYS, pass), target: concealIf(npcTarget, maneuver.target, CONTEST_KEYS, pass) } }
}

/** The value concealed when it is an NPC's, as it is otherwise. */
function concealIf<T extends Concealable>(npc: boolean, value: T | null | undefined, keys: readonly string[], pass: Pass): T | null | undefined {
  return npc ? conceal(value, keys, pass) : value
}

function revealAttack(attack: CombatAttack | null | undefined, secrets: CombatSecrets): CombatAttack | null | undefined {
  if (!attack) return attack
  const maneuver = attack.maneuver && { ...attack.maneuver, attacker: reveal(attack.maneuver.attacker, secrets), target: reveal(attack.maneuver.target, secrets) }
  return {
    ...attack,
    frozen: reveal(attack.frozen, secrets), roll: reveal(attack.roll, secrets), defense: reveal(attack.defense, secrets), defenseSplit: reveal(attack.defenseSplit, secrets),
    ...(maneuver ? { maneuver } : {}), ...withOptional('splitRepair', reveal(attack.splitRepair, secrets)),
  }
}

/** An NPC's declared maneuver: its pool and frozen numbers are the GM's; its target and Defense lines stay on the table. */
/** The GM's frozen aim, carrying the secret id its shared copy was given; an already shared copy as it is. */
function keptFrozen(original: CombatFrozenAim, shared: CombatFrozenAim | null): CombatFrozenAim | null {
  if (!shared || isConcealed(original, FROZEN_KEYS)) return shared
  return { ...original, secret: shared.secret }
}

function concealDeclaration(declaration: CombatDeclaration | null | undefined, pass: Pass): CombatDeclaration | null | undefined {
  if (!declaration?.frozen?.choice.maneuver) return declaration
  // The frozen aim is its own secret, as an attack copies it on its turn; the declaration's record keeps that same id.
  const frozen = conceal(declaration.frozen, FROZEN_KEYS, pass) ?? null
  return conceal({ ...declaration, frozen: keptFrozen(declaration.frozen, frozen) }, DECLARATION_KEYS, pass, (full) => ({ ...full, frozen }))
}

function revealDeclaration(declaration: CombatDeclaration | null | undefined, secrets: CombatSecrets): CombatDeclaration | null | undefined {
  const revealed = reveal(declaration, secrets)
  return revealed?.frozen ? { ...revealed, frozen: reveal(revealed.frozen, secrets) ?? null } : revealed
}

const withOptional = <K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> =>
  (value === undefined ? {} : { [key]: value } as Record<K, V>)

function concealCombatant(combatant: Combatant, pass: Pass): Combatant {
  if (combatant.kind !== 'npc') return combatant
  return {
    ...combatant,
    ...withOptional('declaration', concealDeclaration(combatant.declaration, pass)),
    ...withOptional('proposedDeclaration', concealDeclaration(combatant.proposedDeclaration, pass)),
  }
}

/** Split a full state into what the table may read and the GM's secrets; `previous` keeps what this pass only passes on. */
export function concealCombatState(full: CombatState, previous: CombatSecrets | null, mint: () => string): { shared: CombatState; secrets: CombatSecrets } {
  const pass: Pass = { entries: {}, previous: previous?.entries ?? {}, mint }
  const shared: CombatState = {
    ...full,
    combatants: full.combatants.map((combatant) => concealCombatant(combatant, pass)),
    attack: concealAttack(full, full.attack, pass) ?? null,
    ...withOptional('lastAttack', concealAttack(full, full.lastAttack, pass)),
  }
  return { shared, secrets: { entries: pass.entries } }
}

/** The GM's full view: every secret the shared state names, put back where it was. */
export function revealCombatState(shared: CombatState, secrets: CombatSecrets | null): CombatState {
  if (!secrets) return shared
  const combatants = shared.combatants.map((combatant) => ({
    ...combatant,
    ...withOptional('declaration', revealDeclaration(combatant.declaration, secrets)),
    ...withOptional('proposedDeclaration', revealDeclaration(combatant.proposedDeclaration, secrets)),
  }))
  return { ...shared, combatants, attack: revealAttack(shared.attack, secrets) ?? null, ...withOptional('lastAttack', revealAttack(shared.lastAttack, secrets)) }
}

/** Whether the GM's secrets changed, so the GM's document must be written. */
export const secretsChanged = (before: CombatSecrets | null, after: CombatSecrets): boolean =>
  stableJson(before?.entries ?? {}) !== stableJson(after.entries)

/** JSON with every object's keys sorted, so a record read back from Firestore compares equal to the one written. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`
}
