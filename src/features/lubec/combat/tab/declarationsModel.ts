import { settledEmpty } from '../engine/declare'
import type { Combatant, CombatDeclaration, CombatFrozenAim, CombatState } from '../engine/types'
import { atkWords, combatantName, isRelease, controlsAttacker, heldItemName, maneuverWords, type CombatViewer } from './attackWords'

type MiniPart = { kind: string; width: number }

/** The declared split as a small bar: Defense lines from 0, then the attack, then the unused rest; Full Defense is one hatched line. */
export function miniParts(declaration: CombatDeclaration): MiniPart[] {
  // One Defense line at most, so the prototype's alternate line colour never shows.
  const defense = declaration.lines.map((line) => ({ kind: declaration.full ? 'f' : 'd', width: line.amount }))
  const used = declaration.lines.reduce((sum, line) => sum + line.amount, 0)
  // An NPC's maneuver pool is the GM's (R6.2): the table sees its Defense lines and nothing of the attack's width.
  if (declaration.total === undefined) return [...defense, { kind: 'u', width: 100 - used }].filter((part) => part.width > 0)
  const attack = declaration.full ? [] : [{ kind: 'a', width: declaration.total - used }]
  return [...defense, ...attack, { kind: 'u', width: 100 - declaration.total }].filter((part) => part.width > 0)
}

/** Whether a declaration aims at, or guards against, someone this viewer controls. */
export function declaredAt(declaration: CombatDeclaration, mine: readonly string[]): boolean {
  const target = declaration.aim?.targetKey
  return (target !== undefined && mine.includes(target)) || declaration.lines.some((line) => mine.includes(line.against))
}

/** The keys of the combatants this viewer controls, for "YOU" and "AT YOU". */
export const viewerKeys = (state: CombatState, viewer: CombatViewer): string[] =>
  state.combatants.filter((entry) => entry.kind === 'character' && controlsAttacker(entry, viewer)).map((entry) => entry.key)

/** Declare's order, slowest first; before initiative there is none. */
export const slowestFirst = (state: CombatState): Combatant[] =>
  [...(state.order ?? [])].reverse().map((key) => state.combatants.find((entry) => entry.key === key)!)


/** "Throw with the Dodgeball", or a use with no weapon of its own ("Punch"), as a declaration names it. */
export const declaredUse = (frozen: CombatFrozenAim): string =>
  (frozen.weaponName === frozen.choice.name ? frozen.choice.name : `${frozen.choice.name} with the ${frozen.weaponName}`)

/** "a slash at you", or a Disarm's "a Disarm of your Knife". */
function attackedWith(state: CombatState, declaration: CombatDeclaration): string {
  const { frozen, aim } = declaration
  if (frozen!.choice.maneuver === 'disarm') return `a ${frozen!.choice.name} of your ${heldItemName(state, aim!.targetKey, aim!.targetItemId)}`
  if (frozen!.choice.maneuver) return `a ${frozen!.choice.name}`
  return `a ${frozen!.choice.name.toLowerCase()} at you`
}

/** "Throw with the Dodgeball at Roy Carver", or "Disarm Wayne's Knife". */
export function declaredAttack(state: CombatState, declaration: CombatDeclaration): string {
  const { frozen, aim } = declaration
  const target = combatantName(state, aim!.targetKey)
  if (frozen!.choice.maneuver) return maneuverWords(state, frozen!, aim!)
  return `${declaredUse(frozen!)} at ${target}`
}

/** What someone declared at `mine`, after their name: Full Defense against them, an attack at them, or a line guarding against them. */
export function aimedText(state: CombatState, declaration: CombatDeclaration, mine: string): string {
  if (declaration.full) return 'has declared Full Defense against you.'
  const line = declaration.lines[0]
  const defense = line ? `, Defense ${line.amount} against ${line.against === mine ? 'you' : combatantName(state, line.against)}` : ''
  const frozen = declaration.frozen!
  const what = declaration.aim!.targetKey === mine ? attackedWith(state, declaration) : 'Defense against you'
  const atk = atkWords(frozen)
  const detail = [atk, defense.replace(/^, /, '')].filter(Boolean).join(', ')
  return `has declared ${what}${detail ? ` (${detail})` : ''}.`
}

