import type { DeviceSnapshot } from '@/types/device'
import type { DeviceType, FloorView } from '@/types/layout'
import type { RobotAction, RobotScope } from '@/types/robot'
import { capabilityLabel, needsConfirmation, optionLabel } from './deviceDisplay'

export interface Intent {
  device: DeviceSnapshot
  location: string
  key: string
  value: number | boolean | string
  /** 机器人指令的清扫范围：start 为整层或按房间，其余动作不带范围。 */
  scope?: RobotScope
  description: string
  sensitive: boolean
}

const aliases: Record<string, string[]> = {
  'builtin.light': ['灯', '灯光', '照明', '智能灯'],
  'builtin.air_conditioner': ['空调'],
  'builtin.curtain': ['窗帘'],
  'builtin.smart-door': ['门', '智能门'],
  'builtin.motorized-window': ['窗', '窗户', '电动窗'],
  'builtin.robot_vacuum': ['扫地机器人', '扫地机', '机器人'],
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

// 机器人没有可写能力：动作短语直接映射为 robot 指令，清扫范围由 scope 表达。
const robotVerbs: Record<string, RobotAction> = {
  开始打扫: 'start', 打扫: 'start', 开始清扫: 'start', 清扫: 'start', 扫地: 'start', 开始: 'start', 打开: 'start',
  暂停: 'pause',
  继续: 'resume', 继续清扫: 'resume', 继续打扫: 'resume',
  停止: 'stop', 停止清扫: 'stop', 停止打扫: 'stop', 关闭: 'stop',
  回充: 'dock', 回去充电: 'dock', 返回充电座: 'dock', 回充一下: 'dock',
}
const robotLabels: Record<RobotAction, string> = {
  start: '开始清扫', pause: '暂停清扫', resume: '继续清扫', stop: '停止清扫', dock: '返回充电座',
  suction: '调节吸力',
}
const robotRoomPhrase = /^(?:开始打扫|开始清扫|打扫一下|扫一下|打扫|清扫|扫地)(.+)$/
const robotBarePhrases: Record<string, RobotAction> = {
  开始打扫: 'start', 打扫卫生: 'start', 开始清扫: 'start', 扫地: 'start',
  暂停清扫: 'pause', 停止清扫: 'stop', 继续清扫: 'resume', 继续打扫: 'resume',
  回充: 'dock', 回去充电: 'dock',
}

function robotIntent(device: DeviceSnapshot, location: string, action: RobotAction, scope?: RobotScope, room?: string): Intent {
  return {
    device, location, key: 'robot', value: action, scope,
    description: action === 'start' ? '开始清扫（' + (room ?? '整层') + '）' : robotLabels[action],
    sensitive: false,
  }
}

function matchFor(action: string, device: DeviceSnapshot): [string, Intent['value']] | null {
  if (device.typeId !== 'builtin.robot_vacuum') return actionFor(action, device)
  const verb = robotVerbs[action]
  return verb ? ['robot', verb] : null
}

// 「打扫卧室」这类动词 + 房间的说法：不是这种说法就返回 null；是但找不到房间或那层没有机器人就报错。
function robotRoomIntent(text: string, candidates: DeviceSnapshot[], floors: FloorView[]): Intent | null {
  const roomMatch = text.replace(/的?卫生$/, '').match(robotRoomPhrase)
  if (!roomMatch) return null
  const name = roomMatch[1]
  const hits = floors.flatMap(floor => floor.rooms.filter(room => room.name === name).map(room => ({ floor, room })))
  if (!hits.length) throw new Error('没有找到叫“' + name + '”的房间。')
  if (hits.length > 1) throw new Error('有多间叫“' + name + '”的房间，请说明楼层。')
  const { floor, room } = hits[0]
  const robots = candidates.filter(device => device.typeId === 'builtin.robot_vacuum' && device.floorId === floor.id)
  if (!robots.length) throw new Error('这个楼层没有扫地机器人。')
  if (robots.length > 1) throw new Error('这个楼层有多台扫地机器人，请说明是哪台。')
  return robotIntent(robots[0], [floor.name, room.name].join(' · '), 'start', { roomIds: [room.id] }, room.name)
}

// 没带设备名的机器人说法：先按“动词 + 房间”找房间，再按整句短语控制家里唯一的扫地机器人。
function robotPhraseIntent(phrase: string, devices: DeviceSnapshot[], floors: FloorView[]): Intent | null {
  const scoped = robotRoomIntent(phrase, devices, floors)
  if (scoped) return scoped
  const action = robotBarePhrases[phrase]
  if (!action) return null
  const robots = devices.filter(device => device.typeId === 'builtin.robot_vacuum')
  if (!robots.length) throw new Error('家里没有扫地机器人。')
  if (robots.length > 1) throw new Error('有多台扫地机器人，请说明是哪台。')
  const floor = floors.find(item => item.id === robots[0].floorId)
  return robotIntent(robots[0], floor?.name ?? '', action, action === 'start' ? { roomIds: [] } : undefined)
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
    let scoped: Intent | null = null
    for (const target of targets) {
      if (phrase.endsWith(target)) match = matchFor(phrase.slice(0, -target.length), device)
      if (!match && phrase.startsWith(target)) match = matchFor(phrase.slice(target.length), device)
      // 「扫地机器人打扫卧室」：点了名再说房间，范围就是这间房，候选只有它自己。
      if (!match && !scoped && device.typeId === 'builtin.robot_vacuum' && phrase.startsWith(target)) {
        scoped = robotRoomIntent(phrase.slice(target.length), [device], floors)
      }
      if (match || scoped) break
    }
    if (scoped) { output.push(scoped); continue }
    if (!match) continue
    const [key, value] = match
    if (key === 'robot') {
      // 机器人不走能力表：开始清扫默认整层，房间范围由“打扫房间”说法单独给出。
      const action = value as RobotAction
      output.push(robotIntent(device, [floor?.name, rooms.map(room => room.name).join(' / ')].filter(Boolean).join(' · '),
        action, action === 'start' ? { roomIds: [] } : undefined))
      continue
    }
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
      sensitive: needsConfirmation(device.typeId, key, value),
    })
  }
  if (!output.length) {
    const fallback = robotPhraseIntent(phrase, devices, floors)
    if (fallback) output.push(fallback)
  }
  if (!output.length) throw new Error(issue || '未匹配到设备和动作。请核对房间、设备名称和参数，或使用设备面板。')
  return output
}
