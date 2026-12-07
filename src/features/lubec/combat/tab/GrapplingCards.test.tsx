// @vitest-environment jsdom
/**
 * The grappling cards as each seat sees them, on fights played through the engine: the two-sided Strength contest,
 * the holder's grip with its rows, drops, arms and Escape, the GM's Start in a hold and Release / Adjust hold, Top's
 * choke switch at Total lockdown, GC4's Body Save window, and the Disarm item picker.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { makeLubecDirectEntryCharacter } from '../../../ruleSets/lubec/directEntry'
import { act as step, bat, declaredRound, HERO, knife, maneuver, player, ROY, settledFight, sheetOf, sock, stateOf, withHold } from '../engine/grappleFixtures'
import { planCombatCommand } from '../engine/lifecycle'
import type { CombatAttack, CombatCommand, CombatPair, CombatRecords, CombatSheet, CombatState } from '../engine/types'
import type { AttackCommands } from './attackCommands'
import { ChokeSaveWindow } from './ChokeSaveWindow'
import { ChokeSwitch } from './ChokeSwitch'
import { CombatGmTools } from './CombatGmTools'
import type { CombatRosterRecords } from './combatFightCombatants'
import { ContestStep } from './ContestStep'
import { DisarmItemPicker } from './DisarmItemPicker'
import { DeclarationWords } from './DeclarationsPanel'
import { GripStep } from './GripStep'
import { SlamStep } from './ResultSteps'
import type { StepControls, StepProps } from './resultStepReads'

afterEach(cleanup)

const hero = (items: Record<string, unknown>[] = [sock, knife]) => sheetOf('hero', 'Wayne', 'character', items)
const roy = (items: Record<string, unknown>[] = []) => sheetOf('roy', 'Roy', 'npc', items)
const dale = () => sheetOf('dale', 'Dale', 'npc')

/** The sheet records a viewer can read: the GM every sheet, a player their own character. */
const record = (sheet: CombatSheet) => ({ ...makeLubecDirectEntryCharacter(sheet.sheetId, { userId: sheet.ownerUserId, username: 'someone' }), name: sheet.name, lubec: sheet.sheet })
const identity = (sheet: CombatSheet) => ({ id: sheet.sheetId, name: sheet.name, portraitPath: '', portraitUrl: null, portraitFocusX: 50, portraitFocusY: 50, tokenIcon: { icon: 'pawn', color: '#555555', size: 34 } })
const rosterOf = (records: CombatRecords, seat: 'gm' | 'player'): CombatRosterRecords => ({
  characters: records.sheets.filter((sheet) => sheet.kind === 'character').map(record),
  npcs: seat === 'gm' ? records.sheets.filter((sheet) => sheet.kind === 'npc').map((sheet) => ({ npc: identity(sheet), sheet: record(sheet) })) : [],
})

/** Every command the cards send, answered with `refusal`. */
function commandsOf(refusal: string | null = null) {
  const sent: { name: string; args: unknown[] }[] = []
  const commands = new Proxy({}, { get: (_target, name) => (...args: unknown[]) => { sent.push({ name: String(name), args }); return Promise.resolve(refusal) } }) as AttackCommands
  return { sent, commands }
}

/** The GM owns the NPCs; a player owns Wayne. */
function controlsOf(records: CombatRecords, seat: 'gm' | 'player', refusal: string | null = null, roster = rosterOf(records, seat)) {
  const { sent, commands } = commandsOf(refusal)
  const onActFor = vi.fn()
  const controls: StepControls = { owns: (key) => (seat === 'gm' ? !key.startsWith('character:') : key === HERO), isGm: seat === 'gm', commands, onActFor, roster, fightId: 'fight' }
  return { sent, controls, onActFor }
}

