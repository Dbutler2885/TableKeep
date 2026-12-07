import { armorAbsorbed, signed } from '../engine/attackFlow'
import { lubecAdvantageName } from '../../../ruleSets/lubec/checkRoll'
import { locName } from '../../../ruleSets/lubec/gear/gearRules'
import type { CombatAttack, CombatCatchRoll, CombatContestSide, CombatDefenseRoll, CombatImpact, CombatManeuver, CombatSlam, CombatStrengthRoll } from '../engine/types'
import { isThrow } from './attackWords'

/** One card of the result sequence, in the mock-up's order. */
export type ResultStep = 'attack' | 'defense' | 'catch' | 'location' | 'wound' | 'contest' | 'grip' | 'slam' | 'check'

export const STEP_NAMES: Readonly<Record<ResultStep, string>> = {
  attack: 'Attack roll', defense: 'Defense roll', catch: 'Catch roll', location: 'Where it lands', wound: 'The wound', contest: 'Strength against Strength', grip: 'The hold', slam: 'The Slam', check: 'Check',
}

/** A maneuver: past Defense it is decided by both fighters' Strength, never a wound table. */
export const isManeuverAttack = (attack: CombatAttack): boolean => Boolean(attack.frozen?.choice.maneuver)

/** A card's heading: the row's own "Body Save" or "Handle Check" for its roll, otherwise the step's name. */
export function cardName(attack: CombatAttack, card: ResultStep): string {
  if (card === 'check') return checkName(attack.row!.check!)
  return card === 'contest' && isBreakFree(attack) ? 'Strength to break free' : STEP_NAMES[card]
}

/** "Body Save", "Fear Check". */
const checkName = (check: { against: string; kind: string }): string => `${check.against} ${check.kind === 'save' ? 'Save' : 'Check'}`

const isBreakFree = (attack: CombatAttack): boolean => attack.frozen?.choice.maneuver === 'breakFree'

/** The card the attack's persisted step belongs to; Strength is the wound card's first roll. */
const CARD_OF: Readonly<Record<string, ResultStep>> = { defense: 'defense', catch: 'catch', location: 'location', strength: 'wound', wound: 'wound', check: 'check' }
/** A maneuver's Strength and the target's resistance are one two-sided card. */
const MANEUVER_CARD_OF: Readonly<Record<string, ResultStep>> = { defense: 'defense', strength: 'contest', resist: 'contest', grip: 'grip', check: 'check' }
export const activeCard = (attack: CombatAttack): ResultStep | null => (attack.closed ? null : (isManeuverAttack(attack) ? MANEUVER_CARD_OF : CARD_OF)[attack.step] ?? null)

const SHOWN: Readonly<Record<ResultStep, (attack: CombatAttack) => boolean>> = {
  attack: () => true,
  defense: (attack) => attack.defense !== undefined || attack.step === 'defense',
  catch: (attack) => attack.catchChance != null,
  // A takedown's Slam reads no hit location: its own card shows the armor step and the row (R4.3).
  location: (attack) => attack.landing != null && !isManeuverAttack(attack),
  wound: (attack) => !isManeuverAttack(attack) && (attack.strength != null || attack.impact != null || attack.step === 'strength'),
  check: (attack) => attack.row?.check != null,
  contest: (attack) => isManeuverAttack(attack) && (attack.maneuver?.attacker != null || attack.step === 'strength' || attack.step === 'resist'),
  grip: (attack) => attack.maneuver?.grip != null,
  // A Tackle's Slam lands once its grip is taken, so its card waits for the grip.
  slam: (attack) => attack.maneuver?.slam != null && (attack.closed || attack.step !== 'grip'),
}

/** The cards reached so far: every step that happened or is waiting now. */
export const shownCards = (attack: CombatAttack): ResultStep[] =>
  (Object.keys(STEP_NAMES) as ResultStep[]).filter((card) => SHOWN[card](attack))

