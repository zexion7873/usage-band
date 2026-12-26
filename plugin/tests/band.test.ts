import type { On, SessionContextBreakdown, SessionCost, SessionMessage } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine, Mounted } from 'claude-code/testing'

import { bar } from '../hooks/bar'

const NOW = Date.parse('2026-10-06T00:00:00Z')

const BAND = {
  plugin: 'usage-band',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 3,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 3 },
    view: {},
  },
} as const

const BREAKDOWN = {
  categories: [
    { name: 'Messages', tokens: 50000, color: 'promptBorder', isDeferred: false, kind: 'used' },
    { name: 'System tools', tokens: 20000, color: 'inactive', isDeferred: false, kind: 'used' },
    { name: 'Free space', tokens: 100000, color: 'inactive', isDeferred: false, kind: 'free' },
  ],
  rawMaxTokens: 200000,
  isAutoCompactEnabled: true,
  autoCompactThreshold: 160000,
  apiUsage: { input_tokens: 4000, output_tokens: 900, cache_read_input_tokens: 70000, cache_creation_input_tokens: 10000 },
} as unknown as SessionContextBreakdown

const BREAKDOWN_1M = { ...BREAKDOWN, rawMaxTokens: 1_000_000 }

const engine = (on: On, breakdown = BREAKDOWN) => {
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.usage', () => ({
    value: {
      startedAt: NOW,
      context: { tokens: 84000, window: 200000, percent: 42, breakdown },
      rateLimits: [],
    },
  }))
  on('session.model', () => ({ value: 'm' }))
  on('classic.SessionStart', () => ({}))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('ui.render', ($, e) => $.ui.resolve(e).Box({}))
}

test('band shows context fill and each rate-limit window with time to reset', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 12, resetsAt: '2026-10-06T03:20:00Z' },
      { kind: 'seven_day', percentUsed: 89, resetsAt: '2026-10-08T21:00:00Z' },
    ],
    cost: { usd: 1.234 },
    changed: ['context', 'rateLimits'],
  })

  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const texts = (await terminal.findAll({ type: 'Text' })).map(t => t.text).join('|')
  expect(texts).toContain('compact in 76k')
  expect(texts).toContain('~$1.23')
  expect(texts).toContain('(3h20m)')
  expect(texts).toContain('(2d21h)')
  expect(texts).toContain('cache 83%')
  expect((await terminal.find({ type: 'Text', text: /^89%$/ }))?.props.color).toBe('warning')
  await terminal.unmount()

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const alts = (await desktop.findAll({ type: 'Svg' })).map(s => s.props.alt)
  expect(alts[0]).toBe(
    'ctx: compact in 76k · in context: 84k · auto-compact at: 160k · model window: 200k (42% used) · Messages about 50k · System tools about 20k',
  )
  // The reset clock is the machine's local time, so only its shape is pinned.
  expect(alts[1]).toMatch(/^5h: 12% used · time passed: 33% · reset: \d\d:\d\d · at reset: ~36%$/)
  expect(alts[2]).toMatch(
    /^wk: 89% used · time passed: 59% · reset: (Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d\d:\d\d · runs out: in ~12h14m$/,
  )
  // A card line is a name and a value in two columns; a warning colours both.
  expect((await desktop.find({ type: 'Text', text: /^runs out$/ }))?.props.color).toBe('warning')
  expect((await desktop.find({ type: 'Text', text: /^in ~12h14m$/ }))?.props.color).toBe('warning')
  expect((await desktop.find({ type: 'Text', text: /^at reset$/ }))?.props.color).toBeUndefined()
  expect((await desktop.find({ type: 'Text', text: /^~36%$/ }))?.props.color).toBeUndefined()
  const [ctx, fiveHour, wk] = await desktop.findAll({ type: 'Svg' })
  expect(wk?.props.isInteractive).toBeUndefined()
  // 84k of the way to 160k is 53%, 32 of 60 px, and nothing is drawn after the fill: the bar's end is the compact point.
  expect(ctx?.props.source).toContain('<rect y="2" width="32" height="8" rx="4" fill="#4177d0"/></svg>')
  expect(fiveHour?.props.source).toContain('<rect x="19" width="2" height="12" fill="#9c9c9c"/>')
  expect(await desktop.find({ type: 'Text', text: /^cache 83%$/ })).toBeDefined()
  expect(wk?.props.source).toContain('#bf882e')
  // wk's 59% pace tick sits inside its 89% fill: white across the fill, grey stubs above and below.
  expect(wk?.props.source).toContain(
    '<rect x="34" width="2" height="2" fill="#9c9c9c"/><rect x="34" y="2" width="2" height="8" fill="#fff"/><rect x="34" y="10" width="2" height="2" fill="#9c9c9c"/>',
  )
  expect((await desktop.find({ type: 'Text', text: /^89%$/ }))?.props.color).toBe('warning')
  expect((await desktop.find({ type: 'Text', text: /^compact in 76k$/ }))?.props.dimColor).toBe(true)
  expect(await desktop.find({ type: 'Text', text: /^2d21h$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^3h20m$/ })).toBeDefined()
  // The cost moved into cache's card: it grows without bound and pushed itself off the row, whose figures are the tabular ones.
  const costs = await desktop.findAll({ type: 'Text', text: /^~\$1\.23$/ })
  expect(costs.map(t => t.props.tabular)).toEqual([undefined])
  // The card is the cache's own: its title and the three counts behind the percent, then the cost.
  expect(await desktop.find({ type: 'Text', text: /^cache: 83% read$/ })).toBeDefined()
  for (const [name, value] of [['read', '70k'], ['written', '10k'], ['not cached', '4k']] as const) {
    expect(await desktop.find({ type: 'Text', text: new RegExp(`^${name}$`) })).toBeDefined()
    expect(await desktop.find({ type: 'Text', text: new RegExp(`^${value}$`) })).toBeDefined()
  }
  expect(await desktop.find({ type: 'Text', text: /^cost$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^based on$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^API prices$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^on a plan$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^limits or credits$/ })).toBeDefined()
  // Lines that are always there read as plain text; a grey square marks one that comes and goes (the forecast here),
  // so the cost card has none. ctx's ranked categories keep their colours.
  const squares = (await desktop.findAll({ type: 'Text', text: /^■ $/ })).map(s => s.props.color)
  const grey = '#97958d'
  expect(squares).toEqual(['#3987e5', '#d95926', grey, grey])
  await desktop.unmount()
})

test('a tick level with the fill, or on an empty bar, keeps its own colour', async () => {
  // 66% and 67% both land on pixel 40: the fill has reached the tick, not passed it.
  expect(bar(66, [{ percent: 67, color: '#9c9c9c' }])).toContain('<rect x="39" width="2" height="12" fill="#9c9c9c"/>')
  expect(bar(0, [{ percent: 0, color: '#9c9c9c' }])).toContain('<rect x="0" width="2" height="12" fill="#9c9c9c"/>')
  expect(bar(0, [{ percent: 0, color: '#9c9c9c' }])).not.toContain('#fff')
  // 68% ends on pixel 41, the tick's own last pixel: now the fill covers it whole.
  expect(bar(68, [{ percent: 67, color: '#9c9c9c' }])).toContain('<rect x="39" y="2" width="2" height="8" fill="#fff"/>')
})

test('a full window, or one past its limit, draws its fill and its tick inside the bar', async () => {
  expect(bar(50, [{ percent: 100, color: '#c04742' }])).toContain('<rect x="58" width="2" height="12" fill="#c04742"/>')
  expect(bar(120, [])).toContain('<rect y="2" width="60" height="8" rx="4" fill="#c04742"/>')
})

test('a bar is blue under 75%, amber from 75% and red from 90%', async () => {
  for (const [percent, color] of [[74, '#4177d0'], [75, '#bf882e'], [89, '#bf882e'], [90, '#c04742']] as const) {
    expect(bar(percent, [])).toContain(`rx="4" fill="${color}"/>`)
  }
})

test('on the light theme a pace tick darkens, and nothing else changes colour', async () => {
  const svg = bar(70, [{ percent: 40, color: '#9c9c9c' }, { percent: 90, color: '#c04742' }])
  expect(svg).toContain('<style>@media (prefers-color-scheme: light){rect[fill="#9c9c9c"]{fill:#6b6b6b}}</style>')
  expect(svg.match(/@media/g)).toHaveLength(1)
})

test('band keeps what the plugins beneath it drew', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('ui.render', ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    return Box({ children: Text({ children: 'beneath' }) })
  })
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [],
    changed: ['context'],
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /^beneath$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^42%$/ })).toBeDefined()
    // Newer engines stack each plugin's row themselves, so only the band's own column shows whether it kept what next(e) gave it:
    // that comes first in the column, ahead of the meters.
    const drawn = await ui.findAll({})
    const column = drawn.map(d => d.type === 'Box' && d.props.flexDirection === 'column' && d.text.includes('84k/200k')).lastIndexOf(true)
    expect(column).toBeGreaterThanOrEqual(0)
    expect(drawn[column + 1]?.text).not.toContain('84k/200k')
    await ui.unmount()
  }
})

test('reset countdown keeps moving while the session sits idle', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 12, resetsAt: '2026-10-06T03:20:00Z' }],
    changed: ['context', 'rateLimits'],
  })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^3h20m$/ })).toBeDefined()
  await clock.advance(60_000)
  expect(await ui.find({ type: 'Text', text: /^3h19m$/ })).toBeDefined()
  await clock.advance(9 * 60_000)
  expect(await ui.find({ type: 'Text', text: /^3h10m$/ })).toBeDefined()
  await ui.unmount()
})

test('a window an idle session sat past the reset of reads reset and a dash, not its old fill or a 0 it never read', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 89, resetsAt: '2026-10-06T03:20:00Z' }],
    changed: ['context', 'rateLimits'],
  })
  await clock.advance(3 * 3_600_000 + 30 * 60_000)

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await desktop.find({ type: 'Text', text: /^reset$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^89%$/ })).toBeUndefined()
  // Other sessions on the account may have spent since the reset: 0% would be a reading nobody took.
  expect(await desktop.find({ type: 'Text', text: /^0%$/ })).toBeUndefined()
  expect(await desktop.find({ type: 'Text', text: /^—$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^0m$/ })).toBeUndefined()
  const [, fiveHour] = await desktop.findAll({ type: 'Svg' })
  expect(fiveHour?.props.source).not.toContain('#9c9c9c')
  expect(fiveHour?.props.alt).toMatch(/^5h: reset · reset: \d\d:\d\d · new number: after next message$/)
  await desktop.unmount()

  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const line = (await terminal.findAll({ type: 'Text' })).map(t => t.text).join('')
  expect(line).toContain('5h — (reset)')
  expect(line).not.toContain('5h 0%')
  await terminal.unmount()
})

test('rate-limit figures read whole percents, and minutes alone under an hour', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 23.5, resetsAt: '2026-10-06T00:45:00Z' }],
    changed: ['context', 'rateLimits'],
  })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await desktop.find({ type: 'Text', text: /^23%$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^45m$/ })).toBeDefined()
  await desktop.unmount()

  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const texts = (await terminal.findAll({ type: 'Text' })).map(t => t.text).join('|')
  expect(texts).toContain('23%')
  expect(texts).toContain('(45m)')
  await terminal.unmount()
})

const measureFiveHour = ($: Engine, percentUsed: number, resetsAt: string) =>
  $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [
      { kind: 'five_hour', percentUsed, resetsAt },
      { kind: 'seven_day', percentUsed: 89, resetsAt: '2026-10-08T21:00:00Z' },
    ],
    changed: ['context', 'rateLimits'],
  })

const submit = ($: Engine, text: string, kind: 'composer' | 'bridge' | 'sdk' | 'peer' | 'task-notification') =>
  $.prompt.submit({ text, wait: false, origin: { kind } })

const terminalLine = async (ui: Mounted<'terminal', 'AbovePrompt'>) =>
  (await ui.findAll({ type: 'Text' })).filter(t => t.props.wrap !== undefined).map(t => t.text)

