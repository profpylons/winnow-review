import { describe, expect, it } from 'vitest'
import { pairTests } from '../core/pairing'
import { python } from './python'
import { typescript } from './typescript'

const pair = (files: Record<string, string>) =>
  pairTests([typescript, python], Object.keys(files), (p) => files[p])
    .map((p) => `${p.test} → ${p.source} (${p.via})`)
    .sort()

describe('TypeScript pairing', () => {
  it('pairs a test with the source it is named after, beside it or one level out of __tests__', () => {
    expect(pair({ 'src/rules.ts': '', 'src/rules.test.ts': '', 'src/total.tsx': '', 'src/__tests__/total.ts': '' })).toEqual([
      'src/__tests__/total.ts → src/total.tsx (name)',
      'src/rules.test.ts → src/rules.ts (name)',
    ])
  })

  it('pairs tests in a parallel test tree by name and by what they import, including NodeNext .js specifiers', () => {
    const files = {
      'api/src/routes/feeds.ts': '',
      'api/src/services/aura.ts': '',
      'api/src/services/index.ts': '',
      'api/test/routes/feeds.test.ts': "import { feeds } from '../../src/routes/feeds.js'\nimport * as aura from '../../src/services/aura.js'\nimport x from 'vitest'",
      'api/test/all.test.ts': "const s = await import('../src/services')",
    }
    expect(pair(files)).toEqual([
      'api/test/all.test.ts → api/src/services/index.ts (import)',
      'api/test/routes/feeds.test.ts → api/src/routes/feeds.ts (name)',
      'api/test/routes/feeds.test.ts → api/src/services/aura.ts (import)',
    ])
  })

  it('follows imports through a test helper to the source it wraps, and never pairs the helper itself', () => {
    const files = {
      'api/src/app.ts': '',
      'api/test/app.ts': "import { app } from '../src/app'\nimport { seed } from './seed'",
      'api/test/seed.ts': "import { app } from './app'",
      'api/test/plugins/auth.test.ts': "import { testApp } from '../app'",
    }
    expect(pair(files)).toEqual(['api/test/plugins/auth.test.ts → api/src/app.ts (import)'])
  })

  it('never pairs a test with another test it imports, or with a package', () => {
    expect(pair({ 'a.test.ts': "import { helper } from './helpers.test'\nimport z from 'zod'", 'helpers.test.ts': '' })).toEqual([])
  })
})

describe('Python pairing', () => {
  it('pairs test_x.py and x_test.py with x.py beside them or one folder up', () => {
    expect(pair({ 'app/tax.py': '', 'app/tests/test_tax.py': '', 'app/rules.py': '', 'app/rules_test.py': '' })).toEqual([
      'app/rules_test.py → app/rules.py (name)',
      'app/tests/test_tax.py → app/tax.py (name)',
    ])
  })

  it('pairs by absolute and relative imports, including a submodule imported from its package', () => {
    const files = {
      'src/shop/billing/invoice.py': '',
      'src/shop/billing/__init__.py': '',
      'src/shop/cart.py': '',
      'tests/test_checkout.py': 'from shop.billing import invoice\nimport shop.cart\n',
      'src/shop/tests/test_local.py': 'from ..cart import total\n',
    }
    expect(pair(files)).toEqual([
      'src/shop/tests/test_local.py → src/shop/cart.py (import)',
      'tests/test_checkout.py → src/shop/billing/__init__.py (import)',
      'tests/test_checkout.py → src/shop/billing/invoice.py (import)',
      'tests/test_checkout.py → src/shop/cart.py (import)',
    ])
  })
})
