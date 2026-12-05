/* Copyright (c) 2026 voxgig and other contributors, MIT License */
'use strict'

const assert = require('node:assert/strict')

// Seneca test mode logs every action error with a full stack trace. Many of
// these tests deliberately trigger denials, so the expected errors drown out
// the results. Pass LOG to `.test()` to keep test mode (error propagation,
// callpoints) with the log silenced. Set SENECA_TEST_LOG=test (or any Seneca
// log level) to see the errors again when debugging.
const LOG = process.env.SENECA_TEST_LOG || 'silent'

function partial(actual, expected) {
  if (Array.isArray(expected)) {
    assert.equal(actual.length, expected.length)
  }
  assert.partialDeepStrictEqual(actual, expected)
}

module.exports = { LOG, partial }
