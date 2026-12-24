import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isBriefJustification, referenceReason } from '../lib/justification'
import type { Exercise } from '../lib/path-schema'

test('a choice justification states one brief reason in the exercise language', () => {
  assert.ok(
    isBriefJustification(
      'Only the analyzer can compare the modification time with approved maintenance windows.',
      'en',
    ),
  )
  assert.ok(isBriefJustification('Il revisore deve solo consultare il documento fino a stasera.', 'it'))
  assert.ok(isBriefJustification('La versione 2.1 supporta questo formato.', 'it'))
  assert.ok(!isBriefJustification('The sensor reports the change. The analyzer checks it.', 'en'))
  assert.ok(!isBriefJustification('Il revisore deve leggere il documento. Basta la sola lettura.', 'it'))
  assert.ok(!isBriefJustification('Sola lettura\n- Nessuna modifica', 'it'))
  assert.ok(!isBriefJustification(' ', 'it'))
})

test('new model answers fit both the word and character budgets', () => {
  assert.ok(isBriefJustification('word '.repeat(20), 'en'))
  assert.ok(!isBriefJustification('word '.repeat(21), 'en'))
  assert.ok(isBriefJustification('abcdefgh '.repeat(17) + '1234567', 'en'))
  assert.ok(!isBriefJustification('abcdefgh '.repeat(17) + '12345678', 'en'))
})

test('old references keep a whole reason in the original language, without modifying their grading data', () => {
  const model =
    'The sensors supply the modification time and approved intervals, the analyzer must compare them because neither observation alone establishes a violation, and the console presents the resulting alert.'
  const why = 'The analyzer checks whether the change falls outside an approved maintenance window.'
  const e = {
    type: 'choiceJustify',
    lang: 'en',
    model,
    options: [
      { correct: false, why: 'Incorrect option.' },
      { correct: true, why },
    ],
  } as Extract<Exercise, { type: 'choiceJustify' }>
  assert.equal(referenceReason(e, 'it'), why)
  assert.equal(e.model, model)
  assert.equal(referenceReason({ ...e, model: why + ' More context follows.' }, 'en'), why)
  assert.equal(
    referenceReason({ ...e, lang: undefined, model: 'Prima frase. Seconda frase.', modelEn: why }, 'it'),
    'Prima frase.',
  )
})