test('a rate-limit window shows how far it moved since your last message, until a reading replaces it', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  const line = (fiveHour: string) => [`ctx compact in 76k · 5h ${fiveHour} (3h20m) · wk 89% (2d21h) · cache 83%`]
  await measureFiveHour($, 12, '2026-10-06T03:20:00Z')
  await submit($, 'go', 'composer')
  // A measure fires as the window crosses a whole point mid-turn, and again as the turn ends.
  await measureFiveHour($, 13, '2026-10-06T03:20:00Z')
  await measureFiveHour($, 13, '2026-10-06T03:20:00Z')

  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await terminalLine(terminal)).toEqual(line('13% +1%'))
  // Dim on both surfaces: a bright step outshines the reading it belongs to.
  expect((await terminal.find({ type: 'Text', text: /^ \+1%$/ }))?.props.dimColor).toBe(true)

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const [, fiveHour, wk] = await desktop.findAll({ type: 'Svg' })
  expect(fiveHour?.props.alt).toMatch(/^5h: 13% used · time passed: 33% · reset: \d\d:\d\d · at reset: ~39% · since last message: \+1%$/)
  expect(wk?.props.alt).not.toContain('since last message')
  expect(await desktop.find({ type: 'Text', text: /^since last message$/ })).toBeDefined()
  // 5h's step on the row and as its card's value; wk, which did not move, has neither.
  expect((await desktop.findAll({ type: 'Text', text: /^\+/ })).map(t => [t.text, t.props.dimColor])).toEqual([['+1%', true], ['+1%', true]])
  await desktop.unmount()

  // A background agent's report starts a main turn of its own, through a submission that is not yours.
  await submit($, '<agent-message from="a1">', 'task-notification')
  await $.turn.start({ text: '<agent-message from="a1">', turnId: 'w1' })
  // A reading with a decimal keeps it.
  await measureFiveHour($, 13.4, '2026-10-06T03:20:00Z')
  expect(await terminalLine(terminal)).toEqual(line('13% +1.4%'))

  await submit($, 'again', 'sdk')
  expect(await terminalLine(terminal)).toEqual(line('13% +1.4%'))
  await measureFiveHour($, 13.4, '2026-10-06T03:20:00Z')
  expect(await terminalLine(terminal)).toEqual(line('13%'))
  await terminal.unmount()
})

test("a window's card says how long the rest lasts at the speed of a burst, and only while it lasts", async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  const alt = async () => {
    const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const [, fiveHour] = (await desktop.findAll({ type: 'Svg' })).map(s => s.props.alt)
    await desktop.unmount()
    return fiveHour
  }
  await measureFiveHour($, 12, '2026-10-06T03:20:00Z')
  // Three rises four minutes apart span eight minutes: too short to call a speed.
  for (const pct of [13, 14, 15]) {
    await clock.advance(4 * 60_000)
    await measureFiveHour($, pct, '2026-10-06T03:20:00Z')
  }
  expect(await alt()).not.toContain('at this speed')

  // Rises at 4, 8, 12 and 16 min: 3 points in 12 min, so the 84 left last 336 min.
  await clock.advance(4 * 60_000)
  await measureFiveHour($, 16, '2026-10-06T03:20:00Z')
  expect(await alt()).toMatch(/^5h: 16% used · time passed: 39% · reset: \d\d:\d\d · at reset: ~41% · at this speed: ~5h36m left$/)
  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await desktop.find({ type: 'Text', text: /^at this speed$/ }))?.props.color).toBeUndefined()
  // A grey square each for 5h's forecast, 5h's speed and wk's run-out, after ctx's two ranks.
  const grey = '#97958d'
  expect((await desktop.findAll({ type: 'Text', text: /^■ $/ })).map(s => s.props.color)).toEqual(['#3987e5', '#d95926', grey, grey, grey])
  // In the card only: the meter keeps its calm colour, the terminal line its figures, and only wk's run-out toasts.
  expect((await desktop.find({ type: 'Text', text: /^16%$/ }))?.props.dimColor).toBe(true)
  await desktop.unmount()
  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await terminalLine(terminal)).toEqual(['ctx compact in 76k · 5h 16% (3h4m) · wk 89% (2d20h) · cache 83%'])
  await terminal.unmount()
  expect(toasts.filter(t => !t.startsWith('wk '))).toEqual([])

  // Within the gap the figure holds; 16 min with no rise ends a 5h burst, and a rise after that starts a new one.
  await clock.advance(5 * 60_000)
  expect(await alt()).toContain('at this speed: ~5h36m left')
  await clock.advance(11 * 60_000)
  expect(await alt()).not.toContain('at this speed')
  await clock.advance(4 * 60_000)
  await measureFiveHour($, 17, '2026-10-06T03:20:00Z')
  expect(await alt()).not.toContain('at this speed')
})

const fiveHourCard = async ($: Engine) => {
  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const [, fiveHour] = (await desktop.findAll({ type: 'Svg' })).map(s => s.props.alt)
  await desktop.unmount()
  return fiveHour
}

test('a burst is a chain of rises each close to the one before; two rises are not one', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  await measureFiveHour($, 12, '2026-10-06T03:20:00Z')
  for (const pct of [13, 14]) {
    await clock.advance(12 * 60_000)
    await measureFiveHour($, pct, '2026-10-06T03:20:00Z')
  }
  expect(await fiveHourCard($)).not.toContain('at this speed')
  // Rises at 12, 24, 36 and 48 min: the chain spans 36 min for 3 points, so the 84 left last 1008 min.
  for (const pct of [15, 16]) {
    await clock.advance(12 * 60_000)
    await measureFiveHour($, pct, '2026-10-06T03:20:00Z')
  }
  expect(await fiveHourCard($)).toContain('at this speed: ~16h48m left')
})

test('the speed reads the newest 16 rises, and a rise of tenths is no rise', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  await measureFiveHour($, 12, '2026-10-06T03:20:00Z')
  // 13 to 28 every 4 min, then 29 and 30 a minute apart: the kept 16 run from 15 at 12 min to 30 at 66 min,
  // 15 points in 54 min, so the 70 left last 252 min.
  for (let pct = 13; pct <= 28; pct++) {
    await clock.advance(4 * 60_000)
    await measureFiveHour($, pct, '2026-10-06T03:20:00Z')
  }
  for (const pct of [29, 30]) {
    await clock.advance(60_000)
    await measureFiveHour($, pct, '2026-10-06T03:20:00Z')
  }
  expect(await fiveHourCard($)).toContain('at this speed: ~4h12m left')

  // A new window whose turn ends read 2.1, 2.4, 2.7 and 2.9 a few minutes apart never passed a whole point.
  await measureFiveHour($, 2, '2026-10-06T05:25:00Z')
  for (const pct of [2.1, 2.4, 2.7, 2.9]) {
    await clock.advance(5 * 60_000)
    await measureFiveHour($, pct, '2026-10-06T05:25:00Z')
  }
  expect(await fiveHourCard($)).not.toContain('at this speed')
})

test('a burst that a reset interrupts starts over, and a spend limit gets a speed too', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  for (const pct of [12, 13, 14, 15, 16]) {
    await measureFiveHour($, pct, '2026-10-06T03:20:00Z')
    await clock.advance(5 * 60_000)
  }
  await measureFiveHour($, 1, '2026-10-06T05:25:00Z')
  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await desktop.findAll({ type: 'Svg' }))[1]?.props.alt).not.toContain('at this speed')
  await desktop.unmount()

  // A spend limit has no span, so no forecast; its rises at 20, 40 and 60 min still give 4 points in 40 min.
  const spend = (percentUsed: number) =>
    $.session.measure({
      context: { tokens: 84000, window: 200000, percent: 42 },
      rateLimits: [{ kind: 'spend_limit', percentUsed, resetsAt: '2026-10-26T00:00:00Z' }],
      changed: ['context', 'rateLimits'],
    })
  await spend(10)
  for (const pct of [12, 14, 16]) {
    await clock.advance(20 * 60_000)
    await spend(pct)
  }
  const spendAlt = async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const [, alt] = (await ui.findAll({ type: 'Svg' })).map(s => s.props.alt)
    await ui.unmount()
    return alt
  }
  expect(await spendAlt()).toMatch(/^spend: 16% used · reset: [A-Z][a-z]{2} \d{1,2} \d\d:\d\d · at this speed: ~14h0m left$/)
  // Its burst holds for an hour without a rise, then ends.
  await clock.advance(59 * 60_000)
  expect(await spendAlt()).toContain('at this speed: ~14h0m left')
  await clock.advance(2 * 60_000)
  expect(await spendAlt()).not.toContain('at this speed')

  // A new burst that reaches the limit has nothing left to last.
  for (const pct of [18, 20, 100]) {
    await spend(pct)
    await clock.advance(20 * 60_000)
  }
  expect(await spendAlt()).not.toContain('at this speed')
})

// usage() answers the account's live reading: what this process's latest response reported.
const liveEngine = (on: On) => {
  const live = { wk: 40, fiveHour: 10, spend: 30, wkResetsAt: '2026-10-08T21:00:00Z', reads: 0 }
  const limits = (wk: number, fiveHour: number, spend: number, wkResetsAt = '2026-10-08T21:00:00Z') => [
    { kind: 'five_hour', percentUsed: fiveHour, resetsAt: '2026-10-06T03:20:00Z' },
    { kind: 'seven_day', percentUsed: wk, resetsAt: wkResetsAt },
    { kind: 'spend_limit', percentUsed: spend, resetsAt: '2026-10-26T00:00:00Z' },
  ]
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.usage', () => {
    live.reads++
    return {
      value: {
        startedAt: NOW,
        context: { tokens: 84000, window: 200000, percent: 42, breakdown: BREAKDOWN },
        rateLimits: limits(live.wk, live.fiveHour, live.spend, live.wkResetsAt),
      },
    }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('classic.SessionStart', () => ({}))
  on('session.model', () => ({ value: 'm' }))
  on('turn.step', async function* (_, e) {
    const usage = { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 70000, cache_creation_input_tokens: 13000, model: 'm' }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage }
  })
  on('ui.render', ($, e) => $.ui.resolve(e).Box({}))
  return {
    live,
    measure: ($: Engine, wk: number, fiveHour = live.fiveHour, spend = live.spend, wkResetsAt?: string) =>
      $.session.measure({
        context: { tokens: 84000, window: 200000, percent: 42 },
        rateLimits: limits(wk, fiveHour, spend, wkResetsAt),
        changed: ['rateLimits'],
      }),
  }
}

const mainStep = async ($: Engine) => {
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 3 })
  for await (const _ of stream);
}

const steps = async ($: Engine) => {
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const shown = (await ui.findAll({ type: 'Text', text: /^\+/ })).map(t => t.text)
  await ui.unmount()
  return shown
}

test("after a quiet stretch, +N% counts from your message's first response, not from before other sessions spent", async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const { live, measure } = liveEngine(on)
  await measure($, 40)
  // 20 min with no response here while another session spends 3 wk points and 2 of 5h; the first response reports them.
  await clock.advance(20 * 60_000)
  await submit($, 'one line', 'composer')
  live.wk = 43
  live.fiveHour = 12
  await mainStep($)
  // The turn's second response moves 2 more points and no crossing fires before the turn ends.
  live.wk = 45
  await mainStep($)
  await measure($, 45)
  expect(await steps($)).toEqual(['+2%', '+2%'])

  // Another quiet 20 min, and this time a crossing lands before the first response: it has nothing to count from.
  await clock.advance(20 * 60_000)
  await submit($, 'again', 'composer')
  await measure($, 47)
  expect(await steps($)).toEqual([])
  live.wk = 47
  await mainStep($)
  await measure($, 47)
  expect(await steps($)).toEqual([])
  // That response is where the count starts, though the crossing came before it.
  await measure($, 49)
  expect(await steps($)).toEqual(['+2%', '+2%'])
})

test('after /clear, /resume or /branch the reading carries no date, so your next message counts from its first response', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const { live, measure } = liveEngine(on)
  await measure($, 40)
  await clock.advance(5 * 60_000)
  // The re-read holds this process's last reading, 40; other sessions have spent 3 since.
  await $.classic.SessionStart({ source: 'clear' })
  await submit($, 'new task', 'composer')
  live.wk = 43
  await mainStep($)
  await measure($, 43)
  expect(await steps($)).toEqual([])
})

