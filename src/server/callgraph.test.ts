import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { FunctionGraph } from '../core/callgraph'
import { createApp } from './api'
import { loadPlugins } from './config'
import { Repo } from './git'
import { commit, git, isolateGit, tmp } from './test-fixtures'

const tax = (version: string) => `from fancylib import fancy


def rate(region):
    return 0.2 ${version}


def total(amount, region):
    return amount * (1 + rate(region))


def unused():
    return 1 ${version}


class Cart:
    def __init__(self, region):
        self.region = region ${version}

    def checkout(self, amount):
        return total(amount, self.region)

    def label(self):
        return fancy("cart") ${version}


class Basket:
    def describe(self):
        return self.kind()

    def kind(self):
        return "basket"


class GiftBasket(Basket):
    def kind(self):
        return "gift" ${version}
`

const tests = `from app.tax import Basket, Cart


def later(task):
    return task()


def test_checkout():
    assert Cart("uk").checkout(10) == 12


def test_handover():
    later(Cart("fr").label)


def test_describe():
    assert Basket().describe() == "basket"
`

let server: Awaited<ReturnType<typeof createApp>>
let graphs: Record<string, FunctionGraph>

beforeAll(async () => {
  isolateGit()
  const root = tmp()
  git(root, 'init', '-q', '-b', 'main')
  commit(root, 'base', { '.gitignore': '.venv\n', 'app/__init__.py': '', 'app/tax.py': tax(''), 'tests/test_cart.py': tests })
  git(root, 'checkout', '-q', '-b', 'feature')
  commit(root, 'change', { 'app/tax.py': tax('# v2') })
  // An installed library, as a virtualenv holds it.
  const lib = join(root, '.venv', 'lib', 'python3.12', 'site-packages', 'fancylib')
  mkdirSync(lib, { recursive: true })
  writeFileSync(join(lib, '__init__.py'), 'def fancy(text):\n    return text\n')

  const repo = await Repo.open(root)
  server = await createApp({ repo, plugins: await loadPlugins(root), arg: 'main...feature', name: 'acme/shop', clientDir: root })
  const res = await server.request('/api/callgraph?path=app/tax.py')
  graphs = Object.fromEntries(((await res.json()) as FunctionGraph[]).map((g) => [g.name, g]))
}, 60_000)

const testsOf = (g: FunctionGraph) => g.nodes.filter((n) => n.kind === 'test').map((n) => n.name).sort()
const nameOf = (g: FunctionGraph, id: string) => g.nodes.find((n) => n.id === id)!.name
function pathFrom(g: FunctionGraph, test: string) {
  const names = [test]
  for (let at = g.nodes.find((n) => n.name === test)!.id; at !== g.id; ) {
    at = g.edges.find((e) => e.from === at && e.tests > 0)!.to
    names.push(nameOf(g, at))
  }
  return names
}

describe('call graph', () => {
  it('shows how a test reaches a changed function, through the functions between', () => {
    expect(pathFrom(graphs.rate, 'test_checkout')).toEqual(['test_checkout', 'Cart.checkout', 'total', 'rate'])
  })

  it('shows no tests for a changed function that no test reaches', () => {
    expect(graphs.unused.tests).toBe(0)
  })

  it('reaches a constructor wherever its class is built, and a method a test hands over instead of calling', () => {
    expect(testsOf(graphs['Cart.__init__'])).toEqual(['test_checkout', 'test_handover'])
    expect(testsOf(graphs['Cart.label'])).toEqual(['test_handover'])
  })

  it('marks the step from a base class method to its override, which only some objects take', () => {
    const g = graphs['GiftBasket.kind']
    expect(testsOf(g)).toEqual(['test_describe'])
    expect(g.edges.filter((e) => e.override).map((e) => `${nameOf(g, e.from)} → ${nameOf(g, e.to)}`)).toEqual(['Basket.kind → GiftBasket.kind'])
  })

  it('ends calls at the library they leave the repository for', () => {
    expect(graphs['Cart.label'].nodes.filter((n) => n.kind === 'library').map((n) => n.name)).toEqual(['fancylib'])
  })

  it('serves only changed Python files of the review', async () => {
    expect((await server.request('/api/callgraph?path=tests/test_cart.py')).status).toBe(404)
  })
})
