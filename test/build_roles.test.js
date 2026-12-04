/* Copyright (c) 2018-2026 voxgig and other contributors, MIT License */
'use strict'

const { describe, test } = require('node:test')
const assert = require('node:assert/strict')

const { LOG } = require('./helper')

const Seneca = require('seneca')

const build_roles = require('../dist/build_roles').build_roles

// Exercise build_roles with the real seneca deps, no full plugin/entity stack.
const s0 = Seneca({ legacy: false }).test(LOG)

const deps = {
  deep: s0.util.deep,
  Patrun: s0.util.Patrun,
  error: s0.error.bind(s0)
}

function compile(roles, fields, ownerfield) {
  return build_roles(
    { roles, fields: fields || ['owner_id'], ownerfield: ownerfield || 'owner_id' },
    deps
  )
}

// Which ops a role is granted on an entity: null if no matching grant.
function grantFor(compiled, role, base, name) {
  const g = compiled[role] && compiled[role].find({ base, name })
  return g ? [...g.ops].sort() : null
}

const ALL = ['list', 'load', 'remove', 'save']

describe('build_roles', () => {

  test('role-without-inherits-gets-only-own-grants', () => {
    const compiled = compile({
      member: { grants: [{ entity: 'sys/note' }] },
      editor: { grants: [{ entity: 'sys/doc' }] }
    })

    // editor has no inherits: only its own grant, no member baseline.
    assert.deepEqual(grantFor(compiled, 'editor', 'sys', 'doc'), ALL)
    assert.equal(grantFor(compiled, 'editor', 'sys', 'note'), null)

    // member has only its own grant.
    assert.deepEqual(grantFor(compiled, 'member', 'sys', 'note'), ALL)
    assert.equal(grantFor(compiled, 'member', 'sys', 'doc'), null)
  })


  test('explicit-inherits-member-gets-member-grants', () => {
    const compiled = compile({
      member: { grants: [{ entity: 'sys/note' }] },
      editor: { inherits: ['member'], grants: [{ entity: 'sys/doc' }] }
    })

    assert.deepEqual(grantFor(compiled, 'editor', 'sys', 'doc'), ALL)
    assert.deepEqual(grantFor(compiled, 'editor', 'sys', 'note'), ALL)
  })


  test('multi-parent-unions-grants', () => {
    const compiled = compile({
      member: { grants: [{ entity: 'sys/note' }] },
      editor: { inherits: ['member'], grants: [{ entity: 'sys/doc' }] },
      billing: { inherits: ['member'], grants: [{ entity: 'sys/invoice' }] },
      super: { inherits: ['editor', 'billing'], grants: [{ entity: 'sys/audit' }] }
    })

    // super = own + editor(+member) + billing(+member): full union, no dupes.
    assert.deepEqual(grantFor(compiled, 'super', 'sys', 'audit'), ALL)
    assert.deepEqual(grantFor(compiled, 'super', 'sys', 'doc'), ALL)
    assert.deepEqual(grantFor(compiled, 'super', 'sys', 'invoice'), ALL)
    assert.deepEqual(grantFor(compiled, 'super', 'sys', 'note'), ALL)
  })


  test('specific-grant-unions-inherited-wildcard-ops', () => {
    const compiled = compile({
      member: { grants: [{ entity: '*', ops: ['load$'] }] },
      editor: { inherits: ['member'], grants: [{ entity: 'sys/doc', ops: ['save$'] }] }
    })

    // specific sys/doc grant unions the inherited wildcard, not shadows it.
    assert.deepEqual(grantFor(compiled, 'editor', 'sys', 'doc'), ['load', 'save'])
    assert.deepEqual(grantFor(compiled, 'editor', 'sys', 'other'), ['load'])
  })


  test('base-wildcard-unions-into-specific-entity', () => {
    const compiled = compile({
      reader: {
        grants: [
          { entity: 'sys/*', ops: ['list$', 'load$'] },
          { entity: 'sys/doc', ops: ['save$'] }
        ]
      }
    })

    // sys/doc folds in the broader sys/* ops; other sys entities keep them too.
    assert.deepEqual(grantFor(compiled, 'reader', 'sys', 'doc'), ['list', 'load', 'save'])
    assert.deepEqual(grantFor(compiled, 'reader', 'sys', 'note'), ['list', 'load'])
  })


  test('narrower-wildcard-spec-wins-over-broader', () => {
    const compiled = compile({
      reader: {
        grants: [
          { entity: '*', ops: ['load$'], spec: { read: { owner_id: true } } },
          { entity: 'sys/*', ops: ['load$'], spec: { read: { owner_id: false } } },
          { entity: 'sys/doc', ops: ['save$'] }
        ]
      }
    })

    // sys/doc is covered by both '*' and 'sys/*'; the narrower sys/* spec wins.
    const g = compiled.reader.find({ base: 'sys', name: 'doc' })
    assert.equal(g.spec.read.owner_id, false)
  })


  test('independent-branches-do-not-cross-contaminate', () => {
    const compiled = compile({
      member: { grants: [{ entity: 'sys/note' }] },
      editor: { grants: [{ entity: 'sys/doc' }] },
      auditor: { grants: [{ entity: 'sys/log', ops: ['list$', 'load$'] }] }
    })

    // editor and auditor both inherit only member, never each other.
    assert.equal(grantFor(compiled, 'editor', 'sys', 'log'), null)
    assert.equal(grantFor(compiled, 'auditor', 'sys', 'doc'), null)

    // and restricting one does not widen the other
    assert.deepEqual(grantFor(compiled, 'auditor', 'sys', 'log'), ['list', 'load'])
  })


  test('own-spec-wins-over-inherited', () => {
    const compiled = compile({
      member: { grants: [{ entity: 'sys/doc', spec: { read: { owner_id: true } } }] },
      opener: {
        inherits: ['member'],
        grants: [{ entity: 'sys/doc', spec: { read: { owner_id: false } } }]
      }
    })

    // own fragment applied last: opener relaxes the field member enforced.
    assert.equal(compiled.opener.find({ base: 'sys', name: 'doc' }).spec.read.owner_id, false)
    assert.equal(compiled.member.find({ base: 'sys', name: 'doc' }).spec.read.owner_id, true)
  })


  test('scope-disables-relaxed-axis-per-role', () => {
    const compiled = compile({
      member: { grants: [{ entity: 'sys/note' }] },
      admin: { scope: '*', inherits: ['member'], grants: [{ entity: '*' }] }
    })

    // admin scope relaxes owner_id on inherited grants too...
    const adminNote = compiled.admin.find({ base: 'sys', name: 'note' })
    assert.equal(adminNote.spec.read.owner_id, false)
    assert.equal(adminNote.spec.write.owner_id, false)

    // member (no scope) keeps enforcing it.
    const memberNote = compiled.member.find({ base: 'sys', name: 'note' })
    assert.notEqual(memberNote.spec.read?.owner_id, false)
  })


  test('scope-naming-unknown-axis-throws', () => {
    assert.throws(() => compile({
      member: { grants: [{ entity: 'sys/note' }] },
      admin: { scope: 'nope', grants: [{ entity: '*' }] }
    }), { message: /role-scope-unknown/ })
  })


  test('scope-retains-tenant-axis', () => {
    const compiled = compile(
      { admin: { scope: 'org_id', grants: [{ entity: '*' }] } },
      ['owner_id', 'org_id']
    )

    // scope:'org_id' relaxes the owner axis but keeps the tenant axis enforced.
    const g = compiled.admin.find({ base: 'sys', name: 'note' })
    assert.equal(g.spec.read.owner_id, false)
    assert.equal(g.spec.write.owner_id, false)
    assert.notEqual(g.spec.read.org_id, false)
    assert.notEqual(g.spec.write.org_id, false)
  })


  test('cycle-in-inherit-graph-throws', () => {
    assert.throws(() => compile({
      member: { grants: [{ entity: 'sys/note' }] },
      a: { inherits: ['b'], grants: [] },
      b: { inherits: ['a'], grants: [] }
    }), { message: /role-inherit-cycle/ })
  })


  test('unknown-parent-throws', () => {
    assert.throws(() => compile({
      member: { grants: [{ entity: 'sys/note' }] },
      editor: { inherits: ['ghost'], grants: [{ entity: 'sys/doc' }] }
    }), { message: /role-inherit-unknown/ })
  })
})