/** What is still to come after the waiting card, while the attack is open. */
const LATER: Readonly<Record<string, readonly string[]>> = {
  defense: ['the result'],
  catch: ['the result'],
  location: [STEP_NAMES.wound],
  strength: ['the result'],
  resist: ['the result'],
  grip: ['the result'],
  check: ['the result'],
}

export function stillToCome(attack: CombatAttack): string | null {
  const later = attack.closed ? undefined : attack.step === 'grip' && attack.maneuver?.slam ? [STEP_NAMES.slam, 'the result'] : LATER[attack.step]
  return later ? `Still to come: ${later.join(', ')}` : null
}

const PROGRESS_NAMES: Readonly<Record<ResultStep, string>> = {
  attack: 'Attack', defense: 'Defense', catch: 'Catch', location: 'Location', wound: 'Wound', contest: 'Strength', grip: 'Hold', slam: 'Slam', check: 'Check',
}

/** Progress follows the same reached steps as the cards, including a catch or table check only when needed, and ends at Results. */
export function resultProgress(attack: CombatAttack): { cards: ResultStep[]; steps: string[]; now: number } {
  const cards = shownCards(attack)
  const current = activeCard(attack)
  const steps = [...cards.map((card) => (card === 'check' ? cardName(attack, card) : PROGRESS_NAMES[card])), 'Results']
  return { cards, steps, now: current === null ? cards.length : cards.indexOf(current) }
}

const pad = (value: number): string => String(value).padStart(2, '0')

/** Named wound tables; the rest read as their key. */
const TABLE_NAMES: Readonly<Record<string, string>> = {
  dodgeball: 'Dodgeball', thrown: 'Thrown Objects', cutting: 'Cutting', piercing: 'Piercing', blunt: 'Blunt', fisticuffs: 'Fisticuffs', gunshot: 'Gunshot', slam: 'Slam / Takedown',
}
export const tableName = (table: string): string => TABLE_NAMES[table] ?? table


/** Impact's chips in the mock-up's order: Quality + Base + Strength − Moved − armor (only when there is some) = Impact. */
export function impactChips(impact: CombatImpact, strengthRoll: number | null): { term: string; value: string; op: string; cls: string }[] {
  return [
    { term: 'Quality', value: String(impact.quality), op: '', cls: '' },
    { term: 'Base', value: signed(impact.base), op: '+', cls: '' },
    ...(impact.strength === null ? [] : [{ term: `Strength ${pad(strengthRoll!)}`, value: signed(impact.strength), op: '+', cls: '' }]),
    { term: 'Moved', value: String(impact.moved), op: '−', cls: 'armor' },
    ...(impact.armor > 0 ? [{ term: 'Armor', value: String(impact.armor), op: '−', cls: 'armor' }] : []),
    { term: 'Impact', value: String(impact.total), op: '=', cls: 'on' },
  ]
}


export const defenseVerdict = (defense: CombatDefenseRoll): string => {
  if (!defense.success) return 'Defense fails. It takes off nothing.'
  // An NPC's maneuver Defense keeps its die with the GM: the table sees only what it took off.
  return isHidden(defense) ? `Defense holds. It takes off ${defense.removes}.` : `Defense holds. It takes off ${Math.floor(defense.roll / 10)} + 1 = ${defense.removes}.`
}

/** A roll the GM keeps: the table's copy names a secret and has no die. */
export const isHidden = (rolled: { secret?: string; roll?: number } | null | undefined): boolean =>
  Boolean(rolled?.secret) && rolled?.roll === undefined

/** "Down to 0." or "Below 0." once a successful Defense stops the hit; nothing while it still lands. */
export function stopWords(attack: CombatAttack): { title: string; text: string } | null {
  const net = attack.net!
  if (net > 0) return null
  return { title: net === 0 ? 'Down to 0.' : 'Below 0.', text: isManeuverAttack(attack) ? 'Stopped before Strength: neither side rolls it.' : dodgedWords(attack, net) }
}