const attackOf = (records: CombatRecords): CombatAttack => stateOf(records).attack ?? stateOf(records).lastAttack!
const propsOf = (records: CombatRecords, controls: StepControls | null, active = true): StepProps => ({ state: stateOf(records), attack: attackOf(records), controls, active })
/** The attack with its maneuver changed, to read a card's words for another case. */
const patched = (records: CombatRecords, attack: Partial<CombatAttack>, state: Partial<CombatState> = {}): StepProps => ({ state: { ...stateOf(records), ...state }, attack: { ...attackOf(records), ...attack }, controls: null, active: false })
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const radio = (name: string | RegExp) => screen.getByRole('radio', { name }) as HTMLButtonElement
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const guard = { full: true, against: ROY }
const clinch = maneuver(HERO, 'clinch')

/** Roy Clinches Wayne, who guards against him, as far as `until`. */
function royClinches(royItems: Record<string, unknown>[] = [], until: 'strength' | 'resist' | 'grip' = 'grip', resist = 99) {
  let records = declaredRound(settledFight([hero(), roy(royItems), dale()]), guard, { aim: clinch })
  // A hand already full grabs at Disadvantage: two dice.
  records = step(records, { type: 'roll', actor: ROY, aim: clinch, dice: royItems.length ? [35, 32] : [32] }).records
  records = step(records, { type: 'defend', actor: HERO, by: player, split: { amount: 0 }, dice: [99] }).records
  if (until === 'strength') return records
  records = step(records, { type: 'strength', actor: ROY, dice: [21] }).records
  if (until === 'resist') return records
  return step(records, { type: 'resist', actor: HERO, by: player, dice: [resist] }).records
}