test("a main-thread response dates the reading, so a message soon after it keeps today's base", async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const { live, measure } = liveEngine(on)
  await measure($, 40)
  await submit($, 'go', 'composer')
  // A response 15 min in with no crossing; the next message 5 min later is no quiet stretch.
  await clock.advance(15 * 60_000)
  live.wk = 40.6
  await mainStep($)
  await clock.advance(5 * 60_000)
  await submit($, 'and', 'composer')
  live.wk = 43
  await mainStep($)
  await measure($, 43)
  expect(await steps($)).toEqual(['+3%', '+3%'])
})

test('a short pause, or a turn you did not start, keeps the base at your message', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const { live, measure } = liveEngine(on)
  await measure($, 40)

  // Under 10 min.
  await clock.advance(5 * 60_000)
  live.wk = 43
  await submit($, 'go', 'composer')
  await mainStep($)
  await measure($, 43)
  expect(await steps($)).toEqual(['+3%', '+3%'])

  // A background agent's report after 20 quiet minutes: the step still counts from your message.
  await clock.advance(20 * 60_000)
  live.wk = 45
  await submit($, '<agent-message from="a1">', 'task-notification')
  await mainStep($)
  await measure($, 45)
  expect(await steps($)).toEqual(['+5%', '+5%'])
})

test("past an hour 5h keeps the base at your message, its first response being the message's own re-send; wk and spend do not", async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const { live, measure } = liveEngine(on)
  await measure($, 40, 10)
  await clock.advance(70 * 60_000)
  await submit($, 'back', 'sdk')
  // Other sessions moved wk and a spend limit 3 points meanwhile; the uncached re-send moves 5h 2.
  live.wk = 43
  live.fiveHour = 12
  live.spend = 33
  await mainStep($)
  await measure($, 43, 12)
  expect(await steps($)).toEqual(['+2%', '+2%'])
  // wk counts from the first response's 43, on its row and in its card, after 5h's own two.
  await measure($, 46, 12)
  expect(await steps($)).toEqual(['+2%', '+2%', '+3%', '+3%'])
})

test('a window that reset since your last message shows no change from the old one', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  await measureFiveHour($, 0.5, '2026-10-06T03:20:00Z')
  await submit($, 'go', 'composer')
  await clock.advance(3 * 3_600_000 + 30 * 60_000)
  await measureFiveHour($, 2, '2026-10-06T08:20:00Z')

  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await terminalLine(terminal)).toEqual(['ctx compact in 76k · 5h 2% (4h50m) · wk 89% (2d17h) · cache 83%'])
  await terminal.unmount()
})

test('a window on course to run out before its reset raises one toast, once per window', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })

  // wk at 89% with 99 of its 168 hours gone runs out 12h14m on; 5h at 12% with 1h40m gone ends near 36%.
  await measureFiveHour($, 12, '2026-10-06T03:20:00Z')
  await measureFiveHour($, 13, '2026-10-06T03:20:00Z')
  expect(toasts).toHaveLength(1)
  expect(toasts[0]).toMatch(/^wk runs out in ~12h14m, before its \w{3} \d\d:\d\d reset$/)

  // A new 5h window at 60% with 2h of 5h gone runs out 1h20m on; wk, already warned, stays quiet.
  await measureFiveHour($, 60, '2026-10-06T03:00:00Z')
  expect(toasts).toHaveLength(2)
  expect(toasts[1]).toMatch(/^5h runs out in ~1h20m, before its \d\d:\d\d reset$/)
})

test('two measures landing together raise a window\'s run-out toast once', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })

  // Both see wk on course to run out before either has recorded the warning.
  await Promise.all([measureFiveHour($, 12, '2026-10-06T03:20:00Z'), measureFiveHour($, 13, '2026-10-06T03:20:00Z')])
  expect(toasts).toHaveLength(1)
})

test('a window kind named like an Object member reads as its own name, with no forecast or place on the first row', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [{ kind: 'constructor', percentUsed: 89, resetsAt: '2026-10-06T03:20:00Z' }],
    changed: ['context', 'rateLimits'],
  })

  expect(toasts).toEqual([])
  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await desktop.findAll({ type: 'Box' })).filter(b => b.props.minWidth !== undefined).map(b => b.props.minWidth)).toEqual(['100%'])
  const [, window] = await desktop.findAll({ type: 'Svg' })
  expect(window?.props.alt).toMatch(/^constructor: 89% used · reset: \d\d:\d\d$/)
  await desktop.unmount()
})

test('a window kind the band has no label for reads as words, its underscores as spaces', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [{ kind: 'some_new_window', percentUsed: 37, resetsAt: '2026-10-06T03:20:00Z' }],
    changed: ['context', 'rateLimits'],
  })

  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await terminalLine(terminal)).toEqual(['ctx compact in 76k · some new window 37% (3h20m) · cache 83%'])
  await terminal.unmount()
})

test('a context a rounding short of a million tokens reads 1M, not 1000k', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, { ...BREAKDOWN_1M, isAutoCompactEnabled: false })
  await $.session.measure({
    context: { tokens: 999600, window: 1000000, percent: 100 },
    rateLimits: [],
    changed: ['context'],
  })

  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await terminalLine(terminal)).toEqual(['ctx 100% (1M/1M) · cache 83%'])
  await terminal.unmount()
})

// A share of the model's window read 36% here, one response from compaction; a share of the compact point passed for the window.
test('with auto-compact on ctx counts down to it, on a bar that is full when it fires', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, { ...BREAKDOWN, rawMaxTokens: 400000, autoCompactThreshold: 367000 })
  const context = { tokens: 358000, window: 1_000_000, percent: 36 }
  const usage = { input_tokens: 0, output_tokens: 500, cache_read_input_tokens: 200000, cache_creation_input_tokens: 0, model: 'm' }
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use', usage }
  })
  await $.session.measure({ context, rateLimits: [], changed: ['context'] })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const svg = async () => (await desktop.findAll({ type: 'Svg' }))[0]?.props
  const figure = async (text: RegExp) => (await desktop.find({ type: 'Text', text }))?.props
  const near = /^ctx: compact in 9k · in context: 358k · auto-compact at: 367k · model window: 1M \(36% used\) · /
  expect((await svg())?.alt).toMatch(near)
  expect((await figure(/^compact in 9k$/))?.color).toBe('error')
  // 98% of 60 px, red, with no tick after it.
  expect((await svg())?.source).toContain('<rect y="2" width="59" height="8" rx="4" fill="#c04742"/></svg>')
  // Neither a percent nor a total on the row: either one was read as the model's.
  const row = (await desktop.findAll({ type: 'Text' })).filter(t => t.props.tabular === true).map(t => t.text)
  expect(row).toEqual(['compact in 9k', 'cache 83%'])

  // A measure that leaves the context alone fetches no breakdown, so it must keep the threshold already read.
  await $.session.measure({ context, rateLimits: [{ kind: 'five_hour', percentUsed: 12 }], changed: ['rateLimits'] })
  expect((await svg())?.alt).toMatch(near)

  const stream = $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 3 })
  for await (const _ of stream);
  await stream.result
  expect((await svg())?.alt).toMatch(/^ctx: compact in 167k · in context: 200k · auto-compact at: 367k · model window: 1M \(20% used\) · /)
  expect((await figure(/^compact in 167k$/))?.dimColor).toBe(true)
  await desktop.unmount()
})

// The desktop's own context ring divides by the compaction window and turns at 75% and 90%, rounded.
test('the countdown to auto-compact is coloured by the share of the compaction window in use', async ($, on) => {
  mock.clock(on, { now: NOW })
  let breakdown = BREAKDOWN_1M
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.usage', () => ({ value: { startedAt: NOW, context: { window: 1_000_000, breakdown }, rateLimits: [] } }))
  on('ui.render', ($, e) => $.ui.resolve(e).Box({}))
  const drawn = async (tokens: number, rawMaxTokens: number, autoCompactThreshold: number, window = 1_000_000) => {
    breakdown = { ...BREAKDOWN_1M, rawMaxTokens, autoCompactThreshold }
    await $.session.measure({ context: { tokens, window }, rateLimits: [], changed: ['context'] })
    const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const [ctx] = await desktop.findAll({ type: 'Svg' })
    const row = (await desktop.findAll({ type: 'Text', text: /^compact / })).filter(t => t.props.tabular === true)
    await desktop.unmount()
    const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
    const [cell] = await terminal.findAll({ type: 'Text', text: /^compact / })
    await terminal.unmount()
    const fill = /rx="4" fill="(#\w+)"\/><\/svg>$/.exec(String(ctx?.props.source))?.[1]
    return [row[0]?.text, row[0]?.props.color, cell?.props.color, fill]
  }
  const blue = (text: string) => [text, undefined, undefined, '#4177d0']
  const amber = (text: string) => [text, 'warning', 'warning', '#bf882e']
  const red = (text: string) => [text, 'error', 'error', '#c04742']

  expect(await drawn(297_999, 400_000, 367_000)).toEqual(blue('compact in 69k'))
  expect(await drawn(298_000, 400_000, 367_000)).toEqual(amber('compact in 69k'))
  expect(await drawn(357_999, 400_000, 367_000)).toEqual(amber('compact in 9k'))
  expect(await drawn(358_000, 400_000, 367_000)).toEqual(red('compact in 9k'))
  expect(await drawn(367_000, 400_000, 367_000)).toEqual(red('compact due'))
  expect(await drawn(745_000, 1_000_000, 967_000)).toEqual(amber('compact in 222k'))
  // A compact point under 90% of its window is reached in amber.
  expect(await drawn(160_000, 200_000, 160_000)).toEqual(amber('compact due'))
  // After a switch to a smaller model the compaction window can still be the larger one's: 160k is 80% of 200k, 40% of 400k.
  expect(await drawn(160_000, 400_000, 367_000, 200_000)).toEqual(amber('compact in 40k'))
})

test('band shows the context a compaction leaves, not the one it removed', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  const summary: SessionMessage = { role: 'user', text: 'summary', toolUses: [] }
  on('session.compact', () => ({ messages: [summary], tokensAfter: 14000 }))
  await $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], changed: ['context'] })

  await $.session.compact({ trigger: 'manual', messages: [summary] })
  // usage() still holds the removed fill here; re-reading it on this source would undo the compaction.
  await $.classic.SessionStart({ source: 'compact' })

  // The 14k summary plus the 20k of System tools the next request still carries; the 50k Messages row is what it removed.
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^compact in 126k$/ })).toBeDefined()
  // The card's Messages is the summary, not the 50k removed, so it now ranks below System tools.
  const [ctx] = await ui.findAll({ type: 'Svg' })
  expect(ctx?.props.alt).toBe(
    'ctx: compact in 126k · in context: 34k · auto-compact at: 160k · model window: 200k (17% used) · System tools about 20k · Messages about 14k',
  )
  await ui.unmount()
})

test('a breakdown with no Messages row adds nothing to what a compaction leaves', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.usage', () => ({
    value: {
      startedAt: NOW,
      context: {
        tokens: 84000,
        window: 200000,
        percent: 42,
        breakdown: {
          ...BREAKDOWN,
          categories: [{ name: 'System tools', tokens: 20000, color: 'inactive', isDeferred: false, kind: 'used' }],
        },
      },
      rateLimits: [],
    },
  }))
  on('ui.render', ($, e) => $.ui.resolve(e).Box({}))
  const summary: SessionMessage = { role: 'user', text: 'summary', toolUses: [] }
  on('session.compact', () => ({ messages: [summary], tokensAfter: 14000 }))
  await $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], changed: ['context'] })

  await $.session.compact({ trigger: 'manual', messages: [summary] })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^compact in 146k$/ })).toBeDefined()
  await ui.unmount()
})

test('band follows the context through a turn, step by step', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  const usage = { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 150000, cache_creation_input_tokens: 9000, model: 'm' }
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use', usage }
  })
  await $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], changed: ['context'] })
  const step = async (agentId?: string) => {
    const stream = $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 3, agentId })
    for await (const _ of stream);
    return stream.result
  }

  await step('sub')
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /^compact in 76k$/ })).toBeDefined()

  await step()
  expect(await ui.find({ type: 'Text', text: /^compact due$/ })).toBeDefined()
  await ui.unmount()
})

