import type { SuctionLevel } from '@/types/robot'

/** 吸力档位，从弱到强；取值与后端约定一致。 */
export const SUCTION_LEVELS: readonly SuctionLevel[] = ['quiet', 'standard', 'strong']

/** 档位的中文显示名，面板选择框与其他文案共用。 */
export const SUCTION_LABELS: Record<SuctionLevel, string> = {
  quiet: '安静',
  standard: '标准',
  strong: '强力',
}

/** 快照或输入里的档位是否认识；不认识的值一律按缺省处理。 */
export function isSuctionLevel(value: unknown): value is SuctionLevel {
  return value === 'quiet' || value === 'standard' || value === 'strong'
}

/** 档位的中文标签；未知或缺省视为标准档。 */
export function suctionLabel(level?: string | null): string {
  return isSuctionLevel(level) ? SUCTION_LABELS[level] : SUCTION_LABELS.standard
}