describe('the Strength contest card', () => {
  it('lets the GM roll Roy\'s Strength on his bar, with Wayne\'s side waiting its turn', () => {
    const records = royClinches([], 'strength')
    const { controls, sent } = controlsOf(records, 'gm')
    render(<ContestStep {...propsOf(records, controls)} />)
    expect(screen.getByText('Impact 1 or more gets Roy a hold on Wayne, at that Hold Level.')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Roy, attacking' }).textContent).toContain('Attacking')
    expect(screen.getByRole('region', { name: 'Wayne, resisting' }).textContent).toContain('Rolls after Roy.')
    fireEvent.click(button('Roll Strength'))
    expect(sent).toEqual([{ name: 'strength', args: [ROY, null] }])
  })

  it('gives Wayne his resistance roll on his own bar, and the GM his name to roll it for him', async () => {
    const records = royClinches([], 'resist')
    const mine = controlsOf(records, 'player', 'That roll is stale.')
    render(<ContestStep {...propsOf(records, mine.controls)} />)
    expect(screen.getByText('Strength roll: adds +2')).toBeTruthy()
    fireEvent.click(button('Roll Strength to resist'))
    expect(mine.sent).toEqual([{ name: 'resist', args: [HERO, null] }])
    expect(await screen.findByText('That roll is stale.')).toBeTruthy()
    cleanup()
    const gm = controlsOf(records, 'gm')
    render(<ContestStep {...propsOf(records, gm.controls)} />)
    expect(screen.getByText('Waiting for Wayne to roll')).toBeTruthy()
    fireEvent.click(button('Away from the table? Roll for Wayne'))
    expect(gm.onActFor).toHaveBeenCalledWith(HERO)
  })

  it('rolls without a bar when this viewer cannot read the roller\'s sheet', () => {
    const records = royClinches([], 'resist')
    const { controls } = controlsOf(records, 'player', null, { characters: [], npcs: [] })
    render(<ContestStep {...propsOf(records, controls)} />)
    expect(document.querySelector('.roll-controls')).toBeTruthy()
  })

  it('reads an NPC\'s concealed side by what it did, an idle target, and the settled verdict', () => {
    const records = royClinches([], 'grip', 50)
    render(<ContestStep {...propsOf(records, null, false)} />)
    expect(screen.getByText("Wayne slips Roy's grab.").className).toBe('verdict bad')
    expect(screen.getByText('Resistance: takes off 5')).toBeTruthy()
    cleanup()
    const hidden = attackOf(records).maneuver!
    render(<ContestStep {...patched(records, { maneuver: { ...hidden, attacker: { secret: 'x', contribution: 2 } as never, target: { secret: 'y', contribution: 3 } as never, result: null } })} />)
    expect(screen.getByText("The GM rolled it. Roy's Strength adds +2.")).toBeTruthy()
    expect(screen.getByText("The GM rolled it. Wayne's resistance −3.")).toBeTruthy()
    cleanup()
    render(<ContestStep {...patched(records, { maneuver: { ...hidden, target: null, targetIdle: true } })} />)
    expect(screen.getByText('Wayne cannot resist.')).toBeTruthy()
    expect(screen.getByText('Cannot resist: adds nothing')).toBeTruthy()
  })

  it('says what Impact does for every maneuver', () => {
    const records = royClinches([], 'strength')
    const why = (maneuverId: string, extra: Partial<CombatAttack> = {}, state: Partial<CombatState> = {}) => {
      const attack = attackOf(records)
      render(<ContestStep {...patched(records, { frozen: { ...attack.frozen!, choice: { ...attack.frozen!.choice, maneuver: maneuverId } }, ...extra }, state)} />)
      const text = document.querySelector('.check-why')!.textContent
      cleanup()
      return text
    }
    expect(why('pinMount')).toBe('Impact 1 or more pins Wayne under Roy on the ground, at that Hold Level. No Slam.')
    expect(why('tripThrow')).toContain('takes Wayne down, unheld')
    expect(why('tackle')).toContain('At -2 or less Roy wipes out.')
    expect(why('tighten')).toBe('Impact 1 or more adds to the Hold Level; anything less leaves the hold as it is.')
    const held: CombatPair = { id: 'pair-1', kind: 'ground', holderKey: HERO, heldKey: ROY, level: 4, row: 'G2', holderHands: [], pinned: ['left'] }
    expect(why('tighten', {}, { pairs: [held] })).toBe('Impact 1 or more adds to the Hold Level of 4; anything less leaves the hold as it is.')
    expect(why('breakFree', {}, { pairs: [held] })).toBe("Roy's Impact comes off the Hold Level of 4; at 0 both are down and unheld, and below 0 they Escape or Reverse. Wayne rolls nothing.")
    expect(why('breakFree', { maneuver: { hold: { before: 3, level: 0, row: null, kind: 'clinch' } } })).toBe("Roy's Impact comes off the Hold Level of 3; at 0 the Clinch ends. Wayne rolls nothing.")
    expect(why('breakFree', { maneuver: { grip: { level: 2, holderKey: HERO, mode: 'reverse', kind: 'ground' } } })).toContain('below 0 they Escape or Reverse')
    expect(why('breakFree')).toContain('at 0 the Clinch ends.')
    const wayne = stateOf(records).combatants.find((entry) => entry.key === HERO)!
    const holding = { combatants: stateOf(records).combatants.map((entry) => (entry === wayne ? { ...wayne, held: [{ itemId: 'darts', name: 'Dart', qty: 3, hands: 'left' as const }] } : entry)) }
    expect(why('disarm', { aim: { ...attackOf(records).aim!, targetItemId: 'darts' } }, holding)).toBe("Impact 1 or more knocks 3 × Dart out of Wayne's hands, onto the Floor.")
  })

  it('shows a Break Free as its one roll', () => {
    const records = royClinches([], 'strength')
    const attack = attackOf(records)
    render(<ContestStep {...patched(records, { frozen: { ...attack.frozen!, choice: { ...attack.frozen!.choice, maneuver: 'breakFree' } } })} />)
    expect(document.querySelector('.contest.one-sided')).toBeTruthy()
    expect(screen.getByText('Breaking free')).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Wayne, resisting' })).toBeNull()
  })
})

describe('the holder\'s grip', () => {
  it('offers the GM Roy\'s rows up to the Impact, asks which arm a new Arm tied up takes, and sends the pick', async () => {
    const records = royClinches()
    const { controls, sent } = controlsOf(records, 'gm', 'The hands changed. Choose the grip again.')
    render(<GripStep {...propsOf(records, controls)} />)
    expect(screen.getByText('Impact 5. Roy takes that hold, or a weaker one, which records a lower Hold Level.')).toBeTruthy()
    expect(screen.getAllByRole('radio').map((entry) => entry.textContent)).toEqual([
      'Collar grabClinch 2 · One hand', 'Arm tied upClinch 4 · One hand · ties up one arm', 'HeadlockClinch 4 · One hand', 'Bear hugClinch 5 · Both hands · pins both arms',
    ])
    expect(button('Take the hold').disabled).toBe(true)
    fireEvent.click(radio(/^Arm tied up/))
    expect(button('Take the hold').disabled).toBe(true)
    fireEvent.click(radio('Left arm'))
    fireEvent.click(button('Take the hold'))
    expect(sent).toEqual([{ name: 'grip', args: [ROY, { row: 'C2a', pin: 'left', drop: [] }] }])
    expect(await screen.findByText('The hands changed. Choose the grip again.')).toBeTruthy()
  })

  it('names what a two-handed row drops to the Floor, free', () => {
    const records = royClinches([bat])
    const { controls, sent } = controlsOf(records, 'gm')
    render(<GripStep {...propsOf(records, controls)} />)
    expect(radio(/^Bear hug/).textContent).toContain('drops the Bat, free')
    fireEvent.click(radio(/^Bear hug/))
    fireEvent.click(button('Take the hold'))
    expect(sent[0].args).toEqual([ROY, { row: 'C3', drop: ['bat'] }])
  })

  it('waits for the holder everywhere else, offers the GM an absent player\'s choice, and reads the result once taken', () => {
    const records = royClinches()
    const { controls } = controlsOf(records, 'player')
    render(<GripStep {...propsOf(records, controls)} />)
    expect(screen.getByText("Waiting for the GM to choose Roy's hold.")).toBeTruthy()
    cleanup()
    const gm = controlsOf(records, 'gm')
    const grip = attackOf(records).maneuver!.grip!
    render(<GripStep {...{ ...patched(records, { maneuver: { ...attackOf(records).maneuver, grip: { ...grip, holderKey: HERO } } }), controls: gm.controls, active: true }} />)
    expect(screen.getByText('Waiting for Wayne to choose the hold.')).toBeTruthy()
    fireEvent.click(button('Away from the table? Choose for Wayne'))
    expect(gm.onActFor).toHaveBeenCalledWith(HERO)
    cleanup()
    const taken = step(records, { type: 'grip', actor: ROY, row: 'C3' }).records
    render(<GripStep {...propsOf(taken, null, false)} />)
    expect(screen.getByText('Roy has Wayne in a Clinch: Clinch 5 · Bear hug.')).toBeTruthy()
    cleanup()
    render(<GripStep {...propsOf(records, controlsOf(records, 'gm', null, { characters: [], npcs: [] }).controls)} />)
    expect(screen.getByText("Reading Roy's sheet...")).toBeTruthy()
  })

  it('says what each kind of grip settles', () => {
    const records = royClinches()
    const grip = attackOf(records).maneuver!.grip!
    const why = (change: object, slam: object | null = null) => {
      render(<GripStep {...patched(records, { maneuver: { ...attackOf(records).maneuver, grip: { ...grip, ...change }, slam: slam as never } })} />)
      const text = document.querySelector('.check-why')!.textContent
      cleanup()
      return text
    }
    expect(why({ mode: 'reverse', holderKey: HERO })).toBe('Break Free went 5 past 0. Wayne escapes, leaving both down and unheld, or reverses onto Wayne at Hold Level 5 or a weaker hold.')
    expect(why({ mode: 'step' })).toBe('Break Free left Hold Level 5. Roy picks which hold it is now.')
    expect(why({ mode: 'tighten' })).toBe('Tighten reached Hold Level 5. Roy picks the hold; it never gets weaker.')
    expect(why({}, { impact: 5, zone: 'torso', armor: 0, adjusted: 5, row: 'S2', side: null })).toBe('Slam 5. Roy lands on top at Hold Level 5, or takes a weaker hold, which records a lower Hold Level. S2 stands either way.')
  })

  it('offers Bottom Escape or a Reversal below 0, and trapping an arm under a knee', () => {
    const downEffect = { id: 'down', name: 'Knocked down', cause: 'Sweep', steps: [{ modifiers: [], labels: [], until: 'combat-end' as const, restrictions: [{ kind: 'down' as const }] }] }
    const wayne = hero()
    const base = settledFight([{ ...wayne, sheet: { ...wayne.sheet, effects: [downEffect] } }, roy(), dale()])
    const held = withHold(base, { kind: 'ground', holderKey: ROY, heldKey: HERO, level: 2, row: 'G1', holderHands: ['left'], pinned: [] })
    const top = { ...held, fight: { ...held.fight!, state: { ...stateOf(held), combatants: stateOf(held).combatants.map((entry) => (entry.key === ROY ? { ...entry, grounded: true as const } : entry)) } } }
    let records = declaredRound(top, { aim: maneuver(ROY, 'breakFree') }, { full: true, against: HERO })
    records = step(records, { type: 'roll', actor: HERO, by: player, aim: maneuver(ROY, 'breakFree'), dice: [32] }).records
    records = step(records, { type: 'defend', actor: ROY, split: { amount: 0 }, dice: [99] }).records
    records = step(records, { type: 'strength', actor: HERO, by: player, dice: [21] }).records
    const { controls, sent } = controlsOf(records, 'player')
    render(<GripStep {...propsOf(records, controls)} />)
    expect(radio(/^Escape/).textContent).toBe('EscapeBoth down, unheld')
    fireEvent.click(radio(/^Mounted/))
    expect(screen.getByRole('radiogroup', { name: "Which of Roy's arms to trap under a knee" })).toBeTruthy()
    fireEvent.click(radio(/^Escape/))
    fireEvent.click(button('Escape'))
    expect(sent).toEqual([{ name: 'grip', args: [HERO, { row: 'escape', drop: [] }] }])
  })
})

/** A fight with Wayne, Roy and Dale, before initiative. */
function beforeInitiative(sheets = [hero(), roy(), dale()]): CombatRecords {
  const envelope = { id: 'start', groupId: 'g', campaignId: 'c', fightId: 'fight', round: 0, phase: 'setup', stageInstanceId: 'setup', actorKey: null, interactionSequence: 0 }
  const start: CombatCommand = { envelope, seed: 's', payload: { type: 'start', combatants: sheets.map(({ kind, sheetId }) => ({ kind, sheetId })), floor: [] } }
  return { activeFightId: 'fight', fight: planCombatCommand(start, { activeFightId: null, fight: null, sheets, items: new Map() }, { userId: 'gm', isGm: true }).fight, sheets, items: new Map() }
}

function gmTools(state: CombatState, tool: 'holds' | '' = 'holds', refusal: string | null = null) {
  const calls = { adjust: [] as unknown[][], start: [] as unknown[], tool: [] as string[] }
  render(<CombatGmTools tool={tool} onTool={(next) => calls.tool.push(next)} state={state} actingFor={null} onActFor={() => undefined} onStopActing={() => undefined}
    onAdjustHold={(...args) => { calls.adjust.push(args); return Promise.resolve(refusal) }} onStartHold={(hold) => { calls.start.push(hold); return Promise.resolve(refusal) }} />)
  return calls
}

describe('the GM\'s holds card', () => {
  it('starts the fight in a hold: who, the kind, a Hold Level the row reads, and the arm the row takes', async () => {
    const calls = gmTools(stateOf(beforeInitiative()), 'holds', 'Arm tied up takes one of Roy\'s hands.')
    expect(screen.getByRole('region', { name: 'Start in a hold' })).toBeTruthy()
    const [holding, heldBy] = screen.getAllByRole('combobox') as HTMLSelectElement[]
    expect(holding.value).toBe(HERO)
    fireEvent.change(holding, { target: { value: ROY } })
    expect(heldBy.value).toBe(HERO)
    fireEvent.click(radio('Ground'))
    fireEvent.click(radio('Clinch'))
    const level = screen.getByRole('spinbutton') as HTMLInputElement
    fireEvent.change(level, { target: { value: 'abc' } })
    expect(level.value).toBe('1')
    fireEvent.change(level, { target: { value: '200' } })
    expect(level.value).toBe('1')
    fireEvent.change(level, { target: { value: '3' } })
    expect(button('Start the hold').disabled).toBe(true)
    fireEvent.click(radio(/^Arm tied up/))
    expect(screen.getByRole('radiogroup', { name: "Which of Wayne's arms is tied up" })).toBeTruthy()
    fireEvent.click(radio('Left arm'))
    fireEvent.click(button('Start the hold'))
    expect(calls.start).toEqual([{ holderKey: ROY, heldKey: HERO, kind: 'clinch', level: 3, row: 'C2a', pin: 'left' }])
    expect(await screen.findByText("Arm tied up takes one of Roy's hands.")).toBeTruthy()
    fireEvent.change(level, { target: { value: '1' } })
    fireEvent.click(button('Start the hold'))
    expect(calls.start[1]).toEqual({ holderKey: ROY, heldKey: HERO, kind: 'clinch', level: 1, row: 'C1' })
  })

  it('corrects a hold in place, keeping its pinned arm, or releases it', async () => {
    const records = withHold(settledFight([hero(), roy(), dale()]), { holderKey: ROY, heldKey: HERO, level: 3, row: 'C2a', pinned: ['left'] })
    const calls = gmTools(stateOf(records))
    expect(screen.getByRole('region', { name: 'Release / Adjust hold' }).textContent).toContain('Roy holding Wayne · Clinch 3 · Arm tied up (left arm pinned)')
    fireEvent.click(button('Set the hold'))
    expect(calls.adjust).toEqual([['pair-1', { level: 3, row: 'C2a', pin: 'left' }]])
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '5' } })
    await flush()
    fireEvent.click(button('Set the hold'))
    expect(calls.adjust[1]).toEqual(['pair-1', { level: 5, row: 'C3' }])
    await flush()
    fireEvent.click(button('Release'))
    expect(calls.adjust[2]).toEqual(['pair-1', { release: true }])
  })

  it('names the card and its button by what the fight allows', () => {
    // Dottie and Dale are still free to start a hold of their own.
    const ground = withHold(beforeInitiative([hero(), sheetOf('dottie', 'Dottie', 'character'), roy(), dale()]), { kind: 'ground', holderKey: ROY, heldKey: HERO, level: 2, row: 'G1' })
    gmTools(stateOf(ground))
    expect(screen.getByRole('region', { name: 'Start in a hold · Release / Adjust hold' }).textContent).toContain('Roy on top of Wayne · Ground 2')
    expect(button('Close holds')).toBeTruthy()
    cleanup()
    const calls = gmTools(stateOf(beforeInitiative()), '')
    fireEvent.click(button('Start in a hold'))
    expect(calls.tool).toEqual(['holds'])
    cleanup()
    gmTools(stateOf(withHold(settledFight([hero(), roy(), dale()]), { holderKey: ROY, heldKey: HERO, level: 2, row: 'C1' })), '')
    expect(button('Release / Adjust hold')).toBeTruthy()
    cleanup()
    gmTools(stateOf(settledFight([hero(), roy(), dale()])), '')
    expect(screen.queryByRole('button', { name: /hold/ })).toBeNull()
    cleanup()
    gmTools(stateOf(settledFight([hero(), roy(), dale()])))
    expect(screen.getByText('Nobody is in a hold now.')).toBeTruthy()
  })
})

