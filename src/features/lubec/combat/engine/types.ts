import type { LubecWoundSeverity } from '../../../ruleSets/lubec/woundTables/types'
import type { LubecCharacterSheet } from '../../../ruleSets/lubec/characterRecord'
import type { LubecDetachedItem } from '../../../ruleSets/lubec/gear/detachedItems'
import type { LubecAttackChoice } from '../../../ruleSets/lubec/gear/weaponAttacks'
import type { LubecGear, LubecRangeBand, LubecWeaponRange } from '../../../ruleSets/lubec/gear/gearRecord'
import type { LubecGmItem } from '../../../ruleSets/lubec/gear/gmItem'
import type { LubecArmorZone } from '../../fight/lubecNpcFightSummary'
import type { CombatLog, CombatPendingAction } from './combatFeedback'
import type { CombatEntropy } from './commandEntropy'
import type { CombatWound, CombatWoundAcknowledgement } from '../woundTypes'
import type { LubecCondition } from '../../../ruleSets/lubec/condition'

export type CombatantSelection = { kind: 'character' | 'npc'; sheetId: string }
export type FloorSelection = { itemId: string; status: 'library' | 'dropped'; qty: number }
/** A combatant's initiative: d100 strictly under Speed, frozen once per fight, with any tie rerolls the app made. */
export type CombatInitiative = { roll: number; speed: number; success: boolean; sourceRevision: number; ties: number[] } & CombatRollDice
/** A Movement choice. Moving or staying is the default and needs no thought; Run, Pick up and Leave are the choices. */
export type CombatMovementChoice = 'stay' | 'run' | 'evade' | 'pickup' | 'leave' | 'stand'
/** One exact Floor record and quantity a pickup claims. */
export type CombatPickupClaim = { itemId: string; qty: number }
/**
 * A confirmed Movement choice, private to its owner and the GM until the stage closes.
 * A Leave is `asked` until the GM confirms it; a refusal clears the choice so the player chooses again.
 */
/** An evader's Speed roll as Movement settled, and what it takes off ranged attacks at them this round. */
export type CombatEvasion = { roll: number; speed: number; success: boolean; penalty: number } & CombatRollDice
export type CombatStand = { target: number; dice: number[]; result: number; success: boolean; stress: number; mode: 'normal' | 'advantage' | 'disadvantage'; because: string | null }
export type CombatMovement = { choice: CombatMovementChoice; pickup: CombatPickupClaim | null; leave: 'asked' | 'confirmed' | null; evasion?: CombatEvasion | null; stand?: CombatStand; unconscious?: true; lost?: true }
/** One named Defense line: who it guards against, and how much of the Handle pool it holds. */
export type CombatDefenseLine = { against: string; amount: number }
/**
 * What a combatant declared this round, frozen from the canonical sheet it was read from.
 * A runner's or an evader's declaration is empty: no attack and no Defense. Full Defense has no attack and one line over the whole pool.
 */
