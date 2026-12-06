import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LUBEC_DEATH_TABLE } from './deathReminders'
import { LUBEC_PANIC_TABLE } from './panicTable'
import { readLubecFinalTable } from './woundTables/finalMarkdown'
import { LUBEC_WOUND_TABLES } from './woundTables/index'
import { LUBEC_SLAM_TABLE, lubecSlamRowId } from './woundTables/slam'
import { LUBEC_CHOKE_TABLE } from './woundTables/choke'
import { CLINCH_ROWS, GROUND_ROWS } from '../../lubec/combat/engine/holdRows'

const document = readFileSync(new URL('../../../../docs/lubec/rules.md', import.meta.url), 'utf8')
const words = (text: string) => text.replaceAll('\u2014', '-').replaceAll('**', '').replace(/\s+/g, ' ').trim()

describe('the rules document supplied to chat', () => {
  const tables = Object.values(LUBEC_WOUND_TABLES).filter((table) => table.key !== 'dodgeball')

  it.each(tables)('$name has every final app row with its settled overrides', (table) => {
    const title = `### ${table.name === 'Thrown' ? 'Thrown Objects' : table.name} wound table`
    const start = document.indexOf(title)
    expect(start, title).toBeGreaterThan(-1)
    const end = document.indexOf('\n### ', start + title.length)
    const markdown = document.slice(start, end < 0 ? undefined : end)
      .replace(/^#### [^:]+: (.*)$/gm, '## $1')
    // The source parser recognises an initial bold d2 branch as an unnamed row.
    // Restore its punctuation before parsing; comparison below ignores that typography.
    const rows = readLubecFinalTable(markdown.replace(/\*\*(\d+) - /g, '**$1 \u2014 '))
    const actual = rows.map((row) => ({
      parts: row.parts, impact: row.impact, orMore: row.orMore, severity: row.severity, trauma: row.trauma,
      wound: words(row.name ? `${row.name}. ${row.prose}` : row.prose),
    }))
    const expected = table.locations.flatMap((location) => location.rows.map((row) => ({
      parts: [...location.parts], impact: row.impact, orMore: row.orMore ?? false, severity: row.severity, trauma: row.trauma,
      wound: words(row.name ? `${row.name}. ${row.text}` : row.text),
    })))
    expect(actual).toEqual(expected)
  })

  it('prints all current Panic rows and all adapted Death outcomes', () => {
    const panic = document.slice(document.indexOf('### Panic table'), document.indexOf('### Stress Recovery'))
    const actual = panic.split('\n').filter((line) => /^\| \d+ \|/.test(line)).map(words)
    expect(actual).toEqual(LUBEC_PANIC_TABLE.map((row) => words(`| ${row.roll} | **${row.name}.** ${row.text} |`)))
    const death = document.slice(document.indexOf('### Death Table'), document.indexOf('### Morale'))
    expect(death.split('\n').filter((line) => /^\| \d/.test(line)))
      .toEqual(LUBEC_DEATH_TABLE.map((row) => `| ${row.roll} | ${row.result} |`))
  })

  /** The cells of each table row under `heading`, up to the next heading. */
  const rowsUnder = (heading: string) => {
    const start = document.indexOf(`\n### ${heading}\n`)
    expect(start, heading).toBeGreaterThan(-1)
    const end = document.indexOf('\n### ', start + heading.length + 5)
    return document.slice(start, end < 0 ? undefined : end).split('\n')
      .filter((line) => /^\| [A-Z]+\d/.test(line))
      .map((line) => line.split('|').slice(1, -1).map((cell) => words(cell)))
  }
  const band = (min: number, max: number | null) => (max === null ? `${min}+` : min === max ? `${min}` : `${min}-${max}`)

  it('prints the Clinch and Ground Control rows the app reads, by stable id, band and name', () => {
    expect(rowsUnder('Clinch').map(([id, level, name]) => [id, level, name]))
      .toEqual(CLINCH_ROWS.map((row) => [row.id, band(row.min, row.max), row.label]))
    expect(rowsUnder('Pin / Mount and the ground').map(([id, level, name]) => [id, level, name]))
      .toEqual(GROUND_ROWS.filter((row) => row.id !== 'G5c').map((row) => [row.id, band(row.min, row.max), row.label]))
  })

  it('prints every Slam / Takedown row and both landing Choke rows with the app\'s own words', () => {
    expect(rowsUnder('Slam / Takedown table').map(([id, number, name, severity, trauma, effects]) => [id, number, name, severity, trauma.match(/\d+/)![0], effects]))
      .toEqual(LUBEC_SLAM_TABLE.locations[0].rows.map((row) => [lubecSlamRowId(row), `${row.impact}${row.orMore ? '+' : ''}`, row.name, row.severity, String(row.trauma), words(row.text)]))
    expect(rowsUnder('The choke').map(([id, , severity, trauma, effect]) => [id, severity, Number(trauma), effect]))
      .toEqual(LUBEC_CHOKE_TABLE.locations[0].rows.map((row) => [`GC${row.impact}`, row.severity, row.trauma, words(row.text)]))
  })
})