describe('Top\'s choke switch at Total lockdown', () => {
  const lockdown = (row: 'G5' | 'G5c', attack: Partial<CombatAttack> = {}, level = 7) => {
    const records = withHold(settledFight([hero(), roy(), dale()]), { kind: 'ground', holderKey: ROY, heldKey: HERO, level, row, holderHands: row === 'G5c' ? ['left', 'right'] : ['left'], ...(row === 'G5c' ? { choke: { started: 1, due: 4, roll: 3 } } : {}) })
    const full = { id: 'a', attackerKey: ROY, step: 'aim', closed: false, frozen: { choice: { maneuver: 'tighten' } }, ...attack } as unknown as CombatAttack
    const { sent, commands } = commandsOf()
    const royFighter = stateOf(records).combatants.find((entry) => entry.key === ROY)!
    render(<ChokeSwitch state={stateOf(records)} attack={full} attacker={royFighter} commands={commands} />)
    return sent
  }

  it('offers the choke instead of a declared maneuver, and letting it go while choking', () => {
    const sent = lockdown('G5')
    expect(screen.getByText(/One hand free, no choke on Wayne\. Choke instead: both hands, and a fresh d4 countdown\./)).toBeTruthy()
    fireEvent.click(button('Choke instead'))
    expect(sent).toEqual([{ name: 'chokeMode', args: [ROY, true] }])
    cleanup()
    const letGo = lockdown('G5c')
    expect(screen.getByText(/Choking Wayne with both hands: due at the end of round 4\. Let the choke go/)).toBeTruthy()
    fireEvent.click(button('Let the choke go'))
    expect(letGo).toEqual([{ name: 'chokeMode', args: [ROY, false] }])
  })

  it('locks the switch over a declared Attack and once chosen, and shows nothing off lockdown or past the aim', () => {
    lockdown('G5', { frozen: { choice: {} } as never })
    expect(button('Choke instead').disabled).toBe(true)
    expect(screen.getByText(/rules out the Attack declared/)).toBeTruthy()
    cleanup()
    lockdown('G5c', { chokeSwitched: true })
    expect(button('Let the choke go').disabled).toBe(true)
    expect(screen.getByText(/Chosen for this turn\./)).toBeTruthy()
    cleanup()
    lockdown('G5', {}, 6)
    expect(document.querySelector('.choke-switch')).toBeNull()
    lockdown('G5', { step: 'defense' })
    expect(document.querySelector('.choke-switch')).toBeNull()
  })
})