for (const source of ['clear', 'resume', 'fork'] as const) {
  // The session's state starts empty after these, and no session.start follows.
  test(`band redraws at once after a ${source}, not at the next response`, async ($, on) => {
    mock.clock(on, { now: NOW })
    engine(on)
    await $.classic.SessionStart({ source })

    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ type: 'Text', text: /^compact in 76k$/ })).toBeDefined()
    await ui.unmount()
  })
}

// A relaunched session process has no API response yet, so usage() holds no rate-limit reading.
test('a session that starts with no rate-limit reading holds 5h and wk with a dash until a measure says which windows exist', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const alts = (await desktop.findAll({ type: 'Svg' })).map(s => s.props.alt)
  expect(alts.slice(1)).toEqual(['5h: no reading · new number: after next message', 'wk: no reading · new number: after next message'])
  expect((await desktop.findAll({ type: 'Text', text: /^—$/ })).length).toBe(2)
  await desktop.unmount()

  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const line = (await terminal.findAll({ type: 'Text' })).filter(t => t.props.wrap !== undefined).map(t => t.text)
  expect(line).toEqual(['ctx compact in 76k · 5h — · wk — · cache 83%'])
  await terminal.unmount()

  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 12, resetsAt: '2026-10-06T03:20:00Z' }],
    changed: ['context', 'rateLimits'],
  })
  const after = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await after.findAll({ type: 'Svg' })).map(s => String(s.props.alt).split(' · ')[0])).toEqual(['ctx: compact in 76k', '5h: 12% used'])
  await after.unmount()
})

// `tokens` and `percent` are absent until the live window's first response, while the prompt and tools already fill it.
test('a context with no reading yet holds a dash, not 0%, until a response brings one', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.usage', () => ({
    value: {
      startedAt: NOW,
      context: { window: 1_000_000, breakdown: { ...BREAKDOWN_1M, apiUsage: null } },
      rateLimits: [{ kind: 'seven_day', percentUsed: 7 }],
    },
  }))
  on('ui.render', ($, e) => $.ui.resolve(e).Box({}))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await terminalLine(terminal)).toEqual(['ctx — · wk 7%'])
  await terminal.unmount()

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const [ctx] = await desktop.findAll({ type: 'Svg' })
  expect(ctx?.props.alt).toBe(
    'ctx: no reading · auto-compact at: 160k · model window: 1M · new number: after next message · Messages about 50k · System tools about 20k',
  )
  expect(ctx?.props.source).toContain('<rect y="2" width="0" height="8" rx="4" fill="#4177d0"/></svg>')
  expect((await desktop.findAll({ type: 'Text', text: /^—$/ })).length).toBe(1)
  await desktop.unmount()

  await $.session.measure({
    context: { tokens: 74000, window: 1_000_000, percent: 7 },
    rateLimits: [{ kind: 'seven_day', percentUsed: 7 }],
    changed: ['context'],
  })
  const after = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await terminalLine(after)).toEqual(['ctx compact in 86k · wk 7%'])
  await after.unmount()
})

test('an account with no rate limits drops the placeholders at its first measure', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], changed: ['context'] })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await desktop.findAll({ type: 'Svg' })).length).toBe(1)
  await desktop.unmount()
})

test('band stays out of the way until the first measurement', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeUndefined()
  await ui.unmount()
})


test('band keeps small context categories readable', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.usage', () => ({
    value: {
      startedAt: NOW,
      context: {
        window: 1_000_000,
        breakdown: {
          ...BREAKDOWN_1M,
          categories: [
            { name: 'System prompt', tokens: 5000, color: 'inactive', isDeferred: false, kind: 'used' },
            { name: 'Messages', tokens: 412, color: 'promptBorder', isDeferred: false, kind: 'used' },
          ],
        },
      },
      rateLimits: [],
    },
  }))
  on('ui.render', ($, e) => $.ui.resolve(e).Box({}))
  await $.session.measure({ context: { window: 1_000_000 }, rateLimits: [], changed: ['context'] })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const [ctx] = await desktop.findAll({ type: 'Svg' })
  expect(ctx?.props.alt).toBe(
    'ctx: no reading · auto-compact at: 160k · model window: 1M · new number: after next message · System prompt about 5k · Messages about 412',
  )
  await desktop.unmount()
})

test('desktop meter with detail reveals it in a hover card; one without draws none', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.usage', () => ({
    value: {
      startedAt: NOW,
      context: {
        window: 1_000_000,
        breakdown: {
          ...BREAKDOWN_1M,
          categories: [
            { name: 'Skills', tokens: 1000, color: 'warning', isDeferred: false, kind: 'used' },
            { name: 'Messages', tokens: 6000, color: 'purple_FOR_SUBAGENTS_ONLY', isDeferred: false, kind: 'used' },
            { name: 'MCP tools', tokens: 5000, color: 'cyan_FOR_SUBAGENTS_ONLY', isDeferred: false, kind: 'used' },
            { name: 'System tools', tokens: 4000, color: 'inactive', isDeferred: false, kind: 'used' },
            { name: 'Memory files', tokens: 3000, color: 'claude', isDeferred: false, kind: 'used' },
            { name: 'Custom agents', tokens: 2000, color: 'permission', isDeferred: false, kind: 'used' },
          ],
        },
      },
      rateLimits: [],
    },
  }))
  on('ui.render', ($, e) => $.ui.resolve(e).Box({}))
  await $.session.measure({
    context: { window: 1_000_000 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 12 }],
    changed: ['context', 'rateLimits'],
  })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const cards = (await desktop.findAll({ type: 'Box' })).filter(b => b.props.display === 'none')
  // FoundElement carries no `hover`, so the reveal itself is checked by eye on the desktop.
  // Two cards: ctx's and cache's own. 5h has no line to show, so it draws none.
  expect(cards.map(b => b.props.position)).toEqual(['absolute', 'absolute'])
  expect(await desktop.find({ type: 'Text', text: /^ctx: no reading$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^auto-compact at$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^160k$/ })).toBeDefined()
  const [ctx] = await desktop.findAll({ type: 'Svg' })
  expect(ctx?.props.alt).toBe(
    'ctx: no reading · auto-compact at: 160k · model window: 1M · new number: after next message · Messages about 6k · MCP tools about 5k · System tools about 4k · Memory files about 3k · Custom agents about 2k',
  )
  expect(await desktop.find({ type: 'Text', text: /^Messages$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^~6k$/ })).toBeDefined()
  // Hex values as sampled from the desktop /context panel, which colours the four largest and greys the rest.
  // The auto-compact line above them is the card's first line, so it reads as plain text with no square.
  const swatches = await desktop.findAll({ type: 'Text', text: /^■ $/ })
  expect(swatches.map(s => s.props.color)).toEqual(['#3987e5', '#d95926', '#189e71', '#c98502', '#97958d'])
  // Each card's values sit in a column of their own at its right edge.
  const values = (await desktop.findAll({ type: 'Box' })).filter(b => b.props.alignItems === 'flex-end')
  expect(values.map(b => b.text.startsWith('160k') || b.text.startsWith('70k'))).toEqual([true, true])
  await desktop.unmount()
})

test('rate-limit forecast waits until a tenth of the window has passed', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 12, resetsAt: '2026-10-06T04:40:00Z' }],
    changed: ['context', 'rateLimits'],
  })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const [, fiveHour] = await desktop.findAll({ type: 'Svg' })
  expect(fiveHour?.props.alt).toMatch(/^5h: 12% used · time passed: 7% · reset: \d\d:\d\d$/)
  await desktop.unmount()
})

test('rate-limit forecast waits for a reading under 10 minutes old', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  await measureFiveHour($, 12, '2026-10-06T03:20:00Z')
  // 12% with 1h40m of 5h gone ends near 36%; ten idle minutes later the same 12% would read ~33%, though other sessions may have spent.
  expect(await fiveHourCard($)).toMatch(/^5h: 12% used · time passed: 33% · reset: \d\d:\d\d · at reset: ~36%$/)
  await clock.advance(10 * 60_000)
  expect(await fiveHourCard($)).toMatch(/^5h: 12% used · time passed: 37% · reset: \d\d:\d\d$/)

  await measureFiveHour($, 14, '2026-10-06T03:20:00Z')
  expect(await fiveHourCard($)).toContain('at reset: ~38%')
})

test('desktop band wraps its meters in a narrow pane instead of overlapping them', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 12, resetsAt: '2026-10-06T03:20:00Z' }],
    cost: { usd: 1.234 },
    changed: ['context', 'rateLimits'],
  })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  // One wrap row for meters and cache: a nested wrap row took a whole line once it overflowed.
  const rows = (await desktop.findAll({ type: 'Box' })).filter(b => b.props.flexWrap !== undefined)
  expect(rows.map(b => [b.props.flexWrap, b.props.rowGap])).toEqual([['wrap', 1]])
  // The surface parts the blocks evenly, first at the left edge and last at the right; a minimum width on one would skew that.
  expect(rows.map(b => b.props.justifyContent)).toEqual(['space-between'])
  expect((await desktop.findAll({ type: 'Box' })).filter(b => b.props.minWidth !== undefined)).toEqual([])
  const meters = (await desktop.findAll({ type: 'Box' })).filter(b => b.props.gap !== undefined)
  expect(meters.map(b => b.props.gap)).toEqual([0.5, 0.5])
  // With no room left to part them, the padding still keeps a block's figures off the next label.
  expect(meters.map(b => b.props.paddingRight)).toEqual([0.5, 0.5])
  expect((await desktop.findAll({ type: 'Box' })).filter(b => b.props.flexGrow !== undefined)).toEqual([])
  await desktop.unmount()
})

// A verified Ultra plan reports no five-hour window.
const measureWeekOnly = ($: Engine) =>
  $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [{ kind: 'seven_day', percentUsed: 21, resetsAt: '2026-10-08T21:00:00Z' }],
    cost: { usd: 1.234 },
    changed: ['context', 'rateLimits'],
  })

const barWidths = async ($: Engine, columns?: number) => {
  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop', ...(columns === undefined ? {} : { viewport: { columns, rows: 40 } }) })
  const bars = await desktop.findAll({ type: 'Svg' })
  // The image is drawn at the width it is given, or the surface would scale it.
  for (const b of bars) expect(b.props.source).toContain(`<svg xmlns="http://www.w3.org/2000/svg" width="${b.props.width}" height="${b.props.height}">`)
  await desktop.unmount()
  return bars.map(b => b.props.width)
}

test('desktop bars grow alike into the room the figures leave', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 12, resetsAt: '2026-10-06T03:20:00Z' },
      { kind: 'seven_day', percentUsed: 21, resetsAt: '2026-10-08T21:00:00Z' },
    ],
    changed: ['context', 'rateLimits'],
  })
  // 98 columns at 7.65 px is 749.7 px. 46 characters (ctx 17, 5h 10, wk 10, cache 9) at 9.6 px cost 441.6, eight 5 px gaps
  // inside the blocks 40, three 16 px gaps between them 48: 220.1 px left, 73.4 for each bar.
  expect(await barWidths($, 98)).toEqual([73, 73, 73])
  // 77 columns is 589.05 px: 19.8 for each bar is under the floor.
  expect(await barWidths($, 77)).toEqual([60, 60, 60])
  expect(await barWidths($)).toEqual([60, 60, 60])
})

test('desktop bars grow further when the account lacks a window, up to a ceiling', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  await measureWeekOnly($)
  // 70 columns is 535.5 px. 36 characters cost 345.6, five inner gaps 25, two outer 32: 132.9 left, 66.45 for each bar.
  expect(await barWidths($, 70)).toEqual([66, 66])
  // 98 columns would give each 173.
  expect(await barWidths($, 98)).toEqual([140, 140])
})

