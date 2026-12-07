import { brief, card, DAZED, dis, DROP_UNLESS, finalRow, MINOR_CONCUSSION, NO_EVASIVE, outcome, rests, TAKEN_DOWN, UNCONSCIOUS } from './build'
import type { LubecWoundCardSpec, LubecWoundNow } from './outcome'
import type { LubecWoundSeverity, LubecWoundTable, LubecWoundTableRow } from './types'

// The Slam / Takedown Table, as the reviewed grappling spec words it. A Tackle or a Trip / Throw reads it once, at
// the armor-adjusted number; every row also takes the target down, and the move decides who ends up holding whom.
// Its rows use the existing wound procedures for Dazed, the item drop, Minor Concussion and Knocked unconscious.

/** The spec the table comes from, as a saved wound records it. */
export const LUBEC_SLAM_CONTENT_VERSION = 'lubec-grappling-spec.md#slam--takedown-table'

/** The three body places a Slam reads: the armor zone it struck, or the hand S4 lands on. */
export const LUBEC_SLAM_PARTS = ['head', 'torso', 'hand'] as const

const r = (impact: number, severity: LubecWoundSeverity, trauma: number, name: string, text: string, now: LubecWoundNow[], cards: LubecWoundCardSpec[] = [], extras: Parameters<typeof finalRow>[7] = {}): LubecWoundTableRow =>
  finalRow(LUBEC_SLAM_CONTENT_VERSION, impact, severity, trauma, name, text, outcome([TAKEN_DOWN, ...now], cards), extras)

export const LUBEC_SLAM_TABLE: LubecWoundTable = {
  key: 'slam',
  name: 'Slam / Takedown',
  locations: [
    {
      parts: [...LUBEC_SLAM_PARTS],
      rows: [
        r(1, 'Minor', 0, 'Taken down', 'Posture only; no other effect', []),
        r(2, 'Minor', 0, 'Guard knocked aside', 'Defense rolls at Disadvantage through the end of the next round regardless of hand', [],
          [card('guard', 'Guard knocked aside', brief({ rolls: [dis('defense')] }))]),
        r(3, 'Minor', 0, 'Winded', 'Physical Checks at Disadvantage through the end of the next round', [],
          [card('winded', 'Winded', brief({ rolls: [dis('physical')] }))]),
        r(4, 'Minor', 0, 'Arm caught under you', 'Roll d10 for the landing side, odd left and even right. Drop what that hand holds to the Combat Floor unless the target succeeds on the existing item-retention Handle Check', [DROP_UNLESS]),
        r(5, 'Serious', 1, 'Breath knocked out', 'Dazed', [DAZED]),
        r(6, 'Serious', 1, 'Bruised ribs', 'Strength and Speed Checks at Disadvantage and no Evasive Movement until after 1 Long Rest', [],
          [card('ribs', 'Ribs', ...rests(1, { rolls: [dis('strength'), dis('speed')], restrictions: [NO_EVASIVE] }))]),
        r(7, 'Serious', 1, 'Head bounced off the floor', 'Minor Concussion. Make a Body Save: both outcomes are Dazed; failure also applies -10 Handle until 1 Long Rest', [], [],
          { concussion: MINOR_CONCUSSION }),
        r(8, 'Severe', 2, 'Slammed senseless', 'Knocked unconscious for 2d10 minutes and +1d5 Minimum Stress', [UNCONSCIOUS], [], { orMore: true }),
      ],
    },
  ],
}

/** S1 to S8, by the row's adjusted number. */
export const lubecSlamRowId = (row: Pick<LubecWoundTableRow, 'impact'>): string => `S${row.impact}`

/** The row an armor-adjusted number selects: 8 and above read S8. */
export const lubecSlamRow = (adjusted: number): LubecWoundTableRow =>
  LUBEC_SLAM_TABLE.locations[0].rows[Math.min(Math.max(1, adjusted), 8) - 1]
