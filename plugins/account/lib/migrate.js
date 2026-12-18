// One-time move of credential records from older key names to this component's
// `account/<id>` keys, so a signed-in user stays signed in and sign-out still
// finds the ai2e keys created earlier:
// - the earlier standalone package (ai4a-dsh-account) used `ai4a-account/*` and `dsh-account/sub2api`;
// - this component stored the ai2e MCP grant as `account/sub2api` before the ai2e rename.
export const LEGACY_RECORDS = [
  ['ai4a-account/identity', 'account/identity'],
  ['dsh-account/sub2api', 'account/ai2e'],
  ['account/sub2api', 'account/ai2e'],
  ['ai4a-account/keys', 'account/keys'],
]

/**
 * Copy each legacy record to its new key when the new key is empty, then delete the legacy record.
 * A record already present under the new key wins; the legacy copy is then discarded.
 * @returns the new keys that received a record.
 */
export async function migrateLegacyRecords(credentials, pairs = LEGACY_RECORDS) {
  if (!credentials || typeof credentials.readRecord !== 'function' || typeof credentials.modifyRecord !== 'function') return []
  const moved = []
  for (const [from, to] of pairs) {
    const legacy = await credentials.readRecord(from)
    if (legacy === undefined) continue
    let copied = false
    await credentials.modifyRecord(to, async current => {
      if (current !== undefined) return undefined
      copied = true
      return legacy
    })
    if (copied) moved.push(to)
    await credentials.deleteRecord(from)
  }
  return moved
}
