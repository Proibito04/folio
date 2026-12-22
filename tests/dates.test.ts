import assert from 'node:assert/strict'
import { test } from 'node:test'
import { timeOfDay } from '../lib/dates'

test('time of day changes at local boundaries and stays night across midnight', () => {
  for (const [time, expected] of [
    ['00:00:00', 'night'],
    ['05:59:59', 'night'],
    ['06:00:00', 'morning'],
    ['11:59:59', 'morning'],
    ['12:00:00', 'afternoon'],
    ['17:59:59', 'afternoon'],
    ['18:00:00', 'evening'],
    ['21:59:59', 'evening'],
    ['22:00:00', 'night'],
    ['23:59:59', 'night'],
  ]) {
    assert.equal(timeOfDay(new Date('2026-03-29T' + time)), expected, time)
  }
})