/** "The throw is dodged. That is 2 below 0." */
function dodgedWords(attack: CombatAttack, net: number): string {
  const what = isThrow(attack.frozen!) ? 'throw' : 'attack'
  return `The ${what} is dodged.${net < 0 ? ` That is ${-net} below 0.` : ''}`
}

/** The catch's item, its own chance, and how far below 0 Defense took the quality. */
export function catchFacts(attack: CombatAttack): { name: string; base: number; below: number } {
  const item = attack.catchItem!
  return { name: item.name, base: item.chance, below: -attack.net! }
}

export const catchVerdict = (rolled: CombatCatchRoll): string =>
  (rolled.success ? `Caught. ${pad(rolled.roll)} is under ${rolled.chance}.` : `Dropped. ${pad(rolled.roll)} is not under ${rolled.chance}: still a dodge.`)

export function strengthTitle(rolled: CombatStrengthRoll | null | undefined): string {
  if (!rolled) return 'Strength roll'
  return rolled.success ? `Strength roll: adds ${signed(rolled.bonus)} to Impact` : 'Strength roll: adds nothing'
}

const GROUP_NAMES: Readonly<Record<string, string>> = {
  'head-neck': 'Head and neck', 'torso-waist': 'Torso and waist', groin: 'Groin', arms: 'Arms', hand: 'Hand', legs: 'Legs',
}

export type WoundBoxWords = { head: string; tag: string | null; severity: { cls: string; name: string } | null; trauma: string | null; title: string | null; body: string }

const SEVERITY_CLASSES: Readonly<Record<string, string>> = { Minor: 'mi', Serious: 'se', Severe: 'sv', Critical: 'cr', Catastrophic: 'ca' }

/** A resolved table row: its table, where it struck, row Impact, severity and Trauma. */
function rowBox(attack: CombatAttack, table: string): WoundBoxWords {
  const row = attack.row!
  const total = attack.impact!.total
  const where = row.table ? locName(attack.landing!.part!) : GROUP_NAMES[row.group]
  return {
    head: `${table} · ${where} · Impact ${total > row.impact ? `${row.impact}+` : total}`, tag: null,
    severity: { cls: SEVERITY_CLASSES[row.severity], name: row.severity }, trauma: `Trauma ${row.trauma ? `+${row.trauma}` : '0'}`, title: `${row.name}.`, body: row.text,
  }
}

const plainBox = (head: string, tag: string | null, body: string): WoundBoxWords => ({ head, tag, severity: null, trauma: null, title: null, body })

/** The wound box: no wound at 0 or less, the row a Dodgeball hit reached, or a wound the GM records by hand. */
export function woundBox(attack: CombatAttack, target: string): WoundBoxWords {
  const impact = attack.impact!
  const table = tableName(impact.table)
  if (impact.total <= 0) return plainBox(table, 'No wound', `Impact ${impact.total}: ${armorAbsorbed(impact) > 0 ? `armor absorbed ${armorAbsorbed(impact)} damage.` : 'a hit with no effect.'}`)
  if (attack.row) return rowBox(attack, table)
  const head = `${table} · ${locName(attack.landing!.part!).toLowerCase()} · Impact ${impact.total}`
  return plainBox(head, null, `The GM records this wound on ${target}'s sheet. Nothing was changed automatically.`)
}

/** The Slam's armor step: raw Impact − the zone's Blunt armor = the adjusted number, never below 1 (R4.3, R6.2). */
export function slamChips(slam: CombatSlam): { term: string; value: string; op: string; cls: string }[] {
  return [
    { term: 'Impact', value: String(slam.impact), op: '', cls: '' },
    { term: `${slam.zone === 'head' ? 'Head' : 'Torso'} armor`, value: String(slam.armor), op: '−', cls: 'armor' },
    { term: slam.impact - slam.armor < 1 ? 'Slam (never below 1)' : 'Slam', value: String(slam.adjusted), op: '=', cls: 'on' },
  ]
}

