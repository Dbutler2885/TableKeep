import type { LubecItem, LubecWoundKind } from './gearRecord'

/** A declared melee maneuver: an opposed Strength contest after the ordinary Handle roll and Defense, never a strike. */
export type LubecManeuverId = 'disarm' | 'clinch' | 'tackle' | 'tripThrow' | 'pinMount' | 'tighten' | 'release' | 'breakFree'

export type LubecAttackChoice = {
  id: string
  name: string
  start: string
  groundedStart?: string
  wound: string
  armor: LubecWoundKind
  str: boolean
  skill: 'fighting' | 'shooting' | 'throwing' | 'grappling'
  melee?: boolean
  ranged?: boolean
  feet?: boolean
  firearm?: boolean
  /** A maneuver lands no wound and rolls no hit location: its Impact is read by the maneuver itself. */
  maneuver?: LubecManeuverId
  impact: number
}

type Definition = Omit<LubecAttackChoice, 'id' | 'impact'>

/** Attack metadata copied from the attack prototype's MODES table. */
export const LUBEC_ATTACK_TYPES = {
  punch: { name: 'Punch', start: 'punch', wound: 'fisticuffs', armor: 'blunt', str: true, skill: 'fighting', melee: true },
  kick: { name: 'Kick', start: 'kick', groundedStart: 'kickDown', wound: 'fisticuffs', armor: 'blunt', str: true, skill: 'fighting', melee: true, feet: true },
  swing: { name: 'Blunt swing', start: 'swing', groundedStart: 'swingDown', wound: 'blunt', armor: 'blunt', str: true, skill: 'fighting', melee: true },
  slash: { name: 'Slash', start: 'slash', wound: 'cutting', armor: 'cut', str: true, skill: 'fighting', melee: true },
  stab: { name: 'Stab', start: 'stab', wound: 'piercing', armor: 'pierce', str: true, skill: 'fighting', melee: true },
  throw: { name: 'Throw', start: 'thrown', wound: 'thrown', armor: 'blunt', str: true, skill: 'throwing', ranged: true },
  throwEdge: { name: 'Throw', start: 'thrown', wound: 'cutting', armor: 'cut', str: true, skill: 'throwing', ranged: true },
  shoot: { name: 'Shoot', start: 'firearm', wound: 'gunshot', armor: 'gun', str: false, skill: 'shooting', ranged: true, firearm: true },
} as const satisfies Record<string, Definition>

const MELEE_ATTACK = { blunt: 'swing', cut: 'slash', pierce: 'stab', gun: 'shoot' } as const
const WOUND_TABLE = { blunt: 'thrown', cut: 'cutting', pierce: 'piercing', gun: 'gunshot' } as const

const choice = (id: keyof typeof LUBEC_ATTACK_TYPES, impact: number): LubecAttackChoice => ({ id, ...LUBEC_ATTACK_TYPES[id], impact })
const woundsOf = (item: LubecItem): LubecWoundKind[] => item.wounds?.length ? item.wounds : ['blunt']

const throwWound = (item: LubecItem): LubecWoundKind => item.mode !== 'thrown' ? item.thrownWound ?? 'blunt' : woundsOf(item)[0]
const throwImpact = (item: LubecItem): number => item.mode !== 'thrown' ? item.thrownImpact ?? 0 : item.impact ?? 0

function thrownChoice(item: LubecItem): LubecAttackChoice {
  const wound = throwWound(item)
  return { ...choice('throw', throwImpact(item)), armor: wound, wound: item.table ?? WOUND_TABLE[wound] }
}

const shootChoice = (item: LubecItem): LubecAttackChoice => ({ ...choice('shoot', item.impact ?? 0), wound: item.table ?? 'gunshot' })

const meleeChoice = (item: LubecItem, wound: LubecWoundKind): LubecAttackChoice =>
  ({ ...choice(MELEE_ATTACK[wound], item.impact ?? 0), wound: item.table ?? LUBEC_ATTACK_TYPES[MELEE_ATTACK[wound]].wound })

const meleeChoices = (item: LubecItem): LubecAttackChoice[] => [
  ...woundsOf(item).map((wound) => meleeChoice(item, wound)),
  ...(item.canThrow ? [thrownChoice(item)] : []),
]

const MODE_CHOICES = { melee: meleeChoices, thrown: (item: LubecItem) => [thrownChoice(item)], firearm: (item: LubecItem) => [shootChoice(item)] }

/** The maneuvers, in menu order. They take no weapon and no hand: Disarm works with both hands full. */
const maneuver = (id: LubecManeuverId, name: string): LubecAttackChoice =>
  ({ id, name, start: '', wound: '', armor: 'blunt', str: true, skill: 'grappling', melee: true, maneuver: id, impact: 0 })

export const LUBEC_MANEUVERS: Readonly<Record<LubecManeuverId, LubecAttackChoice>> = {
  disarm: maneuver('disarm', 'Disarm'),
  clinch: maneuver('clinch', 'Clinch'),
  tackle: maneuver('tackle', 'Tackle'),
  tripThrow: maneuver('tripThrow', 'Trip / Throw'),
  pinMount: maneuver('pinMount', 'Pin / Mount'),
  tighten: maneuver('tighten', 'Tighten'),
  release: maneuver('release', 'Release'),
  breakFree: maneuver('breakFree', 'Break Free'),
}

export const lubecManeuverChoices = (): LubecAttackChoice[] => Object.values(LUBEC_MANEUVERS)

/** Fisticuffs has Punch and Kick; weapons offer their checked uses and, when enabled, one fixed Throw. */
export function lubecWeaponAttacks(item: LubecItem | null): LubecAttackChoice[] {
  if (!item) return [choice('punch', 0), choice('kick', 0)]
  if (item.kind !== 'weapon') return []
  return MODE_CHOICES[item.mode ?? 'melee'](item)
}

/**
 * A weapon's physical reach (R2.2): its recorded reach, or for the game's own .38 revolver and shotgun, which were
 * stocked before reach was recorded, their approved classification by stock picture. Never inferred from a range band,
 * a size or a name; null until someone records it.
 */
export function lubecWeaponReach(item: Pick<LubecItem, 'reach' | 'art'>): 'short' | 'long' | null {
  if (item.reach) return item.reach
  return STOCK_REACH[item.art ?? ''] ?? null
}

const STOCK_REACH: Readonly<Record<string, 'short' | 'long'>> = { revolver: 'short', shotgun: 'long', bat: 'long', knife: 'short' }