test("desktop bars give way to a window's +N% step", async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, BREAKDOWN_1M)
  const measureWeek = (percentUsed: number) =>
    $.session.measure({
      context: { tokens: 84000, window: 1_000_000, percent: 8 },
      rateLimits: [{ kind: 'seven_day', percentUsed, resetsAt: '2026-10-08T21:00:00Z' }],
      changed: ['context', 'rateLimits'],
    })
  await measureWeek(88)
  await submit($, 'go', 'composer')
  // 77 columns is 589.05 px. 36 characters (ctx 17, wk 10, cache 9) cost 345.6, five inner gaps 25, two outer 32: 186.45
  // left, 93.2 for each bar.
  expect(await barWidths($, 77)).toEqual([93, 93])
  await measureWeek(100)
  // `100%` `+12%` `2d21h` makes wk 15: 41 characters cost 393.6, six inner gaps 30, two outer 32: 133.45 left, 66.7 each.
  expect(await barWidths($, 77)).toEqual([66, 66])
})

test('desktop band keeps ctx, 5h, wk and cache on the first row and wraps any other window below them', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 12, resetsAt: '2026-10-06T03:20:00Z' },
      { kind: 'seven_day', percentUsed: 21, resetsAt: '2026-10-08T21:00:00Z' },
      { kind: 'spend_limit', percentUsed: 37, resetsAt: '2026-10-26T00:00:00Z' },
    ],
    changed: ['context', 'rateLimits'],
  })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  // The spend block sits in a Box that takes a whole line, so it starts the second row however much room the first has left.
  const line = (await desktop.findAll({ type: 'Box' })).filter(b => b.props.minWidth !== undefined)
  expect(line.map(b => b.props.minWidth)).toEqual(['100%'])
  const [, , , spend] = await desktop.findAll({ type: 'Svg' })
  expect(spend?.props.alt).toMatch(/^spend: 37% used/)
  // Drawn ahead of cache, the full-width Box would push cache onto a third row.
  const texts = (await desktop.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts.filter(t => t === 'cache 83%' || t === 'spend')).toEqual(['cache 83%', 'spend'])
  await desktop.unmount()
})

test('a reset more than a week away names its date, where a weekday would repeat', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [
      { kind: 'seven_day', percentUsed: 21, resetsAt: '2026-10-13T00:00:00Z' },
      { kind: 'spend_limit', percentUsed: 37, resetsAt: '2026-10-13T00:01:00Z' },
    ],
    changed: ['context', 'rateLimits'],
  })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const [, wk, spend] = (await desktop.findAll({ type: 'Svg' })).map(s => s.props.alt)
  // A week to the minute keeps the weekday, a minute past it names the date. The clock is local time, so the
  // date is the 12th or 13th and the hour is not pinned.
  expect(wk).toMatch(/ · reset: (Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d\d:\d\d$/)
  expect(spend).toMatch(/^spend: 37% used · reset: Oct 1[23] \d\d:\d\d$/)
  await desktop.unmount()
})

test('desktop band keeps the cost on the row while there is no cache figure to hang its card on', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.usage', () => ({ value: { startedAt: NOW, context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [] } }))
  on('ui.render', ($, e) => $.ui.resolve(e).Box({}))
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [],
    cost: { usd: 1.234 },
    changed: ['context'],
  })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await desktop.find({ type: 'Text', text: /^~\$1\.23$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^cost$/ })).toBeUndefined()
  await desktop.unmount()
})

test('the cost card names a plan only for an account with a 5h or wk window', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  const measure = (rateLimits: { kind: string; percentUsed: number; resetsAt: string }[]) =>
    $.session.measure({
      context: { tokens: 84000, window: 200000, percent: 42 },
      rateLimits,
      cost: { usd: 1.234 },
      changed: ['context', 'rateLimits'],
    })

  await measure([])
  const apiKey = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await apiKey.find({ type: 'Text', text: /^cost$/ })).toBeDefined()
  expect(await apiKey.find({ type: 'Text', text: /^based on$/ })).toBeDefined()
  expect(await apiKey.find({ type: 'Text', text: /^on a plan$/ })).toBeUndefined()
  await apiKey.unmount()

  await measure([{ kind: 'spend_limit', percentUsed: 37, resetsAt: '2026-10-26T00:00:00Z' }])
  const gateway = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await gateway.find({ type: 'Text', text: /^cost$/ })).toBeDefined()
  expect(await gateway.find({ type: 'Text', text: /^on a plan$/ })).toBeUndefined()
  await gateway.unmount()

  await measure([{ kind: 'five_hour', percentUsed: 12, resetsAt: '2026-10-06T03:20:00Z' }])
  const fiveHour = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await fiveHour.find({ type: 'Text', text: /^on a plan$/ })).toBeDefined()
  expect(await fiveHour.find({ type: 'Text', text: /^limits or credits$/ })).toBeDefined()
  await fiveHour.unmount()

  await measure([{ kind: 'seven_day', percentUsed: 21, resetsAt: '2026-10-08T21:00:00Z' }])
  const ultra = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ultra.find({ type: 'Text', text: /^on a plan$/ })).toBeDefined()
  expect(await ultra.find({ type: 'Text', text: /^limits or credits$/ })).toBeDefined()
  await ultra.unmount()
})

test('the cost shows what your last message has cost, in cache\'s card and on a per-token account\'s terminal line', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  const measure = (usd: number, rateLimits: { kind: string; percentUsed: number }[]) =>
    $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits, cost: { usd }, changed: ['context'] })

  await measure(1, [])
  const before = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await before.find({ type: 'Text', text: /^since last message$/ })).toBeUndefined()
  await before.unmount()

  await submit($, 'go', 'composer')
  await measure(1.42, [])
  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await desktop.find({ type: 'Text', text: /^since last message$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^\+~\$0\.42$/ })).toBeDefined()
  // It comes and goes, so it opens with the grey square.
  expect((await desktop.findAll({ type: 'Text', text: /^■ $/ })).map(s => s.props.color)).toContain('#97958d')
  await desktop.unmount()
  const apiKey = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await terminalLine(apiKey)).toEqual(['ctx compact in 76k · cache 83% · ~$1.42 +~$0.42'])
  await apiKey.unmount()

  // A background agent's report is no message of yours: the step keeps counting from the last one.
  await submit($, 'done', 'task-notification')
  await measure(1.5, [])
  const stillCounting = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await terminalLine(stillCounting)).toEqual(['ctx compact in 76k · cache 83% · ~$1.50 +~$0.50'])
  await stillCounting.unmount()

  // On a plan the dollars are no charge: the card keeps the step, the terminal line leaves it out.
  await measure(1.5, [{ kind: 'seven_day', percentUsed: 7 }])
  const plan = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await terminalLine(plan)).toEqual(['ctx compact in 76k · wk 7% · cache 83% · ~$1.50'])
  await plan.unmount()

  await submit($, 'next', 'composer')
  const rebased = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await rebased.find({ type: 'Text', text: /^since last message$/ })).toBeUndefined()
  await rebased.unmount()
})

// turn.step names the model the engine resolved for the step: the session's, or the one it fell back on.
test("a response from a model other than the session's names it on both surfaces, until the session's model answers again", async ($, on) => {
  mock.clock(on, { now: NOW })
  let sessionModel = 'claude-sonnet-5-5'
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.usage', () => ({
    value: { startedAt: NOW, context: { tokens: 84000, window: 200000, percent: 42, breakdown: BREAKDOWN }, rateLimits: [] },
  }))
  on('session.model', () => ({ value: sessionModel }))
  on('turn.step', async function* (_, e) {
    const usage = { input_tokens: 4000, output_tokens: 500, cache_read_input_tokens: 70000, cache_creation_input_tokens: 10000, model: e.model }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage }
  })
  on('ui.render', ($, e) => $.ui.resolve(e).Box({}))
  const step = async (model: string, agentId?: string) => {
    const stream = $.turn.step({ turnId: 't', index: 0, model, messageCount: 3, agentId })
    for await (const _ of stream);
  }
  const line = async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    const text = await terminalLine(ui)
    await ui.unmount()
    return text
  }
  await $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], changed: ['context'] })

  await step('claude-sonnet-5-5')
  expect(await line()).toEqual(['ctx compact in 76k · cache 83%'])

  await step('claude-haiku-5-5')
  expect(await line()).toEqual(['haiku-5-5 · ctx compact in 76k · cache 83%'])
  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await terminal.find({ type: 'Text', text: /^haiku-5-5$/ }))?.props.color).toBe('warning')
  // The name alone: the dot after it stays dim.
  expect((await terminal.find({ type: 'Text', text: /^ · $/ }))?.props.dimColor).toBe(true)
  await terminal.unmount()
  // The exception the line exists to show outlasts every figure a narrow terminal drops.
  const narrow = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns: 20 }, surface: 'terminal' })
  expect(await terminalLine(narrow)).toEqual(['haiku-5-5 · ctx compact in 76k'])
  await narrow.unmount()
  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await desktop.find({ type: 'Text', text: /^ctx$/ }))?.props.color).toBe('warning')
  const [ctx] = await desktop.findAll({ type: 'Svg' })
  expect(ctx?.props.alt).toBe(
    'ctx: compact in 76k · in context: 84k · auto-compact at: 160k · model window: 200k (42% used) · answered by: haiku-5-5 · Messages about 50k · System tools about 20k',
  )
  // A plain line: a square on it would read as a third rank.
  expect((await desktop.findAll({ type: 'Text', text: /^■ $/ })).map(s => s.props.color)).toEqual(['#3987e5', '#d95926'])
  await desktop.unmount()

  // A measure rebuilds the state from its event; the name rides along. A subagent on another model is no fallback.
  await $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], changed: ['context'] })
  await step('claude-sonnet-5-5', 'sub')
  expect(await line()).toEqual(['haiku-5-5 · ctx compact in 76k · cache 83%'])

  // The person switches to that model: it is the session's now.
  sessionModel = 'claude-haiku-5-5'
  await step('claude-haiku-5-5')
  expect(await line()).toEqual(['ctx compact in 76k · cache 83%'])
  const calm = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await calm.find({ type: 'Text', text: /^ctx$/ }))?.props.color).toBeUndefined()
  await calm.unmount()
})

// The engine reports which lifetime a cache write was made for; any main-thread response restarts it.
test("cache's card counts down to the prompt cache lapsing, and the figure turns amber once it has", async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  let wrote: Record<string, number> = { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 9000 }
  on('turn.step', async function* (_, e) {
    const usage = { input_tokens: 4000, output_tokens: 500, cache_read_input_tokens: 70000, cache_creation_input_tokens: 10000, model: 'm', ...wrote }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage }
  })
  const step = async (agentId?: string) => {
    const stream = $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 3, agentId })
    for await (const _ of stream);
  }
  const measure = () =>
    $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], changed: ['context'] })
  const card = async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    const figure = await ui.find({ type: 'Text', text: /^cache 83%$/ })
    await ui.unmount()
    const name = texts.find(t => t === 'lasts' || t === 'lapsed')
    const value = texts.find(t => /^~(\d+h)?\d+m$/.test(t) || t === 'next message is uncached')
    return { name, value, color: figure?.props.color }
  }

  await measure()
  // No response has named a lifetime yet: no line.
  expect((await card()).name).toBeUndefined()

  await step()
  expect(await card()).toEqual({ name: 'lasts', value: '~1h0m', color: undefined })
  // A measure rebuilds the state from its event; the lifetime rides along.
  await measure()
  await clock.advance(59 * 60_000)
  expect(await card()).toEqual({ name: 'lasts', value: '~1m', color: undefined })

  // 20 seconds left are not none.
  await clock.advance(40_000)
  expect(await card()).toEqual({ name: 'lasts', value: '~1m', color: undefined })

  // A subagent's response does not touch the main thread's cache.
  await step('sub')
  await clock.advance(20_000)
  expect(await card()).toEqual({ name: 'lapsed', value: 'next message is uncached', color: 'warning' })
  await clock.advance(60_000)
  expect(await card()).toEqual({ name: 'lapsed', value: 'next message is uncached', color: 'warning' })
  const lapsed = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await lapsed.find({ type: 'Text', text: /^next message is uncached$/ }))?.props.color).toBe('warning')
  await lapsed.unmount()
  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  // The figure alone: the dot before it stays dim.
  const figure = await terminal.find({ type: 'Text', text: /^cache 83%$/ })
  expect(figure?.props.color).toBe('warning')
  expect(figure?.props.dimColor).toBe(false)
  await terminal.unmount()

  // A response that wrote nothing still read the cache: the same lifetime starts over.
  wrote = { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 }
  await step()
  expect(await card()).toEqual({ name: 'lasts', value: '~1h0m', color: undefined })

  // Five minutes alone is five minutes; beside an hour's write (a server tool's own), the hour stands.
  wrote = { ephemeral_5m_input_tokens: 9000, ephemeral_1h_input_tokens: 0 }
  await step()
  expect((await card()).value).toBe('~5m')
  wrote = { ephemeral_5m_input_tokens: 300, ephemeral_1h_input_tokens: 9000 }
  await step()
  expect((await card()).value).toBe('~1h0m')
})

