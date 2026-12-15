import type { SchoolRole } from '../access/roles.js'
import { sha384, sha512, stableStringify } from '../fair/hash.js'

/** Approved NSA CNSA 2.0 / PP-26-4956 cryptographic suite. */
export const CNSA2_ALGORITHMS = [
  'ML-KEM-1024',
  'ML-DSA-87',
  'LMS',
  'XMSS',
  'AES-256-GCM',
  'SHA-384',
  'SHA-512',
] as const

/** Legacy / prohibited cryptographic algorithms and pre-1.3 TLS versions refused by PP-26-4956. */
export const CNSA2_PROHIBITED_ALGORITHMS = [
  'DSA',
  'ECDSA-P256',
  'ECDH-P256',
  'Ed25519',
  'Ed448',
  'EdDSA',
  'RSA-2048',
  'DH-2048',
  'BLS12-381',
  'BN254',
  'SHA-1',
  'SHA-256',
  'TLSv1.0',
  'TLSv1.1',
  'TLSv1.2',
] as const

export const CNSA2_MIN_TLS_VERSION = 'TLSv1.3'
export const LEGACY_PHASE_OUT_DEADLINE = '2030-12-31'
export const ML_DSA_87_PUBLIC_KEY_BYTES = 2592

export const PQC_DECISION_ROLES: readonly SchoolRole[] = ['admin', 'registrar']

export type LegacyWaiver = {
  dependency: string
  algorithm: string
  assignedRole: SchoolRole
  isolationControl: string
  replacementBy: string
  rationale?: string
}

export type PqcServicePosture = {
  service: string
  minTlsVersion: string
  symmetricCipher: string
  digestAlgorithm: string
  algorithms?: readonly string[]
  legacyWaivers?: readonly LegacyWaiver[]
}

export type LegalDocketCase = {
  kind: 'case'
  standard: 'NSA PP-26-4956 Action 6'
  service: string
  dependency: string
  algorithm: string
  assignedRole: SchoolRole
  isolationControl: string | null
  replacementBy: string | null
  deadline: typeof LEGACY_PHASE_OUT_DEADLINE
  blocking: boolean
  reason: string
}

export type PqcEvaluation = {
  service: string
  standard: 'NSA PP-26-4956 / CNSA 2.0'
  compliant: boolean
  blockingViolations: string[]
  warnings: string[]
  dockets: LegalDocketCase[]
  checkedAt: string
}

export type MlDsa87Signature = {
  algorithm: 'ML-DSA-87'
  publicKeyBytes: number
  publicKeyHex: string
  signatureHex: string
}

export type SealedComplianceReceipt = {
  standard: 'NSA PP-26-4956 / CNSA 2.0'
  payload: Record<string, unknown>
  canonicalJson: string
  sha384: string
  sha512: string
  sealedAt: string
  signature?: MlDsa87Signature
}

export class PqcComplianceError extends Error {
  readonly evaluation: PqcEvaluation

  constructor(message: string, evaluation: PqcEvaluation) {
    super(message)
    this.name = 'PqcComplianceError'
    this.evaluation = evaluation
  }
}

const ALLOWED_SET: ReadonlySet<string> = new Set(CNSA2_ALGORITHMS)
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const HEX_STRING = /^[0-9a-f]+$/i

export const isCnsa2Algorithm = (algorithm: string): boolean => ALLOWED_SET.has(algorithm)

/** Evaluates a non-upgradable legacy dependency waiver under NSA PP-26-4956 Action 6 and opens a legal docket case. */
export const triageLegacyDependency = (service: string, waiver: LegacyWaiver): LegalDocketCase => {
  const roleOk = PQC_DECISION_ROLES.includes(waiver.assignedRole)
  const isolation = waiver.isolationControl.trim()
  const replacement = waiver.replacementBy.trim()
  const dateValid = ISO_DATE.test(replacement)
  const beforeDeadline = dateValid && replacement <= LEGACY_PHASE_OUT_DEADLINE

  const reasons: string[] = []
  if (!roleOk) reasons.push(`assignedRole "${waiver.assignedRole}" is not a decision role (${PQC_DECISION_ROLES.join('/')})`)
  if (!isolation) reasons.push('isolationControl is required for legacy triage')
  if (!dateValid) reasons.push('replacementBy must be an ISO YYYY-MM-DD date')
  else if (!beforeDeadline) reasons.push(`replacementBy (${replacement}) exceeds deadline ${LEGACY_PHASE_OUT_DEADLINE}`)

  const blocking = reasons.length > 0
  return {
    kind: 'case',
    standard: 'NSA PP-26-4956 Action 6',
    service,
    dependency: waiver.dependency,
    algorithm: waiver.algorithm,
    assignedRole: waiver.assignedRole,
    isolationControl: isolation || null,
    replacementBy: replacement || null,
    deadline: LEGACY_PHASE_OUT_DEADLINE,
    blocking,
    reason: blocking
      ? reasons.join('; ')
      : 'triaged under NSA PP-26-4956 Action 6 with isolation control and pre-2031 replacement target',
  }
}