/** Why the Slam read that zone's armor: the head from raw Impact 7, the torso below. Blunt armor only. */
export const slamZoneWhy = (slam: CombatSlam): string =>
  (slam.zone === 'head' ? `Impact ${slam.impact} is 7 or more: the head's Blunt armor counts.` : `Impact ${slam.impact} is under 7: the torso's Blunt armor counts.`)

/** The Slam row's box: its row, severity and Trauma, then the table's own words. */
export function slamBox(attack: CombatAttack): WoundBoxWords {
  const slam = attack.maneuver!.slam!
  const row = attack.row!
  return {
    head: `Slam / Takedown · ${slam.row}`, tag: null,
    severity: { cls: SEVERITY_CLASSES[row.severity], name: row.severity }, trauma: `Trauma ${row.trauma ? `+${row.trauma}` : '0'}`, title: `${row.name}.`, body: row.text,
  }
}

/** "Success. 12 is at or under 30.", saying which die was kept under Advantage or Disadvantage. */
export function checkVerdict(rolled: NonNullable<CombatAttack['check']>): string {
  const kept = rolled.dice.length > 1 ? ` ${lubecAdvantageName(rolled.advantage)} kept ${pad(rolled.result)} of ${rolled.dice.map(pad).join(' and ')}.` : ''
  return rolled.success ? `Success. ${pad(rolled.result)} is at or under ${rolled.target}.${kept}` : `Failure. ${pad(rolled.result)} is over ${rolled.target}.${kept}`
}

/** "Handle Check at Disadvantage: at or under Handle". */
export function checkAsk(check: NonNullable<NonNullable<CombatAttack['row']>['check']>): string {
  const mode = check.advantage === 'normal' ? '' : ` at ${lubecAdvantageName(check.advantage)}`
  return `${check.against} ${check.kind === 'save' ? 'Save' : 'Check'}${mode}: at or under ${check.against}`
}

/** A side of the Strength contest as the card heads it: what it added, or what it took off. */
export function contestTitle(side: 'attacker' | 'target', rolled: CombatContestSide | null | undefined, idle = false): string {
  if (idle) return 'Cannot resist: adds nothing'
  if (!rolled) return side === 'attacker' ? 'Strength roll' : 'Strength to resist'
  return side === 'attacker' ? strengthAdds(rolled.contribution) : resistanceTakes(rolled.contribution)
}

const strengthAdds = (contribution: number): string => (contribution ? `Strength roll: adds ${signed(contribution)}` : 'Strength roll: adds nothing')
const resistanceTakes = (contribution: number): string => (contribution ? `Resistance: takes off ${contribution}` : 'Resistance: takes off nothing')

/** The comparison, as the table may read it: Quality left + Strength − resistance = Impact, and what Impact 1 or more needs. */
export function contestChips(attack: CombatAttack, attacker: string, target: string): Chip[] {
  const contest = attack.maneuver ?? {}
  return [{ term: 'Quality left', value: String(attack.net), op: '', cls: '' }, ...strengthChip(contest, attacker), ...resistanceChip(contest, target), ...impactChip(contest)]
}

type Chip = { term: string; value: string; op: string; cls: string }

const strengthChip = (contest: CombatManeuver, attacker: string): Chip[] =>
  (contest.attacker ? [{ term: `${attacker}'s Strength`, value: signed(contest.attacker.contribution), op: '+', cls: '' }] : [])

/** The target's resistance; one who cannot resist takes off 0. */
function resistanceChip(contest: CombatManeuver, target: string): Chip[] {
  if (!contest.target && !contest.targetIdle) return []
  return [{ term: `${target}'s resistance`, value: String(contest.target?.contribution ?? 0), op: '−', cls: 'armor' }]
}

const impactChip = (contest: CombatManeuver): Chip[] => (contest.impact != null ? [{ term: 'Impact', value: String(contest.impact), op: '=', cls: 'on' }] : [])