test('an engine that names no cache lifetime leaves the card without the line', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  on('turn.step', async function* (_, e) {
    const usage = { input_tokens: 4000, output_tokens: 500, cache_read_input_tokens: 70000, cache_creation_input_tokens: 10000, model: 'm' }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage }
  })
  await $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], changed: ['context'] })
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 3 })
  for await (const _ of stream);

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await desktop.find({ type: 'Text', text: /^cache: 83% read$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^lasts$/ })).toBeUndefined()
  expect(await desktop.find({ type: 'Text', text: /^lapsed$/ })).toBeUndefined()
  await desktop.unmount()
})

// SessionCost.hasUnknownPrice: the total then holds a model charged at another model's rates.
test('the cost card says so when the total includes a model with no price of its own', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  const measure = (cost: SessionCost) =>
    $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], cost, changed: ['context'] })

  await measure({ usd: 1.234 })
  const priced = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await priced.find({ type: 'Text', text: /^includes$/ })).toBeUndefined()
  await priced.unmount()

  await measure({ usd: 1.234, hasUnknownPrice: true } as SessionCost)
  const unpriced = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await unpriced.find({ type: 'Text', text: /^includes$/ })).toBeDefined()
  expect(await unpriced.find({ type: 'Text', text: /^a model with no price$/ })).toBeDefined()
  await unpriced.unmount()
})

test('desktop band draws the figures on its row with digits of one width', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 12, resetsAt: '2026-10-06T03:20:00Z' }],
    cost: { usd: 1.234 },
    changed: ['context', 'rateLimits'],
  })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const tabular = (await desktop.findAll({ type: 'Text' })).filter(t => t.props.tabular === true).map(t => t.text)
  expect(tabular).toEqual(['compact in 76k', '12%', '3h20m', 'cache 83%'])
  await desktop.unmount()
})

test('terminal band stays one line, cut at the edge rather than wrapped meter by meter', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 12, resetsAt: '2026-10-06T03:20:00Z' }],
    cost: { usd: 1.234 },
    changed: ['context', 'rateLimits'],
  })

  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const lines = (await terminal.findAll({ type: 'Text' })).filter(t => t.props.wrap !== undefined)
  expect(lines.map(t => [t.props.wrap, t.text])).toEqual([
    ['truncate-end', 'ctx compact in 76k · 5h 12% (3h20m) · cache 83% · ~$1.23'],
  ])
  await terminal.unmount()
})

// Sized to the band's own columns. Cut from the right, the line lost the cost and cache while the token detail stayed.
test('terminal line too wide for the band gives up its least urgent figures first, and every meter\'s own figure last', async ($, on) => {
  mock.clock(on, { now: NOW })
  const breakdown = { ...BREAKDOWN }
  engine(on, breakdown)
  const measure = (step: number) =>
    $.session.measure({
      context: { tokens: 84000, window: 200000, percent: 42 },
      rateLimits: [
        { kind: 'five_hour', percentUsed: 12 + step, resetsAt: '2026-10-06T03:20:00Z' },
        { kind: 'seven_day', percentUsed: 89 + step, resetsAt: '2026-10-08T21:00:00Z' },
      ],
      cost: { usd: 12.34 },
      changed: ['context', 'rateLimits'],
    })
  await measure(0)
  await submit($, 'go', 'composer')
  await measure(2)
  const at = async (bodyColumns: number) => {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns }, surface: 'terminal' })
    const line = await terminalLine(ui)
    await ui.unmount()
    return line
  }

  // 82 cells in all: it fits a band of exactly 82.
  expect(await at(82)).toEqual(['ctx compact in 76k · 5h 14% +2% (3h20m) · wk 91% +2% (2d21h) · cache 83% · ~$12.34'])
  // An 80-column terminal leaves the band 75. The countdown is ctx's own figure, so it stays to the last.
  expect(await at(75)).toEqual(['ctx compact in 76k · 5h 14% +2% (3h20m) · wk 91% +2% (2d21h) · cache 83%'])
  expect(await at(70)).toEqual(['ctx compact in 76k · 5h 14% +2% (3h20m) · wk 91% +2% (2d21h)'])
  expect(await at(55)).toEqual(['ctx compact in 76k · 5h 14% (3h20m) · wk 91% (2d21h)'])
  expect(await at(45)).toEqual(['ctx compact in 76k · 5h 14% · wk 91%'])
  // Narrower than those alone: nothing more to give up, and `truncate-end` cuts what is left.
  expect(await at(20)).toEqual(['ctx compact in 76k · 5h 14% · wk 91%'])

  // With auto-compact off ctx has a detail to give up, and it goes before the cost.
  breakdown.isAutoCompactEnabled = false
  await measure(2)
  expect(await at(82)).toEqual(['ctx 42% (84k/200k) · 5h 14% +2% (3h20m) · wk 91% +2% (2d21h) · cache 83% · ~$12.34'])
  expect(await at(75)).toEqual(['ctx 42% · 5h 14% +2% (3h20m) · wk 91% +2% (2d21h) · cache 83% · ~$12.34'])
  expect(await at(70)).toEqual(['ctx 42% · 5h 14% +2% (3h20m) · wk 91% +2% (2d21h) · cache 83%'])
})

test('terminal line gives up the step on the cost before anything else', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  const measure = (usd: number) =>
    $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], cost: { usd }, changed: ['context'] })
  await measure(1)
  await submit($, 'go', 'composer')
  await measure(1.42)
  const at = async (bodyColumns: number) => {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns }, surface: 'terminal' })
    const line = await terminalLine(ui)
    await ui.unmount()
    return line
  }

  expect(await at(47)).toEqual(['ctx compact in 76k · cache 83% · ~$1.42 +~$0.42'])
  expect(await at(46)).toEqual(['ctx compact in 76k · cache 83% · ~$1.42'])
})

test('band steps aside for a survey and keeps what is beneath', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  const drawn = async (surface: 'terminal' | 'desktop', hasSurvey: boolean) => {
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, hasSurvey }, surface })
    const elements = (await ui.findAll({})).map(d => [d.type, d.text])
    await ui.unmount()
    return elements
  }
  // Before the first measurement the band hands back what is beneath and nothing else.
  const beneath = { terminal: await drawn('terminal', false), desktop: await drawn('desktop', false) }
  await measureFiveHour($, 12, '2026-10-06T03:20:00Z')

  for (const surface of ['terminal', 'desktop'] as const) {
    expect((await drawn(surface, false)).some(([, text]) => text === 'compact in 76k')).toBe(true)
    expect(await drawn(surface, true)).toEqual(beneath[surface])
  }
})

const terminalText = async ($: Engine) => {
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const line = await terminalLine(ui)
  await ui.unmount()
  return line
}

const SUMMARY: SessionMessage = { role: 'user', text: 'summary', toolUses: [] }

test('a breakdown that fails leaves the figures current, after a measure and after a compaction', async ($, on) => {
  mock.clock(on, { now: NOW })
  // No session.usage beneath: every breakdown fails.
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.compact', () => ({ messages: [SUMMARY], tokensAfter: 14000 }))
  on('ui.render', ($, e) => $.ui.resolve(e).Box({}))
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 12, resetsAt: '2026-10-06T03:20:00Z' }],
    cost: { usd: 1.234 },
    changed: ['context', 'rateLimits'],
  })
  expect(await terminalText($)).toEqual(['ctx 42% (84k/200k) · 5h 12% (3h20m) · ~$1.23'])

  await $.session.compact({ trigger: 'manual', messages: [SUMMARY] })
  expect(await terminalText($)).toEqual(['ctx 7% (14k/200k) · 5h 12% (3h20m) · ~$1.23'])
})

// `full` sends a token-count request per tool and memory file; `summary` sends none.
test('every breakdown the band asks for is the local estimate', async ($, on) => {
  mock.clock(on, { now: NOW })
  const asked: unknown[] = []
  on('session.usage', (_, e) => {
    asked.push(e.breakdown)
    return { value: { startedAt: NOW, context: { tokens: 84000, window: 200000, percent: 42, breakdown: BREAKDOWN }, rateLimits: [] } }
  })
  on('classic.SessionStart', () => ({}))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.compact', () => ({ messages: [SUMMARY], tokensAfter: 14000 }))

  await $.classic.SessionStart({ source: 'clear' })
  expect(asked).toEqual(['summary'])
  await $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], changed: ['context'] })
  expect(asked).toEqual(['summary', 'summary'])
  await $.session.compact({ trigger: 'manual', messages: [SUMMARY] })
  expect(asked).toEqual(['summary', 'summary', 'summary'])
})

test('every hook hands its event on and its result back unchanged', async ($, on) => {
  mock.clock(on, { now: NOW })
  const reached: string[] = []
  const compacted = { messages: [SUMMARY], tokensBefore: 84000, tokensAfter: 14000 }
  on('session.usage', () => ({ value: { startedAt: NOW, context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [] } }))
  on('session.model', () => ({ value: 'm' }))
  on('session.start', (_, e) => {
    reached.push('session.start')
    return { cwd: e.cwd }
  })
  on('classic.SessionStart', () => {
    reached.push('classic.SessionStart')
    return {}
  })
  on('prompt.submit', (_, e) => {
    reached.push(`prompt.submit ${e.text}`)
    return { text: e.text }
  })
  on('session.measure', (_, e) => {
    reached.push('session.measure')
    return { changed: e.changed }
  })
  on('session.compact', () => compacted)
  on('turn.step', async function* (_, e) {
    yield { kind: 'text', index: 0, text: 'hel' }
    yield { kind: 'text', index: 0, text: 'lo' }
    const usage = { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: 'm' }
    return { turnId: e.turnId, index: e.index, answer: 'hello', toolUses: [], stopReason: 'end_turn', usage }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.classic.SessionStart({ source: 'clear' })
  await submit($, 'as you wrote it', 'composer')
  await $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], changed: [] })
  expect(reached).toEqual(['session.start', 'classic.SessionStart', 'prompt.submit as you wrote it', 'session.measure'])
  expect(await $.session.compact({ trigger: 'manual', messages: [SUMMARY] })).toEqual(compacted)
  const chunks: unknown[] = []
  for await (const chunk of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 3 })) chunks.push(chunk)
  expect(chunks).toEqual([{ kind: 'text', index: 0, text: 'hel' }, { kind: 'text', index: 0, text: 'lo' }])
})

test('a response or a compaction before the first measurement draws nothing', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  on('session.compact', () => ({ messages: [SUMMARY], tokensAfter: 14000 }))
  on('turn.step', async function* (_, e) {
    const usage = { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 9000, ephemeral_1h_input_tokens: 9000, model: 'm' }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage }
  })

  await mainStep($)
  expect(await terminalText($)).toEqual([])
  await $.session.compact({ trigger: 'manual', messages: [SUMMARY] })
  expect(await terminalText($)).toEqual([])
})

test("an automatic compaction moves ctx; one that is a subagent's, precomputed, or of no reported size does not", async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  let tokensAfter: number | undefined = 14000
  on('session.compact', () => ({ messages: [SUMMARY], tokensAfter }))
  await $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], changed: ['context'] })
  const before = ['ctx compact in 76k · cache 83%']

  await $.session.compact({ trigger: 'auto', messages: [SUMMARY], agentId: 'sub' })
  expect(await terminalText($)).toEqual(before)
  await $.session.compact({ trigger: 'precompute', messages: [SUMMARY] })
  expect(await terminalText($)).toEqual(before)
  tokensAfter = undefined
  await $.session.compact({ trigger: 'auto', messages: [SUMMARY] })
  expect(await terminalText($)).toEqual(before)

  // The 14k summary plus the 20k of System tools.
  tokensAfter = 14000
  await $.session.compact({ trigger: 'auto', messages: [SUMMARY] })
  expect(await terminalText($)).toEqual(['ctx compact in 126k · cache 83%'])
})

