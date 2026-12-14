import type { DeviceSnapshot } from '@/types/device'
import type { DeviceType, FloorView } from '@/types/layout'
import { capabilityLabel, optionLabel } from './deviceDisplay'

export interface Intent {
  device: DeviceSnapshot
  location: string
  key: string
  value: number | boolean | string
  description: string
  sensitive: boolean
}

const aliases: Record<string, string[]> = {
  'builtin.light': ['灯', '灯光', '照明', '智能灯'],
  'builtin.air_conditioner': ['空调'],
  'builtin.curtain': ['窗帘'],
  'builtin.smart-door': ['门', '智能门'],
  'builtin.motorized-window': ['窗', '窗户', '电动窗'],
}
const words: Record<string, string> = {
  制冷: 'cool', 制热: 'heat', 除湿: 'dry', 送风: 'fan', 自动: 'auto', 低风: 'low', 中风: 'medium', 高风: 'high',
}
const command = /^(打开|开启|开|关闭|关掉|关上|关|上锁|锁上|解锁|取消上锁)$/
const normalize = (text: string) => text.normalize('NFKC').trim().replace(/\s+/g, '').toLowerCase()
const digits = '零一二三四五六七八九'
function decimal(text: string) {
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text)
  if (text === '一百') return 100
  if (text.length === 1 && digits.includes(text)) return digits.indexOf(text)
  const parts = text.match(/^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/)
  if (!parts) return NaN
  return (parts[1] ? digits.indexOf(parts[1]) : 1) * 10 + digits.indexOf(parts[2])
}

function actionFor(action: string, device: DeviceSnapshot): [string, Intent['value']] | null {
  if (command.test(action)) {
    if (['解锁', '取消上锁', '上锁', '锁上'].includes(action)) return ['locked', ['上锁', '锁上'].includes(action)]
    const open = ['打开', '开启', '开'].includes(action)
    if (device.typeId === 'builtin.smart-door') return ['open', open]
    if (['builtin.curtain', 'builtin.motorized-window'].includes(device.typeId)) return ['opening', open ? 100 : 0]
    return ['power', open]
  }
  const cmd = action.replace(/^的/, '')
  const mode = cmd.match(/^(模式|风速)?(?:调为|调到|设置为|切换到|切到|设为|设成)?(制冷|制热|除湿|送风|自动|低风|中风|高风)(?:模式)?$/)
  if (mode) return [mode[1] === '风速' || mode[2].endsWith('风') && mode[2] !== '送风' ? 'fanSpeed' : 'mode', words[mode[2]]]
  const number = cmd.match(/^(亮度|色温|开合度|开度|温度|目标温度)?(?:调为|调到|调至|调成|设置为|设为|设成|调亮到|调暗到)?(百分之)?([\d.一二三四五六七八九十百零]+)(%|度|°c|k|成)?$/)
  if (!number) return null
  const name = number[1]
  const unit = number[4]
  const value = decimal(number[3]) * (unit === '成' ? 10 : 1)
  const key = name === '亮度' ? 'brightness' : name === '色温' ? 'colorTemperature'
    : name?.includes('温度') ? 'targetTemperature' : name ? 'opening'
      : device.typeId === 'builtin.light' ? 'brightness' : device.typeId === 'builtin.air_conditioner' ? 'targetTemperature' : 'opening'
  if (!Number.isFinite(value)) return null
  if ((number[2] || unit === '%' || unit === '成') && !['brightness', 'opening'].includes(key)) return null
  if ((unit === '度' || unit === '°c') && key !== 'targetTemperature') return null
  if (unit === 'k' && key !== 'colorTemperature') return null
  return [key, value]
}

export function parseCommand(
  text: string, devices: DeviceSnapshot[], floors: FloorView[], types: Map<string, DeviceType>,
): Intent[] {
  const phrase = normalize(text).replace(/[。！!]+$/, '').replace(/^(请帮我|帮我|请)?(把|将)?/, '')
  if (!phrase || /[，,、；;]|不要|别|如果|然后|并且|除了|或者|所有|全部/.test(phrase)) {
    throw new Error('请一次只指定一台设备和一个动作。')
  }
  const output: Intent[] = []
  let issue = ''
  for (const device of devices) {
    const floor = floors.find(item => item.id === device.floorId)
    const door = floor?.doorways.find(item => item.id === device.itemId)
    const rooms = floor?.rooms.filter(r => r.id === device.roomId || door?.roomIds.includes(r.id)) ?? []
    const prefixes = ['', ...(floor ? [floor.name] : []), ...rooms.flatMap(r => [r.name, (floor?.name ?? '') + r.name])]
    const names = [device.name, ...(aliases[device.typeId] ?? [])]
    const targets = prefixes.flatMap(prefix => names.flatMap(name => prefix ? [prefix + name, prefix + '的' + name] : [name]))
      .map(normalize).sort((a, b) => b.length - a.length)
    let match: [string, Intent['value']] | null = null
    for (const target of targets) {
      if (phrase.endsWith(target)) match = actionFor(phrase.slice(0, -target.length), device)
      if (!match && phrase.startsWith(target)) match = actionFor(phrase.slice(target.length), device)
      if (match) break
    }
    if (!match) continue
    const [key, value] = match
    const cap = types.get(device.typeId)?.capabilities.find(c => c.key === key && c.writable)
    if (!cap || (cap.valueType === 'enum' ? !cap.options?.includes(String(value)) : cap.valueType !== typeof value)) {
      issue = '设备没有可写的对应能力，请核对动作。'
      continue
    }
    if (typeof value === 'number' && (value < (cap.minimum ?? -Infinity) || value > (cap.maximum ?? Infinity))) {
      issue = capabilityLabel(key) + '超出范围，请输入 ' + (cap.minimum ?? '—') + ' 至 ' + (cap.maximum ?? '—') + (cap.unit ?? '') + '。'
      continue
    }
    const label = typeof value === 'boolean'
      ? key === 'locked' ? (value ? '上锁' : '解锁') : (value ? '打开' : '关闭')
      : capabilityLabel(key) + ' ' + optionLabel(String(value)) + (cap.unit ?? '')
    output.push({
      device, location: [floor?.name, rooms.map(room => room.name).join(' / ')].filter(Boolean).join(' · '),
      key, value, description: label,
      sensitive: (key === 'locked' && !value) || (key === 'open' && !!value)
        || (device.typeId === 'builtin.motorized-window' && key === 'opening' && Number(value) > 0),
    })
  }
  if (!output.length) throw new Error(issue || '未匹配到设备和动作。请核对房间、设备名称和参数，或使用设备面板。')
  return output
}
