import type { DeviceSnapshot } from '@/types/device'

/** 只给当前离家草稿里没出现过的设备提建议。门窗锁和其他设备不自动加入。 */
export function missingAwayDevices(devices: DeviceSnapshot[], actions: { deviceId: string }[]) {
  const included = new Set(actions.map(a => a.deviceId))
  const order = ['builtin.light', 'builtin.air_conditioner', 'builtin.curtain']
  return devices.filter(d => order.includes(d.typeId) && !included.has(d.deviceId))
    .sort((a, b) => order.indexOf(a.typeId) - order.indexOf(b.typeId))
}

export function awayTarget(device: DeviceSnapshot) {
  const deviceId = device.deviceId
  if (device.typeId === 'builtin.air_conditioner') {
    return { deviceId, actionType: 'stop_temperature' as const, capability: '', value: null, delayMs: 0 }
  }
  const curtain = device.typeId === 'builtin.curtain'
  return {
    deviceId, actionType: 'device_command' as const,
    capability: curtain ? 'opening' : 'power', value: curtain ? 0 : false, delayMs: 0,
  }
}
