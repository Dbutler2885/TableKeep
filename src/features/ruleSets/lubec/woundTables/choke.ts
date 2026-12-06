import { finalRow, outcome, UNCONSCIOUS } from './build'
import type { LubecWoundTable, LubecWoundTableRow } from './types'

// The Ground choke's countdown, as the reviewed grappling spec words it. GC1 and GC2 are the countdown itself, kept
// on the pair; GC3 is the one wound it lands, at the end of the round it falls due in while the same choke is still on.
// It uses the existing procedure for Knocked unconscious.

/** The spec the table comes from, as a saved wound records it. */
export const LUBEC_CHOKE_CONTENT_VERSION = 'lubec-grappling-spec.md#choke-countdown'

/** The one body place a choke reads. */
export const LUBEC_CHOKE_PART = 'neck'

export const LUBEC_CHOKE_TABLE: LubecWoundTable = {
  key: 'choke',
  name: 'Choke',
  locations: [
    {
      parts: [LUBEC_CHOKE_PART],
      rows: [
        finalRow(LUBEC_CHOKE_CONTENT_VERSION, 3, 'Serious', 1, 'Knocked unconscious', 'Knocked unconscious for 2d10 minutes with +1d5 Minimum Stress', outcome([UNCONSCIOUS])),
      ],
    },
  ],
}

/** GC3: the row a choke lands when it falls due. */
export const LUBEC_CHOKE_GC3: LubecWoundTableRow = LUBEC_CHOKE_TABLE.locations[0].rows[0]
