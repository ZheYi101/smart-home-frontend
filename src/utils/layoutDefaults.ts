import type { ItemType } from '@/types/layout'

export function createId(prefix: string): string {
  const suffix = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10)
  return `${prefix}-${suffix}`
}

export function defaultProperties(type: ItemType): Record<string, unknown> {
  const properties: Record<string, unknown> = {}
  for (const property of type.configSchema?.properties ?? []) {
    if (property.default !== undefined && property.default !== null) {
      properties[property.key] = property.default
    }
  }
  return properties
}