describe('GC4\'s Body Save window', () => {
  const waiting = (records: CombatRecords): CombatRecords => ({ ...records, fight: { ...records.fight!, state: { ...stateOf(records), chokeSaves: [{ id: 'save', heldKey: HERO, holderKey: ROY, round: 5 }] } } })

  it('gives Wayne his Body Save on his own bar, and the GM the wait and a way to roll it for him', () => {
    const records = waiting(settledFight([hero(), roy(), dale()]))
    const mine = controlsOf(records, 'player')
    render(<ChokeSaveWindow state={stateOf(records)} controls={mine.controls} />)
    expect(screen.getByRole('region', { name: 'Choked past out' }).textContent).toContain('Roy kept the choke on through the end of round 5.')
    expect(document.querySelector('.choke-save .allocation-bar')).toBeTruthy()
    fireEvent.click(button('Roll Body Save'))
    expect(mine.sent).toEqual([{ name: 'chokeSave', args: [HERO, null] }])
    cleanup()
    const gm = controlsOf(records, 'gm')
    render(<ChokeSaveWindow state={stateOf(records)} controls={gm.controls} />)
    expect(screen.getByText('Waiting for Wayne to roll')).toBeTruthy()
    fireEvent.click(button('Away from the table? Roll for Wayne'))
    expect(gm.onActFor).toHaveBeenCalledWith(HERO)
  })

  it('rolls without a bar when the sheet is not readable, and is gone with no Save waiting', () => {
    const records = waiting(settledFight([hero(), roy(), dale()]))
    render(<ChokeSaveWindow state={stateOf(records)} controls={controlsOf(records, 'player', null, { characters: [], npcs: [] }).controls} />)
    expect(document.querySelector('.choke-save .allocation-bar')).toBeNull()
    expect(button('Roll Body Save')).toBeTruthy()
    cleanup()
    render(<ChokeSaveWindow state={stateOf(settledFight([hero(), roy(), dale()]))} controls={controlsOf(records, 'player').controls} />)
    expect(document.querySelector('.choke-save')).toBeNull()
  })
})

