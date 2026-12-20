import { describe, expect, it } from 'vitest'
import { shortLabels } from '.'

describe('shortLabels', () => {
  it('keeps as many folders as it takes to tell files apart, and two where that is enough', () => {
    expect(shortLabels(['goto/api/src/app.ts', 'siren/api/src/app.ts', 'siren/api/src/openapi.ts'])).toEqual(['goto/api/src/app.ts', 'siren/api/src/app.ts', 'src/openapi.ts'])
  })
})