export type CombatDeclaration = {
  ran: boolean
  full: boolean
  aim: CombatAim | null
  frozen: CombatFrozenAim | null
  total: number
  lines: CombatDefenseLine[]
  sourceRevision: number
  /** Its maker went Out after declaring, or came back after Declare: no attack and no Defense from it this round. */
  stopped?: boolean
  /** Its Defense line has been rolled this round, so that part of the split is spent. */
  defenseRolled?: boolean
  /** A sheet change made the frozen split too big for the pool, and it was split again. */
  repaired?: boolean
  /** A wound took this round's Action Stage: no attack and no Defense. */
  lost?: true
  /** Evasive Movement spent this round's Action: no attack and no Defense, and nothing to declare. */
  evaded?: true
  unconscious?: true
  /** An NPC's maneuver numbers are the GM's: the shared copy names the secret that holds them. */
  secret?: string
}
export type Combatant = CombatantSelection & {
  /** Public eligibility projection of the sheet's active unconscious cards. */
  unconscious?: boolean
  /** The GM's Comatose or Dead condition, published from the sheet; absent for none. */
  condition?: LubecCondition
  /** On the ground (knocked down), published from the sheet's down card; absent when standing. */
  prone?: true
  /**
   * On the ground by a hold rather than a card: Top, who went down with Bottom (R4.1, R4.4). Stand and the fight's end
   * clear it; the pair ending does not.
   */
  grounded?: true
  /** What is in their hands, as anyone at the table can see it: what a Disarm can name. */
  held?: CombatHeldItem[]
  /** Hands an injury has taken out of use, published so a hold on that hand ends as the wound lands (R5.2). */
  handsOut?: CombatHand[]
  key: string
  ownerUserId: string
  name: string
  portraitPath: string
  speed: number
  armor: LubecArmorZone[]
  interactionSequence: number
  outReason: string | null
  /** An NPC the GM put on the players' side at setup. A label for the turn order only: who can target whom is unchanged. */
  ally?: true
  initiative?: CombatInitiative | null
  /** This round's Movement choice, once confirmed. */
  movement?: CombatMovement | null
  /** This round's approved declaration, or the automatic no-attack declaration. */
  declaration?: CombatDeclaration | null
  /** A submitted choice awaiting the GM; it does not advance the declaration order. */
  proposedDeclaration?: CombatDeclaration | null
  /** The GM returned this choice; the same combatant must choose again. */
  declarationRejected?: boolean
}
/** A hand by side. */
export type CombatHand = 'left' | 'right'
/** The kind of hold a pair is: a standing Clinch, or a Ground Fight. */
export type CombatPairKind = 'clinch' | 'ground'
/**
 * One active hold (R4.1): directed, one-to-one and fight-local. The holder (Clinch Holder, Ground Top) holds the
 * held (Clinch Held, Ground Bottom) at a positive Hold Level, read on its table as one row; the row's hand and arm
 * effects are stored as the concrete hands the hold takes and the arms it pins, so a step within the same row keeps them.
 */
export type CombatPair = {
  id: string
  kind: CombatPairKind
  holderKey: string
  heldKey: string
  level: number
  /** The row's stable id: C1, C2a, C2b, C3 or C4 for a Clinch. */
  row: string
  /** The holder's hands the hold occupies. */
  holderHands: CombatHand[]
  /** The held fighter's arms the hold pins: unusable, with anything in them kept in hand. */
  pinned: CombatHand[]
  /**
   * A Ground choke's countdown (the spec's choke countdown): rolled d4 when the choke started in `started`, due at the
   * end of round `due` while the same choke is kept on. Absent when no choke is on. `landed` is the round GC3 landed in,
   * `escalated` the round GC4 did, which it does once.
   */
  choke?: CombatChoke | null
}
export type CombatChoke = { started: number; due: number; roll: number; landed?: number; escalated?: number }

/** GC4 triggered at the end of `round` on Bottom (`heldKey`): one Body Save, rolled by Bottom's controller, still to come. */
export type CombatChokeSave = { id: string; heldKey: string; holderKey: string; round: number }
/** One thing in a combatant's hands, published for the table: a stack keeps its quantity. */
export type CombatHeldItem = { itemId: string; name: string; qty: number; hands: 'left' | 'right' | 'both' }
/** What the attacker picked: target, weapon and use, and at most one named Defense line from the same Handle pool. */
export type CombatAim = {
  targetKey: string
  weaponItemId: string
  attackId: string
  defense: { against: string; amount: number } | null
  /** Disarm names one held weapon or stack of the target's, by item id. */
  targetItemId?: string
}
/** The numbers frozen when the aim was accepted, with the sheet revision they were read from. */
export type CombatFrozenAim = {
  choice: LubecAttackChoice
  weaponName: string
  ranges: LubecWeaponRange[]
  handle: number
  skill: { name: string; bonus: number } | null
  total: number
  attack: number
  sourceRevision: number
  secret?: string
}
export type CombatAttackRange = { band: LubecRangeBand; modifier: number }
/** Under a card-set mode, both dice and why; absent on a single die. */
export type CombatRollDice = { dice?: number[]; mode?: 'advantage' | 'disadvantage'; because?: string | null }
export type CombatAttackRoll = { roll: number; attackNumber: number; hit: boolean; critical: boolean; quality: number | null; secret?: string } & CombatRollDice
/** The defender's grant-local split and its roll: what it kept, rolled under, and took off the quality. */
export type CombatDefenseRoll = { amount: number; full: boolean; value: number; roll: number; success: boolean; removes: number; secret?: string } & CombatRollDice
export type CombatCatchRoll = { chance: number; roll: number; success: boolean }
/** Where the hit landed (d100 on the start table, d10 for a paired part's side) and where the attacker moved it. */
export type CombatLanding = { table: string; startRoll: number; sideRoll: number | null; start: string; part: string | null; moved: number }
export type CombatStrengthRoll = { roll: number; strength: number; success: boolean; bonus: number } & CombatRollDice
/** Impact built from its parts; the table it is read on and what happens next. */
export type CombatImpact = { quality: number; base: number; strength: number | null; moved: number; armor: number; total: number; table: string }
/** One side's Strength roll in a maneuver's contest (Way A): at or under Strength, a success adds its tens digit. */
export type CombatContestSide = { roll: number; strength: number; success: boolean; contribution: number; secret?: string } & CombatRollDice
/**
 * A maneuver past its Handle roll and Defense: the attacker's Strength, then the target's, then what it did.
 * `impact` is Quality left + attacker's contribution - target's; `result` the table's words for the outcome.
 */
