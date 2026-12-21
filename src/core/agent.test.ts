import { describe, expect, it } from 'vitest'
import { agentPrompt } from './agent'

describe('agentPrompt', () => {
  it('gives each note its file, lines and quoted code, and names the commit when lines count in an older one', () => {
    const prompt = agentPrompt('#7 Add tax', 'head000', [
      { id: '1', kind: 'agent', anchor: { path: 'a.ts', side: 'additions', start: 3, end: 5, rev: 'head000' }, lineText: '  return total  ', body: 'Round once.\nNot per line.', state: 'open' },
      { id: '2', kind: 'agent', anchor: { path: 'b.ts', side: 'deletions', start: 9, end: 9, rev: 'abc1234def' }, body: 'Keep this guard.', state: 'open' },
      { id: '3', kind: 'agent', body: 'Run the tests.', state: 'open' },
    ])
    expect(prompt).toBe(
      [
        'Review notes for #7 Add tax. Address each one:',
        '',
        '1. a.ts:3-5',
        '   > return total',
        '   Round once.',
        '   Not per line.',
        '',
        '2. b.ts:9 (removed lines) at abc1234',
        '   Keep this guard.',
        '',
        '3. General',
        '   Run the tests.',
        '',
      ].join('\n'),
    )
  })

  it('spells out the replacement a suggestion proposes', () => {
    const prompt = agentPrompt('#7 Add tax', 'head000', [
      { id: '1', kind: 'suggestion', anchor: { path: 'a.ts', side: 'additions', start: 3, end: 3, rev: 'head000' }, lineText: 'return total', body: '', original: ['return total'], replacement: ['return round(total)'], state: 'open' },
    ])
    expect(prompt).toContain('1. a.ts:3\n   > return total\n   Replace with:\n   ```\n   return round(total)\n   ```')
  })
})
