import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PathObjective } from '../lib/path'
import { textPriorities } from '../lib/priority-text'
import type { Course, Source } from '../lib/types'

const deck = (id: string): Source => ({
  id,
  kind: 'notes',
  name: id,
  questions: [],
  fingerprint: id,
  pages: Array.from({ length: 167 }, (_, i) => ({ number: i + 1, text: id + ' ' + (i + 1) })),
})
const course: Course = {
  name: 'Reti',
  format: '',
  minutes: 50,
  examDate: '',
  attempts: [],
  objectives: [],
  sources: [deck('vpn')],
}
const topic = (title: string, page: number, sourceId = 'vpn'): PathObjective => ({
  id: title,
  title,
  apply: false,
  description: '',
  refs: [{ page, sourceId }],
})

test('VPN table preserves explicit scores across sections, without treating summaries or exercise lists as rows', () => {
  const rows: [number, string, number][] = [
    [80, 'Security Association (SA) e SAD', 10],
    [87, 'Security Policy Database (SPD)', 10],
    [93, 'AH ed ESP', 10],
    [99, 'Tunnel e Transport Mode', 10],
    [104, 'Campi protetti e struttura dei pacchetti', 10],
    [108, 'Combinazioni di Security Associations', 10],
    [45, 'GRE', 7],
    [70, 'Introduzione e architettura IPsec', 8],
    [147, 'Monitorability e Skewed Channel', 9],
    [3, 'Fondamenti VPN', 6],
    [52, 'L2TP e PPTP', 4],
    [113, 'IKE', 6],
    [125, 'SSL VPN', 5],
    [143, 'VPN, firewall, NAT e IDS', 6],
    [152, 'MPLS, BGP, VRF e PWE3', 5],
  ]
  const objectives = rows.map(([page, title]) => topic(title, page + 1))
  const text = `Per il capitolo VPN, considerando gli esami precedenti, ti consiglio di concentrarti sui seguenti intervalli (numerazione delle pagine del PDF).
🔴 Priorità assoluta — Pagine 80–112
Pagine Argomento Importanza
80–86 Security Association (SA) e SAD 10/10
87–92 Security Policy Database (SPD) 10/10
93–98 AH ed ESP 10/10
99–103 Tunnel e Transport Mode 10/10
104–107 Campi protetti e struttura dei pacchetti 10/10
108–112 Combinazioni di Security Associations 10/10
Sono 33 slide sulle quali investirei la maggior parte del tempo.

In particolare, evidenzierei le pagine 90, 102, 103, 106, 107 e 112 per gli esercizi pratici.
🟠 Priorità alta
Pagine Argomento Importanza
45–51 GRE 7/10
70–79 Introduzione e architettura IPsec 8/10
147–150 Monitorability e Skewed Channel 9/10
🟢 Ripasso concettuale
Pagine Argomento Importanza
3–44 Fondamenti VPN 6/10
52–69 L2TP e PPTP 4/10
113–124 IKE 6/10
125–142 SSL VPN 5/10
143–146 VPN, firewall, NAT e IDS 6/10
152–167 MPLS, BGP, VRF e PWE3 5/10
Se hai poco tempo, studia benissimo le pagine 80–112 e 147–150. Sono appena 37 slide su 167 e coprono gli argomenti VPN richiesti nei cinque appelli effettivi analizzati.`
  const { matches, unmatched } = textPriorities(course, [...objectives, topic('Sommario', 151)], text)
  assert.deepEqual(unmatched, [])
  assert.deepEqual(
    matches.map(({ id, score }) => [id, score]),
    rows.map(([, title, score]) => [title, score]),
  )
  assert.match(matches[0].reason, /80–86/)
})

test('page cues require an unambiguous teaching source and cannot escape a selection', () => {
  const multi = { ...course, sources: [...course.sources, deck('other'), { ...deck('mock'), heldOut: true }] }
  const topics = [topic('GRE', 45), topic('DNS', 45, 'other'), topic('Reserved', 45, 'mock')]
  const text = 'pp. 45-51 9/10'
  assert.deepEqual(textPriorities(multi, topics, text), { matches: [], unmatched: [text] })
  const { matches, unmatched } = textPriorities(multi, topics, text + '\nDNS 9/10\nReserved 7/10', 'vpn')
  assert.deepEqual(
    matches.map((m) => m.id),
    ['GRE'],
  )
  assert.deepEqual(unmatched, ['DNS 9/10', 'Reserved 7/10'])
  assert.deepEqual(textPriorities(multi, topics, text, 'mock').matches, [])
})

test('clear prose, acronyms and narrow rows outweigh broad page summaries', () => {
  const topics = [
    topic('Security Policy Database', 90),
    topic('GRE', 45),
    topic('SSL VPN', 125),
    topic('IKE', 113),
  ]
  const { matches, unmatched } = textPriorities(
    course,
    topics,
    'SPD 10/10, GRE 7/10. Per SSL VPN basta un ripasso concettuale.\nPriorità alta\n113–124 IKE\nPagine 1–150 2/10\n| 113 — 124 | **IKE** | 6 / 10 |',
  )
  assert.deepEqual(unmatched, [])
  assert.deepEqual(
    matches.map(({ score }) => score),
    [10, 7, 2, 6],
  )
  assert.deepEqual(
    textPriorities(
      course,
      topics,
      'Per SSL VPN basta un ripasso concettuale.\nPriorità alta\n113–124 IKE',
    ).matches.map((m) => m.score),
    [4, 8],
  )
})

test('no partial word matches, ambiguous titles, invalid scales, or inverted pages', () => {
  const topics = [topic('GRE', 45), topic('SSL VPN', 125), topic('Fondamenti VPN', 4)]
  const lines = ['GRECIA 9/10', 'VPN 8/10', 'GRE 11/10', 'GRE 0/10', 'GRE 7,5/10', 'Pagine 50–45 GRE 8/10']
  assert.deepEqual(textPriorities(course, topics, lines.join('\n')), { matches: [], unmatched: lines })
})

test('named topics sharing pages, conflicting evidence and incidental counts', () => {
  const topics = [topic('GRE', 45), topic('IPsec', 45), topic('IKE', 113), topic('Altro', 33)]
  const { matches, unmatched } = textPriorities(
    course,
    topics,
    'p. 45 · GRE 7/10\nPagine 45–51 IKE 10/10\nIKE è fondamentale. Non dare priorità alta a IPsec\nPriorità bassa\n33 slide da ripassare',
  )
  assert.deepEqual(
    matches.map(({ id, score }) => [id, score]),
    [
      ['GRE', 7],
      ['IKE', 10],
    ],
  )
  assert.deepEqual(unmatched, ['Pagine 45–51 IKE 10/10', 'Non dare priorità alta a IPsec'])
})

test('a scored topic beats an incidental page overlap and known acronyms cannot target the wrong pages', () => {
  const ipsec = topic('IPsec', 70)
  ipsec.refs.push({ sourceId: 'vpn', page: 80 })
  const lines = [
    '70–79 Introduzione e architettura IPsec 8/10',
    '80–86 Security Association (SA) e SAD 10/10',
  ]
  for (const order of [lines, lines.toReversed()]) {
    const { matches } = textPriorities(course, [ipsec], order.join('\n'))
    assert.deepEqual(
      matches.map((m) => m.score),
      [8],
    )
  }
  const cue = '45–51 SPD 10/10'
  assert.deepEqual(textPriorities(course, [topic('Security Policy Database', 90), topic('GRE', 45)], cue), {
    matches: [],
    unmatched: [cue],
  })
})