export type CombatManeuver = {
  attacker?: CombatContestSide | null
  target?: CombatContestSide | null
  /** The target could not roll (unconscious, Comatose or Dead): they add nothing. */
  targetIdle?: true
  impact?: number | null
  result?: string | null
  /** What a Disarm knocked loose, exactly as it went to the Floor. */
  moved?: { itemId: string; name: string; qty: number } | null
  /** A hold maneuver's Hold Level before and after it, and the row it now reads; `before` is absent for a new hold. */
  /** The hold before and after; `kind` says which kind of hold an ending was, since the pair itself is gone. */
  hold?: { before?: number; level: number; row: string | null; kind?: CombatPairKind } | null
  /** The new or changed hold waits on its holder's grip choice: the rolled level it offers rows up to. */
  grip?: { level: number; holderKey: string; mode: CombatGripMode; kind?: CombatPairKind } | null
  /** A Ground Break Free that went below 0: Bottom chooses Escape or Reverse at this level before the next turn (R4.5). */
  overshoot?: { level: number; reverse: boolean } | null
  /** A takedown's Slam: the raw Impact, the Blunt armor it lost at one zone, and the row the adjusted number read (R4.3). */
  slam?: CombatSlam | null
  /** A failed Tackle that wiped its tackler out: down, unheld (R4.3). */
  wipeout?: true
}
/** A takedown's armor step and Slam row; `side` is S4's d10 for the landing hand, odd left and even right. */
export type CombatSlam = { impact: number; zone: 'head' | 'torso'; armor: number; adjusted: number; row: string; side: number | null }
/**
 * What a grip choice settles: a new hold, a Tighten that changed rows, a hold a Break Free stepped down into a row that
 * asks something of its holder, or a Reversal from under a Ground hold, where the escaping fighter becomes Top.
 */
