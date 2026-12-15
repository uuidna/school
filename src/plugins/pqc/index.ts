import type { CollectionBeforeChangeHook, Plugin } from 'payload'

import { sha384, stableStringify } from '../../fair/hash.js'
import { assertPqcPosture, type PqcServicePosture } from '../../pqc/guard.js'

export type PqcPluginOptions = {
  /** Collections whose documents carry a SHA-384 tamper seal (`pqcDigestSha384`). Defaults to `['receipt-roots']`. */
  collections?: readonly string[]
  /** Fail-closed service posture validated at Payload `onInit`. */
  posture?: PqcServicePosture
}

/** Validates any embedded `cryptoPosture` write against CNSA 2.0 rules and seals the document with `pqcDigestSha384`. */
export const sealPqcComplianceHook: CollectionBeforeChangeHook = async ({ data }) => {
  const record = data as Record<string, unknown>
  if (record.cryptoPosture && typeof record.cryptoPosture === 'object') {
    assertPqcPosture(record.cryptoPosture as PqcServicePosture)
  }
  const copy: Record<string, unknown> = { ...record }
  delete copy.pqcDigestSha384
  const pqcDigestSha384 = await sha384(stableStringify(copy))
  return { ...record, pqcDigestSha384 }
}

/** Attaches automated CNSA 2.0 `beforeChange` hooks and optional `onInit` posture enforcement to Payload collections. */
export const pqcCompliancePlugin =
  (options: PqcPluginOptions = {}): Plugin =>
  (config) => {
    const slugs = new Set(options.collections ?? ['receipt-roots'])
    const collections = (config.collections ?? []).map((collection) =>
      slugs.has(collection.slug)
        ? {
            ...collection,
            fields: [
              ...(collection.fields ?? []),
              {
                admin: { readOnly: true },
                name: 'pqcDigestSha384',
                type: 'text' as const,
              },
            ],
            hooks: {
              ...collection.hooks,
              beforeChange: [...(collection.hooks?.beforeChange ?? []), sealPqcComplianceHook],
            },
          }
        : collection,
    )

    if (!options.posture) {
      return { ...config, collections }
    }

    const posture = options.posture
    const priorOnInit = config.onInit
    return {
      ...config,
      collections,
      onInit: async (payload) => {
        assertPqcPosture(posture)
        await priorOnInit?.(payload)
      },
    }
  }
