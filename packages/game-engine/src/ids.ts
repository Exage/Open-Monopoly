export function isValidId(id: string): boolean {
  return typeof id === 'string' && id.trim().length > 0
}

export function collectUniqueIds(ids: readonly string[]): Set<string> | null {
  if (!Array.isArray(ids)) {
    return null
  }
  const seen = new Set<string>()
  for (const id of ids) {
    if (!isValidId(id) || seen.has(id)) {
      return null
    }
    seen.add(id)
  }
  return seen
}
