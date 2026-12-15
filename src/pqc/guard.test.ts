import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Config } from 'payload'

import { complianceTools } from '../mcp/compliance.js'
import { isPublicTool } from '../mcp/registry.js'
import { schoolPlugin } from '../plugins/composite.js'
import { pqcCompliancePlugin, sealPqcComplianceHook } from '../plugins/pqc/index.js'
import {
  CNSA2_ALGORITHMS,
  CNSA2_PROHIBITED_ALGORITHMS,
  LEGACY_PHASE_OUT_DEADLINE,
  ML_DSA_87_PUBLIC_KEY_BYTES,
  PqcComplianceError,
  assertPqcPosture,
  evaluatePqcPosture,
  isCnsa2Algorithm,
  sealComplianceReceipt,
  verifyComplianceReceipt,
} from './guard.js'

const compliantPosture = {
  service: 'school-portal',
  minTlsVersion: 'TLSv1.3',
  symmetricCipher: 'AES-256-GCM',
  digestAlgorithm: 'SHA-384',
  algorithms: [...CNSA2_ALGORITHMS],
}

test('compliant CNSA 2.0 posture passes evaluatePqcPosture and assertPqcPosture with no dockets', () => {
  for (const alg of CNSA2_ALGORITHMS) assert.equal(isCnsa2Algorithm(alg), true)
  for (const legacy of CNSA2_PROHIBITED_ALGORITHMS) assert.equal(isCnsa2Algorithm(legacy), false)

  const evaluation = evaluatePqcPosture(compliantPosture)
  assert.equal(evaluation.compliant, true)
  assert.deepEqual(evaluation.blockingViolations, [])
  assert.deepEqual(evaluation.warnings, [])
  assert.deepEqual(evaluation.dockets, [])

  const checked = assertPqcPosture(compliantPosture)
  assert.equal(checked.compliant, true)
})

test('weak TLS, weak cipher, weak digest, and prohibited algorithms fail closed with legal dockets', () => {
  const weak = {
    service: 'school-legacy-edge',
    minTlsVersion: 'TLSv1.2',
    symmetricCipher: 'AES-128-CBC',
    digestAlgorithm: 'SHA-256',
    algorithms: ['DSA', 'EdDSA', 'ECDSA-P256'],
  }

  const evaluation = evaluatePqcPosture(weak)
  assert.equal(evaluation.compliant, false)
  assert.equal(evaluation.blockingViolations.length, 6)
  assert.equal(evaluation.dockets.length, 6)
  for (const docket of evaluation.dockets) {
    assert.equal(docket.kind, 'case')
    assert.equal(docket.blocking, true)
    assert.equal(docket.deadline, LEGACY_PHASE_OUT_DEADLINE)
  }

  assert.throws(
    () => assertPqcPosture(weak),
    (err: unknown) => err instanceof PqcComplianceError && err.evaluation.dockets.length === 6,
  )
})

test('legacy dependency triage allows scoped Action 6 waivers and blocks invalid roles or post-2030 dates', () => {
  const triaged = evaluatePqcPosture({
    ...compliantPosture,
    algorithms: ['AES-256-GCM', 'SHA-384', 'secp256k1'],
    legacyWaivers: [
      {
        dependency: 'legacy-hsm-bridge',
        algorithm: 'secp256k1',
        assignedRole: 'registrar',
        isolationControl: 'airgapped subnet + reverse proxy mTLS 1.3',
        replacementBy: '2029-12-31',
      },
    ],
  })

  assert.equal(triaged.compliant, true)
  assert.equal(triaged.dockets.length, 1)
  assert.equal(triaged.dockets[0]!.kind, 'case')
  assert.equal(triaged.dockets[0]!.blocking, false)
  assert.equal(triaged.dockets[0]!.assignedRole, 'registrar')
  assert.equal(triaged.warnings.length, 1)

  const invalidRole = evaluatePqcPosture({
    ...compliantPosture,
    algorithms: ['AES-256-GCM', 'SHA-384', 'RSA-2048'],
    legacyWaivers: [
      {
        dependency: 'legacy-ldap',
        algorithm: 'RSA-2048',
        assignedRole: 'teacher',
        isolationControl: 'vpn-only',
        replacementBy: '2029-06-01',
      },
    ],
  })
  assert.equal(invalidRole.compliant, false)

  const expiredDate = evaluatePqcPosture({
    ...compliantPosture,
    legacyWaivers: [
      {
        dependency: 'legacy-pki',
        algorithm: 'RSA-2048',
        assignedRole: 'admin',
        isolationControl: 'vlan-isolated',
        replacementBy: '2031-01-01',
      },
    ],
  })
  assert.equal(expiredDate.compliant, false)
})