const thenNames = (combatants: readonly Combatant[]): string => combatants.map((entry) => entry.name).join(', then ')

/** "Roy Carver is declaring now. Then Dale Ricker." or the last declarer's words. */
export function nextDeclarerWords(waiting: readonly Combatant[]): string {
  const [now, ...rest] = waiting
  if (!rest.length) return `${now.name} is the last to declare. After GM approval, the attacks begin, fastest first.`
  return `${now.name} is declaring now. Then ${thenNames(rest)}.`
}

const andList = (names: readonly string[]): string =>
  (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0])

/** "Dale Ricker and Roy Carver have declared. Wayne Gardner is next, then Dottie Haskell." for the GM's wait. */
export function gmDeclareWords(state: CombatState, waiting: readonly Combatant[]): string {
  const done = state.combatants.filter((entry) => entry.declaration && !settledEmpty(entry.declaration)).map((entry) => entry.name)
  const declared = done.length ? `${andList(done)} ${done.length > 1 ? 'have' : 'has'} declared.` : 'Nobody has declared yet.'
  const [now, ...rest] = waiting
  return `${declared} ${now.name} is next${rest.length ? `, then ${thenNames(rest)}` : ''}.`
}

/** "Throws at you" on the target list for someone who declared an attack at this declarer; a blow or a shot "Attacks you". */
export function attackBadge(state: CombatState, targetKey: string, mine: string): string | null {
  const declaration = state.combatants.find((entry) => entry.key === targetKey)!.declaration
  if (declaration?.aim?.targetKey !== mine) return null
  return attackVerb(declaration.frozen!)
}

function attackVerb(frozen: CombatFrozenAim): string {
  // A Release is no attack: the holder only lets go on their turn (R4.6).
  if (isRelease(frozen.choice)) return 'Lets go of you'
  return frozen.choice.ranged && !frozen.choice.firearm ? 'Throws at you' : 'Attacks you'
}

/** "→ Roy Carver · ATK 36 · DEF 20", a declaration as one line of the rail; the whole sentence is the line's title. */
/** The rail's short words for a declaration with no attack and no Defense. */
function noAttackShort(declaration: CombatDeclaration): string | null {
  if (declaration.lost) return 'Action + Defense lost'
  if (declaration.ran) return 'Ran'
  return declaration.evaded ? 'Evasive' : null
}

/** A declaration with no attack and no Defense: lost to a wound, or spent on a Run or Evasive Movement. */
function noAttackWords(declaration: CombatDeclaration): string | null {
  if (declaration.lost) return 'Action + Defense lost'
  if (declaration.ran) return 'Ran: no attack, no Defense'
  return declaration.evaded ? 'Evasive: no attack, no Defense' : null
}

/** "Defense 20 against Roy", "Defense 46 Full against Roy". */
const defenseLines = (state: CombatState, declaration: CombatDeclaration): string[] =>
  declaration.lines.map((line) => `Defense ${line.amount}${declaration.full ? ' Full' : ''} against ${combatantName(state, line.against)}`)

export function declarationShort(state: CombatState, declaration: CombatDeclaration): string {
  const none = noAttackShort(declaration)
  if (none) return none
  const against = declaration.lines.map((line) => combatantName(state, line.against)).join(', ')
  if (declaration.full) return `Full Defense vs ${against}`
  const defense = declaration.lines.map((line) => `DEF ${line.amount}`)
  const maneuver = declaration.frozen!.choice.maneuver ? [declaration.frozen!.choice.name] : []
  const atk = atkWords(declaration.frozen!)
  return [`→ ${combatantName(state, declaration.aim!.targetKey)}`, ...maneuver, ...(atk ? [atk] : []), ...defense].join(' · ')
}

/** The whole declaration as plain words, as the rail's title gives it. */
export function declarationText(state: CombatState, declaration: CombatDeclaration): string {
  const none = noAttackWords(declaration)
  if (none) return none
  const lines = defenseLines(state, declaration)
  if (declaration.full) return `Full Defense: no attack. ${lines.join('; ')}.`
  const atk = atkWords(declaration.frozen!)
  const tail = [atk, ...lines].filter(Boolean).join('; ')
  return `${declaredAttack(state, declaration)}.${tail ? ` ${tail}.` : ''}`
}
