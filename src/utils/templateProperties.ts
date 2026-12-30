import type { ConfigProperty, ConfigSchema } from '@/types/layout'

export const propertyKinds = {
  string: '文字', number: '数值', boolean: '开关', enum: '单选', color: '颜色',
} satisfies Record<ConfigProperty['type'], string>

// 保留已有属性键，改显示名时不改变已布置物品与模板之间的关联。
export function propertyKind(key: string, label: string, type: ConfigProperty['type']): ConfigProperty {
  const base = { key, label, type }
  switch (type) {
    case 'boolean': return { ...base, default: false }
    case 'number': return { ...base, default: 0 }
    case 'color': return { ...base, default: '#c49064' }
    case 'enum': return { ...base, options: ['选项一', '选项二'], default: '选项一' }
    default: return { ...base, default: '' }
  }
}

export function propertyOptions(text: string, current: unknown) {
  const options = [...new Set(text.split(/[,，、\n]/).map(s => s.trim()).filter(Boolean))]
  return { options, default: typeof current === 'string' && options.includes(current) ? current : options[0] ?? null }
}

export function editableSchema(text: string): ConfigSchema | null {
  try {
    const schema = JSON.parse(text || '{"properties":[]}')
    if (!Array.isArray(schema?.properties) || !schema.properties.every((p: ConfigProperty) =>
      p && typeof p.key === 'string' && typeof p.label === 'string' && Object.hasOwn(propertyKinds, p.type) &&
      (p.options == null || (Array.isArray(p.options) && p.options.every(v => typeof v === 'string'))))) return null
    return schema
  } catch { return null }
}

export function propertyProblem(schema: ConfigSchema): string {
  const labels = new Set<string>()
  for (const [index, p] of schema.properties.entries()) {
    const label = p.label.trim()
    if (!label) return '请填写第 ' + (index + 1) + ' 项属性的名称。'
    if (labels.has(label)) return '属性「' + label + '」重复，请区分名称。'
    labels.add(label)
    if (p.type === 'enum' && !p.options?.length) return '请为「' + label + '」添加选项。'
    if (p.type !== 'number') continue
    if (p.minimum != null && p.maximum != null && p.minimum > p.maximum) return '「' + label + '」最小值超过最大值。'
    if (typeof p.default === 'number' && ((p.minimum != null && p.default < p.minimum) ||
      (p.maximum != null && p.default > p.maximum))) return '「' + label + '」的默认值超出范围。'
  }
  return ''
}