test('sealComplianceReceipt and verifyComplianceReceipt detect tampering and enforce ML-DSA-87 key size', async () => {
  const pubHex = 'ab'.repeat(ML_DSA_87_PUBLIC_KEY_BYTES)
  const sigHex = 'cd'.repeat(64)
  const receipt = await sealComplianceReceipt(
    { school: 'sofia-1', compliant: true },
    { sealedAt: '2026-12-16T00:00:00Z', mldsa87: { publicKeyHex: pubHex, signatureHex: sigHex } },
  )

  assert.equal(receipt.sha384.length, 96)
  assert.equal(receipt.sha512.length, 128)
  assert.equal(receipt.signature?.algorithm, 'ML-DSA-87')
  assert.equal(receipt.signature?.publicKeyBytes, ML_DSA_87_PUBLIC_KEY_BYTES)

  const verified = await verifyComplianceReceipt(receipt)
  assert.deepEqual(verified, { intact: true, sha384Matches: true, sha512Matches: true })

  const tampered = { ...receipt, payload: { school: 'sofia-1', compliant: false } }
  const failed = await verifyComplianceReceipt(tampered)
  assert.equal(failed.intact, false)
  assert.equal(failed.sha384Matches, false)

  await assert.rejects(
    () =>
      sealComplianceReceipt(
        { school: 'sofia-1' },
        { mldsa87: { publicKeyHex: 'ab'.repeat(32), signatureHex: sigHex } },
      ),
    /2592 bytes/,
  )
})

test('pqcCompliancePlugin stamps pqcDigestSha384 and fails closed on weak posture or writes', async () => {
  const base = {
    collections: [{ fields: [], slug: 'receipt-roots' }],
  } as unknown as Config

  const okConfig = (await pqcCompliancePlugin({ posture: compliantPosture })(base)) as Config
  assert.equal(typeof okConfig.onInit, 'function')
  await okConfig.onInit!({} as never)

  const roots = okConfig.collections!.find((c) => c.slug === 'receipt-roots')!
  assert.ok(roots.fields.some((f) => 'name' in f && f.name === 'pqcDigestSha384'))

  const stamped = (await sealPqcComplianceHook({
    data: { root: 'abc', seq: 1 },
  } as never)) as Record<string, unknown>
  assert.equal(typeof stamped.pqcDigestSha384, 'string')
  assert.equal((stamped.pqcDigestSha384 as string).length, 96)

  await assert.rejects(
    async () => {
      await sealPqcComplianceHook({
        data: { cryptoPosture: { ...compliantPosture, minTlsVersion: 'TLSv1.2' } },
      } as never)
    },
    PqcComplianceError,
  )

  const badConfig = (await pqcCompliancePlugin({
    posture: { ...compliantPosture, symmetricCipher: 'AES-128-GCM' },
  })(base)) as Config
  await assert.rejects(async () => {
    await badConfig.onInit!({} as never)
  }, PqcComplianceError)

  const viaComposite = (await schoolPlugin({
    verifySchema: false,
    pqc: { posture: compliantPosture },
  })({
    collections: [
      { fields: [], slug: 'tenants' },
      { fields: [], slug: 'users' },
      { fields: [], slug: 'media', upload: true },
    ],
  } as unknown as Config)) as Config
  assert.equal(typeof viaComposite.onInit, 'function')
  await viaComposite.onInit!({} as never)
})

test('school_pqc_compliance_guard MCP tool is private and returns sealed evaluation and legal dockets', async () => {
  const tool = complianceTools.find((t) => t.name === 'school_pqc_compliance_guard')!
  assert.ok(tool, 'school_pqc_compliance_guard must be registered')
  assert.equal(isPublicTool(tool), false)
  assert.deepEqual(tool.allowedRoles, ['admin', 'registrar'])

  const res = await tool.handler(
    {
      service: 'mcp-edge',
      minTlsVersion: 'TLSv1.2',
      symmetricCipher: 'AES-256-GCM',
      digestAlgorithm: 'SHA-384',
    },
    {} as never,
  )
  const parsed = JSON.parse(res.content[0]!.text) as {
    evaluation: { compliant: boolean; dockets: { kind: string; blocking: boolean }[] }
    receipt: { sha384: string; sha512: string }
  }
  assert.equal(parsed.evaluation.compliant, false)
  assert.equal(parsed.evaluation.dockets.length, 1)
  assert.equal(parsed.evaluation.dockets[0]!.kind, 'case')
  assert.equal(parsed.evaluation.dockets[0]!.blocking, true)
  assert.equal(parsed.receipt.sha384.length, 96)
  assert.equal(parsed.receipt.sha512.length, 128)
})