describe('the Disarm item picker', () => {
  const state = (held: CombatState['combatants'][number]['held']) => {
    const base = stateOf(settledFight([hero(), roy(), dale()]))
    return { ...base, combatants: base.combatants.map((entry) => (entry.key === HERO ? { ...entry, held } : entry)) }
  }

  it('names each stack Wayne holds and the hands it is in', () => {
    const onItem = vi.fn()
    render(<DisarmItemPicker state={state([{ itemId: 'darts', name: 'Dart', qty: 3, hands: 'left' }, { itemId: 'bat', name: 'Bat', qty: 1, hands: 'both' }, { itemId: 'knife', name: 'Knife', qty: 1, hands: 'right' }])} targetKey={HERO} chosen="bat" disabled={false} onItem={onItem} />)
    expect(screen.getAllByRole('radio').map((entry) => entry.textContent)).toEqual(['3 × DartLeft hand', 'BatBoth hands', 'KnifeRight hand'])
    expect(radio(/^Bat/).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(radio(/^Knife/))
    expect(onItem).toHaveBeenCalledWith('knife')
  })

  it('says when there is nothing to knock loose, and waits for a target', () => {
    render(<DisarmItemPicker state={state([])} targetKey={HERO} chosen={null} disabled={false} onItem={() => undefined} />)
    expect(screen.getByText('Wayne holds nothing to knock loose.')).toBeTruthy()
    cleanup()
    render(<DisarmItemPicker state={state([])} targetKey={null} chosen={null} disabled={false} onItem={() => undefined} />)
    expect(document.querySelector('.disarm-pick')).toBeNull()
  })
})

describe('the Slam card', () => {
  /** Roy's takedown of Wayne, landed on the Slam row. */
  const slammed = (maneuverId: string, hold: object | null) => {
    const records = royClinches([], 'strength')
    const attack = attackOf(records)
    const row = { name: 'Winded', severity: 'Minor', trauma: 0, text: 'Out of breath.' }
    return patched(records, { frozen: { ...attack.frozen!, choice: { ...attack.frozen!.choice, maneuver: maneuverId } }, row: row as never, maneuver: { slam: { impact: 4, zone: 'torso', armor: 0, adjusted: 4, row: 'S2', side: 3 }, hold: hold as never } })
  }

  it('says who went down, and who stayed up or landed on top', () => {
    render(<SlamStep {...slammed('tripThrow', null)} />)
    expect(document.querySelector('.slam-down')!.textContent).toBe('Wayne is taken down, unheld. Roy stays standing.')
    cleanup()
    render(<SlamStep {...slammed('tackle', { level: 3, row: 'G2' })} />)
    expect(document.querySelector('.slam-down')!.textContent).toBe('Wayne is taken down with Roy on top.')
    cleanup()
    render(<SlamStep {...slammed('tackle', null)} />)
    expect(document.querySelector('.slam-down')!.textContent).toBe('Wayne and Roy are both down, unheld.')
    expect(screen.getByText('Out of breath.')).toBeTruthy()
  })
})

describe('a declaration as the table reads it', () => {
  const records = royClinches([], 'strength')
  const declared = (frozen: object, lines: object[] = [], extra: object = {}) => {
    render(<p><DeclarationWords state={stateOf(records)} declaration={{ ran: false, full: false, aim: clinch, frozen, lines, sourceRevision: 1, ...extra } as never} /></p>)
    const text = document.querySelector('p')!.textContent
    cleanup()
    return text
  }
  const choice = attackOf(records).frozen!.choice

  it('names the use, its attack number when shown, and its Defense lines', () => {
    expect(declared({ choice, weaponName: 'Clinch', attack: 46 }, [{ against: ROY, amount: 20 }])).toBe('Clinch Wayne. ATK 46; Defense 20 against Roy.')
    expect(declared({ choice, weaponName: 'Clinch', attack: 46 })).toBe('Clinch Wayne. ATK 46.')
    expect(declared({ choice, weaponName: 'Clinch' }, [{ against: ROY, amount: 20 }])).toBe('Clinch Wayne. Defense 20 against Roy.')
    expect(declared({ choice, weaponName: 'Clinch' })).toBe('Clinch Wayne.')
    expect(declared({ choice }, [{ against: ROY, amount: 46 }], { full: true })).toBe('Full Defense: no attack. Defense 46 Full against Roy.')
  })
})