test('with auto-compact off ctx reads its share of the model window and is coloured by it, amber on both surfaces', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, { ...BREAKDOWN, isAutoCompactEnabled: false })
  // 150k is 75% of the window; against the 160k threshold no longer in force it would be 94%, and red.
  await $.session.measure({
    context: { tokens: 150000, window: 200000, percent: 75 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 12 }],
    changed: ['context', 'rateLimits'],
  })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const [ctx] = await desktop.findAll({ type: 'Svg' })
  expect(ctx?.props.alt).toBe(
    'ctx: 75% used · in context: 150k · auto-compact: off · model window: 200k · Messages about 50k · System tools about 20k',
  )
  expect(ctx?.props.source).toContain('<rect y="2" width="45" height="8" rx="4" fill="#bf882e"/></svg>')
  expect((await desktop.find({ type: 'Text', text: /^75%$/ }))?.props.color).toBe('warning')
  expect(await desktop.find({ type: 'Text', text: /^150k\/200k$/ })).toBeDefined()
  await desktop.unmount()

  const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await terminal.find({ type: 'Text', text: /^75%$/ }))?.props.color).toBe('warning')
  expect((await terminal.find({ type: 'Text', text: /^12%$/ }))?.props.dimColor).toBe(true)
  await terminal.unmount()

  // The window's end is a real limit, so here ctx does turn red.
  await $.session.measure({ context: { tokens: 180000, window: 200000, percent: 90 }, rateLimits: [], changed: ['context'] })
  const full = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await full.find({ type: 'Text', text: /^90%$/ }))?.props.color).toBe('error')
  expect((await full.findAll({ type: 'Svg' }))[0]?.props.source).toContain('<rect y="2" width="54" height="8" rx="4" fill="#c04742"/></svg>')
  await full.unmount()
})

// A failed breakdown says nothing about auto-compact, so neither does the card.
test('with no breakdown ctx reads its share of the model window and its card does not say auto-compact is off', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('ui.render', ($, e) => $.ui.resolve(e).Box({}))
  await $.session.measure({ context: { tokens: 180000, window: 200000, percent: 90 }, rateLimits: [], changed: ['context'] })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const [ctx] = await desktop.findAll({ type: 'Svg' })
  expect(ctx?.props.alt).toBe('ctx: 90% used · in context: 180k · model window: 200k')
  expect(ctx?.props.source).toContain('<rect y="2" width="54" height="8" rx="4" fill="#c04742"/></svg>')
  await desktop.unmount()
})

test("a context past its window, or a compact point past it, counts down to the window's end", async ($, on) => {
  mock.clock(on, { now: NOW })
  // A 1M model's threshold, still held after a switch to a 200k one.
  engine(on, { ...BREAKDOWN, autoCompactThreshold: 367000 })
  await $.session.measure({ context: { tokens: 210000, window: 200000, percent: 100 }, rateLimits: [], changed: ['context'] })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const [ctx] = await desktop.findAll({ type: 'Svg' })
  expect(ctx?.props.alt).toBe(
    'ctx: compact due · in context: 210k · auto-compact at: 200k · model window: 200k (100% used) · Messages about 50k · System tools about 20k',
  )
  await desktop.unmount()
})

test('ctx\'s card lists only what occupies the window', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, {
    ...BREAKDOWN,
    categories: [
      ...BREAKDOWN.categories,
      { name: 'MCP tools (deferred)', tokens: 60000, color: 'inactive', isDeferred: true, kind: 'deferred' },
      { name: 'Autocompact buffer', tokens: 40000, color: 'inactive', isDeferred: false, kind: 'buffer' },
    ],
  } as SessionContextBreakdown)
  await $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], changed: ['context'] })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const [ctx] = await desktop.findAll({ type: 'Svg' })
  expect(ctx?.props.alt).toBe(
    'ctx: compact in 76k · in context: 84k · auto-compact at: 160k · model window: 200k (42% used) · Messages about 50k · System tools about 20k',
  )
  await desktop.unmount()
})

test('token counts read to the nearest thousand, and from a million to its nearest tenth', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, { ...BREAKDOWN, isAutoCompactEnabled: false })
  const read = async (tokens: number, window: number) => {
    await $.session.measure({ context: { tokens, window }, rateLimits: [], changed: ['context'] })
    return terminalText($)
  }
  expect(await read(1000, 100000)).toEqual(['ctx 1% (1k/100k) · cache 83%'])
  expect(await read(84600, 200000)).toEqual(['ctx 42% (85k/200k) · cache 83%'])
  expect(await read(999500, 1_000_000)).toEqual(['ctx 100% (1M/1M) · cache 83%'])
  expect(await read(1_240_000, 2_000_000)).toEqual(['ctx 62% (1.2M/2M) · cache 83%'])
})

test("cache's percent is the nearest whole one, and its card pairs each count with its name", async ($, on) => {
  mock.clock(on, { now: NOW })
  // 70,000 of 79,900 is 87.6%.
  engine(on, {
    ...BREAKDOWN,
    apiUsage: { input_tokens: 900, output_tokens: 900, cache_read_input_tokens: 70000, cache_creation_input_tokens: 9000 },
  } as SessionContextBreakdown)
  await $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], changed: ['context'] })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const texts = (await desktop.findAll({ type: 'Text' })).map(t => t.text)
  // Names in one column, then values in the other. A session with no cost has no cost lines below them.
  expect([...new Set(texts.slice(texts.indexOf('cache 88%')))]).toEqual(['cache 88%', 'cache: 88% read', 'read', 'written', 'not cached', '70k', '9k', '900'])
  await desktop.unmount()
})

test('a countdown reads days and hours from a day up, and to the nearest minute under an hour', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 5, resetsAt: '2026-10-06T00:45:40Z' },
      { kind: 'seven_day', percentUsed: 5, resetsAt: '2026-10-07T03:00:00Z' },
    ],
    changed: ['context', 'rateLimits'],
  })
  expect(await terminalText($)).toEqual(['ctx compact in 76k · 5h 5% (46m) · wk 5% (1d3h) · cache 83%'])
})

// Built from local fields, so the expected clock is a literal in any time zone; a machine on UTC cannot tell local from UTC.
test('a reset reads in local time, with its weekday from a day away and its date past a week', async ($, on) => {
  mock.clock(on, { now: new Date(2026, 9, 6, 9, 30).getTime() })
  engine(on)
  const resets = [
    [new Date(2026, 9, 7, 9, 29), '09:29'],
    [new Date(2026, 9, 7, 9, 30), 'Wed 09:30'],
    [new Date(2026, 9, 8, 21, 5), 'Thu 21:05'],
    [new Date(2026, 9, 9, 9, 30), 'Fri 09:30'],
    [new Date(2026, 9, 10, 9, 30), 'Sat 09:30'],
    [new Date(2026, 9, 11, 9, 30), 'Sun 09:30'],
    [new Date(2026, 9, 12, 9, 30), 'Mon 09:30'],
    [new Date(2026, 9, 13, 9, 30), 'Tue 09:30'],
    [new Date(2026, 9, 13, 9, 31), 'Oct 13 09:31'],
    [new Date(2026, 10, 5, 8, 5), 'Nov 5 08:05'],
    [new Date(2026, 11, 24, 8, 5), 'Dec 24 08:05'],
    [new Date(2027, 0, 1, 8, 5), 'Jan 1 08:05'],
    [new Date(2027, 1, 2, 8, 5), 'Feb 2 08:05'],
    [new Date(2027, 2, 3, 8, 5), 'Mar 3 08:05'],
    [new Date(2027, 3, 4, 8, 5), 'Apr 4 08:05'],
    [new Date(2027, 4, 5, 8, 5), 'May 5 08:05'],
    [new Date(2027, 5, 6, 8, 5), 'Jun 6 08:05'],
    [new Date(2027, 6, 7, 8, 5), 'Jul 7 08:05'],
    [new Date(2027, 7, 8, 8, 5), 'Aug 8 08:05'],
    [new Date(2027, 8, 9, 8, 5), 'Sep 9 08:05'],
  ] as const
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: resets.map(([at], i) => ({ kind: `w${i}`, percentUsed: 5, resetsAt: at.toISOString() })),
    changed: ['context', 'rateLimits'],
  })

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const alts = (await desktop.findAll({ type: 'Svg' })).slice(1).map(s => s.props.alt)
  expect(alts).toEqual(resets.map(([, clock], i) => `w${i}: 5% used · reset: ${clock}`))
  await desktop.unmount()
})

test('rate-limit forecast starts at exactly a tenth of the window', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  // 29 of 5h's 300 minutes gone, then 30: 5% in a tenth of the window ends at 50%.
  await measureFiveHour($, 5, '2026-10-06T04:31:00Z')
  expect(await fiveHourCard($)).toMatch(/^5h: 5% used · time passed: 10% · reset: \d\d:\d\d$/)
  await measureFiveHour($, 5, '2026-10-06T04:30:00Z')
  expect(await fiveHourCard($)).toMatch(/^5h: 5% used · time passed: 10% · reset: \d\d:\d\d · at reset: ~50%$/)
})

test('rate-limit forecast waits for a dated reading', async ($, on) => {
  mock.clock(on, { now: NOW })
  liveEngine(on)
  // The re-read after /clear holds this process's last reading, however old.
  await $.classic.SessionStart({ source: 'clear' })
  expect(await fiveHourCard($)).toMatch(/^5h: 10% used · time passed: 33% · reset: \d\d:\d\d$/)
})

test('a window whose reset is further off than it is long has none of its time passed', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  await measureFiveHour($, 2, '2026-10-06T05:05:00Z')
  expect(await fiveHourCard($)).toMatch(/^5h: 2% used · time passed: 0% · reset: \d\d:\d\d$/)
})

test('a window reads reset from the very moment it resets, its bar empty and its dash dim', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  await measureFiveHour($, 89, '2026-10-06T03:20:00Z')
  await clock.advance(3 * 3_600_000 + 20 * 60_000)

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const [, fiveHour] = await desktop.findAll({ type: 'Svg' })
  expect(fiveHour?.props.alt).toMatch(/^5h: reset · /)
  expect(fiveHour?.props.source).toContain('<rect y="2" width="0" height="8" rx="4"')
  expect((await desktop.find({ type: 'Text', text: /^—$/ }))?.props.dimColor).toBe(true)
  await desktop.unmount()
})

type Toast = { text: string; timeoutMs?: number }

const catchToasts = (on: On) => {
  const toasts: Toast[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e)
    return { value: undefined }
  })
  return toasts
}

const measureBoth = ($: Engine, fiveHour: [number, string], wk: [number, string]) =>
  $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: fiveHour[0], resetsAt: fiveHour[1] },
      { kind: 'seven_day', percentUsed: wk[0], resetsAt: wk[1] },
    ],
    changed: ['rateLimits'],
  })

test('a window on course to last exactly until its reset does not run out before it', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  const toasts = catchToasts(on)
  // 5h: half used with half of it, 2h30m, gone. wk: a quarter used with a quarter of it, 42 of 168 hours, gone.
  await measureBoth($, [50, '2026-10-06T02:30:00Z'], [25, '2026-10-11T06:00:00Z'])
  expect(toasts).toEqual([])
  expect(await fiveHourCard($)).toMatch(/^5h: 50% used · time passed: 50% · reset: \d\d:\d\d · at reset: ~100%$/)
})

test('a window already at its limit has no run-out left to forecast or to warn about', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  const toasts = catchToasts(on)
  await measureBoth($, [100, '2026-10-06T03:20:00Z'], [21, '2026-10-08T21:00:00Z'])
  expect(toasts).toEqual([])
  expect(await fiveHourCard($)).toMatch(/^5h: 100% used · time passed: 33% · reset: \d\d:\d\d$/)
})

