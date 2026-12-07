import { describe, expect, it } from 'vitest'
import { postureAllowsAny, postureRefusal } from './posture'

const melee = { ranged: false }
const ranged = { ranged: true }

describe('who may attack whom by posture', () => {
  it('lets standing attack anyone; from the ground only a ranged attack reaches someone standing', () => {
    expect(postureAllowsAny('standing', 'standing', [melee])).toBe(true)
    expect(postureAllowsAny('standing', 'prone', [melee])).toBe(true)
    expect(postureAllowsAny('prone', 'standing', [melee])).toBe(false)
    expect(postureAllowsAny('prone', 'standing', [melee, ranged])).toBe(true)
    expect(postureAllowsAny('prone', 'prone', [melee])).toBe(true)
  })

  it('says why, naming both fighters', () => {
    expect(postureRefusal({ name: 'Roy', posture: 'standing' }, { name: 'Dot', posture: 'prone' }, melee)).toBeNull()
    expect(postureRefusal({ name: 'Roy', posture: 'prone' }, { name: 'Dot', posture: 'standing' }, ranged)).toBeNull()
    expect(postureRefusal({ name: 'Roy', posture: 'prone' }, { name: 'Dot', posture: 'prone' }, melee)).toBeNull()
    expect(postureRefusal({ name: 'Roy', posture: 'prone' }, { name: 'Dot', posture: 'standing' }, melee)).toBe('Roy is on the ground: only a ranged attack reaches Dot, who is standing.')
  })
})