/** Evaluates a service cryptographic posture against NSA PP-26-4956 / CNSA 2.0 and emits structured legal dockets. */
export const evaluatePqcPosture = (posture: PqcServicePosture): PqcEvaluation => {
  const blockingViolations: string[] = []
  const warnings: string[] = []
  const dockets: LegalDocketCase[] = []

  if (posture.minTlsVersion !== CNSA2_MIN_TLS_VERSION) {
    const reason = `minTlsVersion must be ${CNSA2_MIN_TLS_VERSION} (got ${posture.minTlsVersion})`
    blockingViolations.push(reason)
    dockets.push({
      kind: 'case',
      standard: 'NSA PP-26-4956 Action 6',
      service: posture.service,
      dependency: posture.service,
      algorithm: posture.minTlsVersion,
      assignedRole: 'admin',
      isolationControl: null,
      replacementBy: null,
      deadline: LEGACY_PHASE_OUT_DEADLINE,
      blocking: true,
      reason,
    })
  }

  if (posture.symmetricCipher !== 'AES-256-GCM') {
    const reason = `symmetricCipher must be AES-256-GCM (got ${posture.symmetricCipher})`
    blockingViolations.push(reason)
    dockets.push({
      kind: 'case',
      standard: 'NSA PP-26-4956 Action 6',
      service: posture.service,
      dependency: posture.service,
      algorithm: posture.symmetricCipher,
      assignedRole: 'admin',
      isolationControl: null,
      replacementBy: null,
      deadline: LEGACY_PHASE_OUT_DEADLINE,
      blocking: true,
      reason,
    })
  }

  if (posture.digestAlgorithm !== 'SHA-384' && posture.digestAlgorithm !== 'SHA-512') {
    const reason = `digestAlgorithm must be SHA-384 or SHA-512 (got ${posture.digestAlgorithm})`
    blockingViolations.push(reason)
    dockets.push({
      kind: 'case',
      standard: 'NSA PP-26-4956 Action 6',
      service: posture.service,
      dependency: posture.service,
      algorithm: posture.digestAlgorithm,
      assignedRole: 'admin',
      isolationControl: null,
      replacementBy: null,
      deadline: LEGACY_PHASE_OUT_DEADLINE,
      blocking: true,
      reason,
    })
  }

  const evaluatedWaivers = (posture.legacyWaivers ?? []).map((w) => triageLegacyDependency(posture.service, w))
  const triagedLegacyAlgs = new Set(
    evaluatedWaivers.filter((d) => !d.blocking).map((d) => d.algorithm),
  )

  for (const alg of posture.algorithms ?? []) {
    if (!isCnsa2Algorithm(alg) && !triagedLegacyAlgs.has(alg)) {
      const reason = `algorithm "${alg}" is outside CNSA 2.0 allowlist without a valid triage waiver`
      blockingViolations.push(reason)
      dockets.push({
        kind: 'case',
        standard: 'NSA PP-26-4956 Action 6',
        service: posture.service,
        dependency: posture.service,
        algorithm: alg,
        assignedRole: 'admin',
        isolationControl: null,
        replacementBy: null,
        deadline: LEGACY_PHASE_OUT_DEADLINE,
        blocking: true,
        reason,
      })
    }
  }

  for (const docket of evaluatedWaivers) {
    dockets.push(docket)
    if (docket.blocking) {
      blockingViolations.push(`legacy waiver for ${docket.dependency} (${docket.algorithm}): ${docket.reason}`)
    } else {
      warnings.push(
        `triaged legacy dependency ${docket.dependency} (${docket.algorithm}) assigned to ${docket.assignedRole} until ${docket.replacementBy}`,
      )
    }
  }

  return {
    service: posture.service,
    standard: 'NSA PP-26-4956 / CNSA 2.0',
    compliant: blockingViolations.length === 0,
    blockingViolations,
    warnings,
    dockets,
    checkedAt: new Date().toISOString(),
  }
}

