import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { FileGraphs, FunctionGraph } from '../core/callgraph'
import { createApp } from '../server/api'
import { loadPlugins } from '../server/config'
import { Repo } from '../server/git'
import { commit, git, isolateGit, tmp } from '../server/test-fixtures'

const tax = (version: string) => `from fancylib import fancy


def rate(region):
    return 0.2 ${version}


def total(amount, region):
    return amount * (1 + rate(region)) ${version}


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

const rateTests = `from app.tax import rate, total


def test_rate():
    assert rate("uk") == 0.2


def test_total():
    assert total(10, "uk") == 12
`

let server: Awaited<ReturnType<typeof createApp>>
let graphs: Record<string, FunctionGraph>
let added: FileGraphs['added']

beforeAll(async () => {
  isolateGit()
  const root = tmp()
  git(root, 'init', '-q', '-b', 'main')
  commit(root, 'base', { '.gitignore': '.venv\n', 'app/__init__.py': '', 'app/tax.py': tax(''), 'tests/test_cart.py': tests })
  git(root, 'checkout', '-q', '-b', 'feature')
  commit(root, 'change', { 'app/tax.py': tax('# v2'), 'tests/test_rate.py': rateTests })
  // An installed library, as a virtualenv holds it.
  const lib = join(root, '.venv', 'lib', 'python3.12', 'site-packages', 'fancylib')
  mkdirSync(lib, { recursive: true })
  writeFileSync(join(lib, '__init__.py'), 'def fancy(text):\n    return text\n')

  const repo = await Repo.open(root)
  server = await createApp({ repo, plugins: await loadPlugins(root), arg: 'main...feature', name: 'acme/shop', clientDir: root })
  const res = (await (await server.request('/api/plugins/callgraph/graphs?path=app/tax.py')).json()) as FileGraphs
  graphs = Object.fromEntries(res.functions.map((g) => [g.name, g]))
  added = res.added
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

  it('places each step at the use that makes it, names each library call, and marks the lines the change adds', () => {
    const toRate = graphs.rate.edges.find((e) => nameOf(graphs.rate, e.from) === 'total')!
    expect(toRate.at).toEqual({ line: 9, character: 25, length: 4 })
    expect(graphs['Cart.label'].edges.filter((e) => e.call).map((e) => e.call)).toEqual(['fancy'])
    expect(added['app/tax.py']).toContain(5)
  })

  it('spans a called function from its def to its last line, so its card unfolds whole', () => {
    expect(graphs.total.nodes.find((n) => n.name === 'rate')).toMatchObject({ kind: 'callee', line: 4, end: 5 })
  })

  it('cuts each changed function a test file reaches to that file\'s tests, for Tests → code', async () => {
    const res = (await (await server.request('/api/plugins/callgraph/graphs?tests=tests/test_rate.py')).json()) as FileGraphs
    const cut = Object.fromEntries(res.functions.map((g) => [g.name, g]))
    expect(Object.keys(cut)).toEqual(['rate', 'total'])
    expect(testsOf(cut.rate)).toEqual(['test_rate', 'test_total'])
    expect(cut.rate.edges.find((e) => nameOf(cut.rate, e.from) === 'total')!.tests).toBe(1)
  })

  it('serves only changed Python files of the review', async () => {
    expect((await server.request('/api/plugins/callgraph/graphs?path=tests/test_cart.py')).status).toBe(404)
  })
})