test('the run-out toast counts windows apart by kind and by reset, and stays up 15 seconds', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  const toasts = catchToasts(on)
  const names = () => toasts.map(t => t.text.split(' ')[0])
  // 5h at 60% with 2h gone runs out; wk at 21% does not, then at 89% does, though 5h ahead of it is already warned.
  await measureBoth($, [60, '2026-10-06T03:00:00Z'], [21, '2026-10-08T21:00:00Z'])
  expect(names()).toEqual(['5h'])
  await measureBoth($, [61, '2026-10-06T03:00:00Z'], [89, '2026-10-08T21:00:00Z'])
  expect(names()).toEqual(['5h', 'wk'])
  // The next 5h window is a new one to warn about.
  await clock.advance(5 * 3_600_000)
  await measureBoth($, [60, '2026-10-06T08:00:00Z'], [89, '2026-10-08T21:00:00Z'])
  expect(names()).toEqual(['5h', 'wk', '5h'])
  expect(toasts.map(t => t.timeoutMs)).toEqual([15000, 15000, 15000])
})

test('two windows that reset at one moment each raise their own toast', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  const toasts = catchToasts(on)
  // wk at 99% with 165 of its 168 hours gone runs out 1h40m on.
  await measureBoth($, [60, '2026-10-06T03:00:00Z'], [99, '2026-10-06T03:00:00Z'])
  expect(toasts.map(t => t.text.split(',')[0])).toEqual(['5h runs out in ~1h20m', 'wk runs out in ~1h40m'])
})

test('two windows that reset at one moment each count their own +N%', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const { live, measure } = liveEngine(on)
  const shared = '2026-10-06T03:20:00Z'
  live.wkResetsAt = shared
  await measure($, 40, 10, 30, shared)
  await submit($, 'go', 'composer')
  await measure($, 43, 12, 30, shared)
  expect(await steps($)).toEqual(['+2%', '+2%', '+3%', '+3%'])

  // After a quiet stretch the first response's own figure for each window is its base.
  await clock.advance(20 * 60_000)
  await submit($, 'again', 'composer')
  live.fiveHour = 13
  live.wk = 45
  await mainStep($)
  await measure($, 49, 14, 30, shared)
  expect(await steps($)).toEqual(['+1%', '+1%', '+4%', '+4%'])
})

test("a message through Remote Control starts +N% over; a background agent's report does not", async ($, on) => {
  mock.clock(on, { now: NOW })
  const { measure } = liveEngine(on)
  await measure($, 40)
  await submit($, 'go', 'composer')
  await measure($, 42)
  await submit($, 'from my phone', 'bridge')
  await measure($, 43)
  expect(await steps($)).toEqual(['+1%', '+1%'])
  await submit($, '<agent-message from="a1">', 'peer')
  await measure($, 45)
  expect(await steps($)).toEqual(['+3%', '+3%'])
})

test('a stretch is quiet from ten minutes on, and for 5h up to a full hour', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const { live, measure } = liveEngine(on)
  const messageAfter = async (ms: number, wk: number, fiveHour: number) => {
    await clock.advance(ms)
    await submit($, 'go', 'composer')
    live.wk = wk
    live.fiveHour = fiveHour
    await mainStep($)
    await measure($, wk, fiveHour)
    return steps($)
  }
  await measure($, 40, 10)
  expect(await messageAfter(10 * 60_000, 43, 12)).toEqual([])
  expect(await messageAfter(10 * 60_000 - 1000, 46, 14)).toEqual(['+2%', '+2%', '+3%', '+3%'])
  expect(await messageAfter(60 * 60_000, 49, 16)).toEqual([])
})

test("a subagent's response does not end a quiet stretch", async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const { live, measure } = liveEngine(on)
  await measure($, 40)
  await clock.advance(20 * 60_000)
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 3, agentId: 'sub' })
  for await (const _ of stream);

  // Other sessions took wk from 40 to 47 before this message; its own response then adds one point.
  await submit($, 'go', 'composer')
  live.wk = 47
  await mainStep($)
  await measure($, 48)
  expect(await steps($)).toEqual(['+1%', '+1%'])
})

test('after a quiet stretch the old step goes with the first response, which alone reads the usage', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const { live, measure } = liveEngine(on)
  await measure($, 40)
  await submit($, 'go', 'composer')
  await mainStep($)
  await measure($, 43)
  // The message came right after a reading, and a measure that leaves the context alone needs no breakdown.
  expect(live.reads).toBe(0)

  await clock.advance(20 * 60_000)
  await submit($, 'again', 'composer')
  expect(await steps($)).toEqual(['+3%', '+3%'])
  live.wk = 43
  await mainStep($)
  expect(await steps($)).toEqual([])
  await mainStep($)
  expect(live.reads).toBe(1)
})

test('a first response that reports no reading of a window counts it from the last one', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const { live, measure } = liveEngine(on)
  await measure($, 40)
  await clock.advance(20 * 60_000)
  await submit($, 'go', 'composer')
  // usage() answers for the week after.
  live.wkResetsAt = '2026-10-15T21:00:00Z'
  live.wk = 1
  await mainStep($)
  await measure($, 43)
  expect(await steps($)).toEqual(['+3%', '+3%'])
})

test('a reading that fell shows no step, and a burst it broke no speed', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  await measureFiveHour($, 12, '2026-10-06T03:20:00Z')
  await submit($, 'go', 'composer')
  // Rises at 4, 8, 16 and 20 min, but the last reading is a point under the first.
  for (const pct of [13, 14, 10, 11, 12]) {
    await clock.advance(4 * 60_000)
    await measureFiveHour($, pct, '2026-10-06T03:20:00Z')
  }
  expect(await fiveHourCard($)).not.toContain('at this speed')
  await measureFiveHour($, 11, '2026-10-06T03:20:00Z')
  expect(await terminalText($)).toEqual(['ctx compact in 76k · 5h 11% (3h0m) · wk 89% (2d20h) · cache 83%'])
})

test('a burst of exactly ten minutes has a speed, drawn above the step', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  await measureFiveHour($, 12, '2026-10-06T03:20:00Z')
  await submit($, 'go', 'composer')
  // Rises at 5, 10 and 15 min: 2 points in 10 min, so the 85 left last 425 min.
  for (const pct of [13, 14, 15]) {
    await clock.advance(5 * 60_000)
    await measureFiveHour($, pct, '2026-10-06T03:20:00Z')
  }
  expect(await fiveHourCard($)).toMatch(
    /^5h: 15% used · time passed: 38% · reset: \d\d:\d\d · at reset: ~39% · at this speed: ~7h5m left · since last message: \+3%$/,
  )
  // A grey square each for 5h's forecast, speed and step and wk's run-out, after ctx's two ranks.
  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const grey = '#97958d'
  expect((await desktop.findAll({ type: 'Text', text: /^■ $/ })).map(s => s.props.color)).toEqual(['#3987e5', '#d95926', grey, grey, grey, grey])
  await desktop.unmount()
})

test('a 5h burst holds through a gap of exactly 15 minutes, and no longer', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  await measureFiveHour($, 12, '2026-10-06T04:00:00Z')
  // Rises at 15, 30 and 45 min: 2 points in 30 min, so the 85 left last 1275 min.
  for (const pct of [13, 14, 15]) {
    await clock.advance(15 * 60_000)
    await measureFiveHour($, pct, '2026-10-06T04:00:00Z')
  }
  await clock.advance(15 * 60_000)
  expect(await fiveHourCard($)).toContain('at this speed: ~21h15m left')
  await clock.advance(30_000)
  expect(await fiveHourCard($)).not.toContain('at this speed')
})

test('on a plan the cost step stays in cache\'s card, counted from your message after a quiet stretch too', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  const measure = (usd: number) =>
    $.session.measure({
      context: { tokens: 84000, window: 200000, percent: 42 },
      rateLimits: [{ kind: 'seven_day', percentUsed: 7 }],
      cost: { usd },
      changed: ['context'],
    })
  const step = async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const shown = (await ui.findAll({ type: 'Text', text: /^\+/ })).map(t => t.text)
    await ui.unmount()
    return shown
  }
  await measure(1)
  await submit($, 'go', 'composer')
  // Under half a cent would read +~$0.00.
  await measure(1.004)
  expect(await step()).toEqual([])
  await clock.advance(20 * 60_000)
  await submit($, 'again', 'composer')
  await measure(1.424)
  expect(await step()).toEqual(['+~$0.42'])
})

test('a long response dates the reading by its end and the cache by its start', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on)
  on('turn.step', async function* (_, e) {
    await clock.advance(9 * 60_000)
    const usage = { input_tokens: 4000, output_tokens: 500, cache_read_input_tokens: 70000, cache_creation_input_tokens: 10000, ephemeral_1h_input_tokens: 10000, model: 'm' }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage }
  })
  await measureFiveHour($, 12, '2026-10-06T03:20:00Z')
  await mainStep($)
  await clock.advance(5 * 60_000)

  // The response ended 5 min ago, so the reading is recent: 12% with 114 of 300 min gone ends near 32%.
  expect(await fiveHourCard($)).toContain('at reset: ~32%')
  // Its request began 14 min ago, so 46 of the hour are left.
  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await desktop.find({ type: 'Text', text: /^~46m$/ })).toBeDefined()
  await desktop.unmount()
})

test('a model switched to while the old one is still answering makes no fallback of the old one', async ($, on) => {
  mock.clock(on, { now: NOW })
  let sessionModel = 'claude-sonnet-5-5'
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.model', () => ({ value: sessionModel }))
  on('turn.step', async function* (_, e) {
    sessionModel = 'claude-haiku-5-5'
    const usage = { input_tokens: 4000, output_tokens: 500, cache_read_input_tokens: 70000, cache_creation_input_tokens: 10000, model: e.model }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage }
  })
  on('ui.render', ($, e) => $.ui.resolve(e).Box({}))
  await $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], changed: [] })
  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'claude-sonnet-5-5', messageCount: 3 }));
  expect(await terminalText($)).toEqual(['ctx 42% (84k/200k)'])
})

test("a fallback colours ctx's label and no other", async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  on('turn.step', async function* (_, e) {
    const usage = { input_tokens: 4000, output_tokens: 500, cache_read_input_tokens: 70000, cache_creation_input_tokens: 10000, model: e.model }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage }
  })
  await measureFiveHour($, 12, '2026-10-06T03:20:00Z')
  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'claude-haiku-5-5', messageCount: 3 }));

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const labels = await desktop.findAll({ type: 'Text', text: /^(ctx|5h|wk)$/ })
  expect(labels.map(t => t.props.color)).toEqual(['warning', undefined, undefined])
  await desktop.unmount()
})

test('a cost on the row stays there once the prompt cache has lapsed, and the bars leave it room', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.model', () => ({ value: 'm' }))
  on('session.usage', () => ({ value: { startedAt: NOW, context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [] } }))
  on('turn.step', async function* (_, e) {
    const usage = { input_tokens: 4000, output_tokens: 500, cache_read_input_tokens: 70000, cache_creation_input_tokens: 10000, ephemeral_5m_input_tokens: 10000, model: 'm' }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage }
  })
  on('ui.render', ($, e) => $.ui.resolve(e).Box({}))
  await $.session.measure({ context: { tokens: 84000, window: 200000, percent: 42 }, rateLimits: [], cost: { usd: 1.234 }, changed: ['context'] })
  await mainStep($)
  await clock.advance(6 * 60_000)

  const desktop = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await desktop.find({ type: 'Text', text: /^~\$1\.23$/ })).toBeDefined()
  await desktop.unmount()
  // 45 columns is 344.25 px. 20 characters (ctx 14, cost 6) cost 192, three inner gaps 15, one outer 16: 121.25 left.
  expect(await barWidths($, 45)).toEqual([121])
})

test('a window on the second row takes no room from the first row\'s bars', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on)
  await $.session.measure({
    context: { tokens: 84000, window: 200000, percent: 42 },
    rateLimits: [
      { kind: 'seven_day', percentUsed: 21, resetsAt: '2026-10-08T21:00:00Z' },
      { kind: 'spend_limit', percentUsed: 37, resetsAt: '2026-10-26T00:00:00Z' },
    ],
    changed: ['context', 'rateLimits'],
  })
  // As on an account with ctx and wk alone: 132.9 px left of 535.5, 66.45 for each bar.
  expect(await barWidths($, 70)).toEqual([66, 66, 66])
})