/** Fail-closed guard throwing PqcComplianceError when a service posture violates CNSA 2.0 requirements. */
export const assertPqcPosture = (posture: PqcServicePosture): PqcEvaluation => {
  const evaluation = evaluatePqcPosture(posture)
  if (!evaluation.compliant) {
    throw new PqcComplianceError(
      `CNSA 2.0 compliance failure for ${posture.service}: ${evaluation.blockingViolations.join('; ')}`,
      evaluation,
    )
  }
  return evaluation
}

/** Seals a governance or compliance payload with deterministic canonical JSON, SHA-384, SHA-512, and optional externally produced ML-DSA-87 signature metadata. */
export async function sealComplianceReceipt(
  payload: Record<string, unknown>,
  options?: { sealedAt?: string; mldsa87?: { publicKeyHex: string; signatureHex: string } },
): Promise<SealedComplianceReceipt> {
  const canonicalJson = stableStringify(payload)
  const [digest384, digest512] = await Promise.all([sha384(canonicalJson), sha512(canonicalJson)])
  const sealedAt = options?.sealedAt ?? new Date().toISOString()

  if (options?.mldsa87) {
    const pub = options.mldsa87.publicKeyHex.replace(/^0x/i, '').trim()
    const sig = options.mldsa87.signatureHex.replace(/^0x/i, '').trim()
    if (!HEX_STRING.test(pub) || pub.length !== ML_DSA_87_PUBLIC_KEY_BYTES * 2) {
      throw new Error(`ML-DSA-87 publicKeyHex must be ${ML_DSA_87_PUBLIC_KEY_BYTES} bytes (${ML_DSA_87_PUBLIC_KEY_BYTES * 2} hex chars)`)
    }
    if (!sig || !HEX_STRING.test(sig) || sig.length % 2 !== 0) {
      throw new Error('ML-DSA-87 signatureHex must be a non-empty valid hex string')
    }
    return {
      standard: 'NSA PP-26-4956 / CNSA 2.0',
      payload,
      canonicalJson,
      sha384: digest384,
      sha512: digest512,
      sealedAt,
      signature: {
        algorithm: 'ML-DSA-87',
        publicKeyBytes: ML_DSA_87_PUBLIC_KEY_BYTES,
        publicKeyHex: pub.toLowerCase(),
        signatureHex: sig.toLowerCase(),
      },
    }
  }

  return {
    standard: 'NSA PP-26-4956 / CNSA 2.0',
    payload,
    canonicalJson,
    sha384: digest384,
    sha512: digest512,
    sealedAt,
  }
}

/** Verifies canonical JSON, SHA-384, SHA-512, and ML-DSA-87 public key structural integrity on a sealed receipt. */
export async function verifyComplianceReceipt(
  receipt: SealedComplianceReceipt,
): Promise<{ intact: boolean; reason?: string; sha384Matches: boolean; sha512Matches: boolean }> {
  const canonicalJson = stableStringify(receipt.payload)
  const [expected384, expected512] = await Promise.all([sha384(canonicalJson), sha512(canonicalJson)])
  const sha384Matches = expected384 === receipt.sha384
  const sha512Matches = expected512 === receipt.sha512

  if (canonicalJson !== receipt.canonicalJson) {
    return { intact: false, reason: 'canonicalJson mismatch against payload', sha384Matches, sha512Matches }
  }
  if (!sha384Matches) {
    return { intact: false, reason: 'sha384 digest mismatch', sha384Matches, sha512Matches }
  }
  if (!sha512Matches) {
    return { intact: false, reason: 'sha512 digest mismatch', sha384Matches, sha512Matches }
  }

  if (receipt.signature) {
    const s = receipt.signature
    if (
      s.algorithm !== 'ML-DSA-87' ||
      s.publicKeyBytes !== ML_DSA_87_PUBLIC_KEY_BYTES ||
      !HEX_STRING.test(s.publicKeyHex) ||
      s.publicKeyHex.length !== ML_DSA_87_PUBLIC_KEY_BYTES * 2 ||
      !s.signatureHex ||
      !HEX_STRING.test(s.signatureHex) ||
      s.signatureHex.length % 2 !== 0
    ) {
      return { intact: false, reason: 'invalid ML-DSA-87 signature envelope metadata', sha384Matches, sha512Matches }
    }
  }

  return { intact: true, sha384Matches, sha512Matches }
}