export type CombatGripMode = 'new' | 'tighten' | 'step' | 'reverse'
/** How a closed or waiting attack ended, for the outcome banner. */
export type CombatAttackOutcome = 'miss' | 'dodged' | 'caught' | 'dropped' | 'no-wound' | 'manual' | 'pending-wound' | 'wounded' | 'row-caught' | 'passed' | 'picked-up' | 'interrupted' | 'stopped' | 'succeeded' | 'failed' | 'released'
/** The wound table row a hit reached, and the Check or Save it asks the target for. */
export type CombatWoundRow = {
  group: string
  impact: number
  name: string
  text: string
  severity: LubecWoundSeverity
  trauma: number
  check: { kind: 'stat-check' | 'save'; against: 'Handle' | 'Body'; advantage: 'advantage' | 'normal' | 'disadvantage' } | null
  /** A located table's key; absent on a Dodgeball row, which keeps its own table. */
  table?: string
  /** The lasting injury the wound leaves. */
  injury?: string | null
  /** The d2 a two-wound row rolled, and so which wound it is. */
  choice?: number | null
  /** The wound puts the target Out (knocked unconscious). */
  out?: boolean
  /** A final row, landing as cards the app plays; a row without it is a provisional one resolved by hand. */
  final?: boolean
  /** Every Save or Check a final row asks the target for, in the order they are rolled; `check` is the first. */
  rolls?: CombatLandingRollSpec[]
}
/** What a landing roll decides. */
export type CombatLandingPurpose = 'fist-catch' | 'concussion' | 'prevention' | 'retention'
export type CombatLandingRollSpec = NonNullable<CombatWoundRow['check']> & { purpose: CombatLandingPurpose }
/** The target's ordinary core roll: at or under its number, with failure Stress as the core roller adds it. */
export type CombatCheckRoll = NonNullable<CombatWoundRow['check']> & { target: number; dice: number[]; result: number; success: boolean; stress: number; purpose?: CombatLandingPurpose; because?: string }
/** One part of a landed final wound's Results: Now, Next round, Recovery or Lasting, each a list of plain lines. */
export type CombatWoundSection = { label: string; items: string[] }
export type CombatAttack = {
  id: string
  grantId: string | null
  attackerKey: string
  step: string
  detached: LubecDetachedItem[]
  closed: boolean
  aim?: CombatAim | null
  frozen?: CombatFrozenAim | null
  range?: CombatAttackRange | null
  roll?: CombatAttackRoll | null
  /** The exact input a pending step waits on; the same attack, step and rolls resume once it is repaired. */
  repair?: string | null
  /** The defender's grant-local split while they choose it, shown to the table before the roll. */
  defenseSplit?: { amount: number; full: boolean; secret?: string } | null
  defense?: CombatDefenseRoll | null
  /** Quality left after Defense; the hit's reach. */
  net?: number | null
  catch?: CombatCatchRoll | null
  /** The catch chance once Defense stopped a catchable throw. */
  catchChance?: number | null
  /** The thrown item's name and own chance, kept for the catch card after the object has moved on. */
  catchItem?: { name: string; chance: number } | null
  landing?: CombatLanding | null
  strength?: CombatStrengthRoll | null
  impact?: CombatImpact | null
  outcome?: CombatAttackOutcome | null
  row?: CombatWoundRow | null
  check?: CombatCheckRoll | null
  /** The row's words for what happened, once applied. */
  rowOutcome?: string | null
  /** The Trauma the wound gave, once applied: a passed Body Save can lower the row's. */
  rowTrauma?: number | null
  /** Every landing Save and Check a final row made, in order; `check` is the first. */
  checks?: CombatCheckRoll[] | null
  /** A landed final wound's Results, by when each consequence happens. */
  rowSections?: CombatWoundSection[] | null
  /** The Stress the wound's landing rolls charged, and the Minimum Stress it rolled. */
  rowStress?: number | null
  rowMinimumStress?: number | null
  /** The wound this attack queued, so its delivery can say what the struck hand dropped. */
  woundId?: string | null
  /** A round attack's Results stay on screen until the GM moves the fight on. */
  continued?: boolean
  /** Top switched the G5 choke on or off at the start of this Action: once a turn (the choke countdown). */
  chokeSwitched?: true
  /** The target's Evasive Movement, when it took a penalty off this ranged attack. */
  evasion?: CombatEvasion | null
  /** A maneuver's Strength contest and result, once its Handle roll got through Defense. */
  maneuver?: CombatManeuver | null
  /**
   * Human Shield (R5.1): an outsider's kept miss at a Holder became one hit at Quality 0 on the Held fighter, who is
   * the attack's target from then on. The roll stays the miss it was.
   */
  shield?: { holderKey: string } | null
  /** A declared split that no longer fits its pool, held until its owner chooses a new Defense. */
  splitRepair?: { combatantKey: string; pool: number; was: number; against: string; attackSpent: boolean; secret?: string } | null
}
export type CombatState = {
  /** The roll log entries the command that wrote this state rolled; a viewer shows the state once their cards have revealed them. */
  revealRolls?: string[]
  round: number
  phase: string
  stageInstanceId: string
  combatants: Combatant[]
  floor: LubecDetachedItem[]
  attack: CombatAttack | null
  woundOutbox: CombatWound[]
  woundAcknowledgements: CombatWoundAcknowledgement[]
  pendingActions?: CombatPendingAction[]
  /** GC4 Body Saves triggered and not yet rolled; the round they wait in cannot end until each is. */
  chokeSaves?: CombatChokeSave[]
  /** Keys fastest first, set once every initiative is in. */
  order?: string[]
  /** Who has had their attack this round, fastest first. */
  attacked?: string[]
  /** The round's last finished attack, kept in view after the next one opens or the next round begins. */
  lastAttack?: CombatAttack | null
  /** Every Movement choice is in; the GM's workspace settles the stage by itself. */
  movementComplete?: boolean
  /** The GM's last range band per attacker, offered again but never applied without a press. */
  lastRanges?: Record<string, LubecRangeBand>
  /** Per combatant, the last round whose end still has a round window or countdown of theirs from this fight to process. */
  roundWatch?: Record<string, number>
  /** Every countdown a wound started this fight and the round whose end it falls due at, for the combat log. */
  countdowns?: { key: string; wound: string; kind: 'bleed' | 'critical'; dueRound: number }[]
  /** End has begun: every combatant's closing change is queued, and the fight ends once they are delivered. */
  closing?: boolean
  /** A hit that knocked its target out of striking reach: a reminder on that attacker's next melee aim at them, never a reach rule. */
  outOfReach?: { attackerKey: string; targetKey: string; round: number }[]
  /** Every active hold. A fighter is in at most one; a fight without the field has none. */
  pairs?: CombatPair[]
  /** Per combatant, the Movement and Action Stages wounds took, by round, and the latest card's name. */
  lost?: Record<string, { movement: number[]; action: number[]; reason: string; wound?: string }>
}
export type CombatFight = { status: 'live' | 'ended'; participantUserIds: string[]; state: CombatState }
export type CombatEnvelope = {
  id: string
  groupId: string
  campaignId: string
  fightId: string
  round: number
  phase: string
  stageInstanceId: string
  actorKey: string | null
  interactionSequence: number
  attackId?: string
  grantId?: string
  step?: string
}
export type CombatCommand = {
  envelope: CombatEnvelope
  seed: string
  payload: { type: string; [key: string]: unknown }
}
export type StartPayload = {
  type: 'start'
  combatants: CombatantSelection[]
  floor: FloorSelection[]
  /** Keys of selected NPCs fighting on the players' side. */
  allies?: string[]
  requireBody?: boolean
  /** Older queued commands used this field for the Body Save requirement, not a combat mode. */
  dodgeball?: boolean
}
export type CombatSheet = CombatantSelection & {
  name: string
  ownerUserId: string
  portraitPath: string
  sheet: LubecCharacterSheet
  /** The canonical revision this transaction read; absent outside a transaction. */
  revision?: number
}
export type CombatRecords = {
  activeFightId: string | null
  fight: CombatFight | null
  sheets: CombatSheet[]
  items: Map<string, LubecGmItem>
}
/**
 * The GM's half of the fight's state: each NPC maneuver number the shared state leaves out, by the
 * secret id the shared copy names. Only the GM reads or writes it, so a player's reads never reach it.
 */
export type CombatSecrets = { entries: Record<string, unknown> }
export type CombatAuthority = { userId: string; isGm: boolean }
export type CombatOutcome =
  | { ok: true; fightId: string; generatedIds: string[]; rolls: { purpose: string; ordinal: number; value: number }[] }
  | { ok: false; reason: string }
export type CombatPlan = {
  fight: CombatFight
  control?: string | null
  items: { id: string; value: LubecGmItem | null }[]
  logs: CombatLog[]
  /** Gear the actor's own sheet ends with; written under the sheet revision contract with the command. */
  sheets?: { selection: CombatantSelection; gear: LubecGear }[]
  /** Keyed card removals and counter changes, committed atomically with the fight and any gear changes. */
  sheetEffects?: { selection: CombatantSelection; removeEffects: string[]; stressDelta: number }[]
}
export type CombatHandler = (command: CombatCommand, records: CombatRecords, authority: CombatAuthority, entropy: CombatEntropy) => CombatPlan
