import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { MAX_ANCESTORS, continueTrail, crumb, type Crumb } from '../trail'

const labels = (t: Crumb[]) => t.map((c) => c.label)

const telemarketers = crumb('Telemarketers', '/sales/telemarketing')
const followUps = crumb('Follow-ups', '/sales/telemarketing/follow-ups?view=overdue')
const leads = crumb('Leads', '/sales/leads')
const ada = crumb('Ada Obi', '/sales/leads/a1')
const event = crumb('May masterclass', '/sales/masterclass/e1')

describe('breadcrumb trail', () => {
  it('shows a sidebar page where it sits, whatever came before', () => {
    const t = continueTrail([leads, ada], followUps, [telemarketers], [])
    assert.deepEqual(labels(t), ['Telemarketers', 'Follow-ups'])
  })

  it('continues from the page a lead was opened from, linking back with its filters', () => {
    const t = continueTrail([telemarketers, followUps], ada, null, [leads])
    assert.deepEqual(labels(t), ['Telemarketers', 'Follow-ups', 'Ada Obi'])
    assert.equal(t[1].href, '/sales/telemarketing/follow-ups?view=overdue')
  })

  it('falls back to where the page sits when nothing came before (a reload)', () => {
    assert.deepEqual(labels(continueTrail([], ada, null, [leads])), ['Leads', 'Ada Obi'])
  })

  it('keeps its ancestors when the same page changes filters or re-renders', () => {
    const before = [telemarketers, followUps, ada]
    const t = continueTrail(before, crumb('Ada Obi', '/sales/leads/a1?tab=calls'), null, [leads])
    assert.deepEqual(labels(t), ['Telemarketers', 'Follow-ups', 'Ada Obi'])
    assert.equal(t[2].href, '/sales/leads/a1?tab=calls')
  })

  it('cuts the trail when going back up to a page already on it', () => {
    const t = continueTrail([telemarketers, followUps, ada, event], ada, null, [leads])
    assert.deepEqual(labels(t), ['Telemarketers', 'Follow-ups', 'Ada Obi'])
  })

  it(`keeps at most ${MAX_ANCESTORS} crumbs before the page`, () => {
    const long = Array.from({ length: 6 }, (_, i) => crumb(`Page ${i}`, `/sales/leads/p${i}`))
    const t = continueTrail(long, event, null, [])
    assert.equal(t.length, MAX_ANCESTORS + 1)
    assert.deepEqual(labels(t), ['Page 2', 'Page 3', 'Page 4', 'Page 5', 'May masterclass'])
  })
})
