const fetch = require('node-fetch')

const GATEWAY_URL = process.env.GATEWAY_URL || 'http://localhost:4000'
const OUTLETS = ['A1', 'A2', 'A3']
const INTERVAL_MS = 1000

const baseline = { A1: 500, A2: 450, A3: 520 }
const spikeConfig = { A1: 0.03, A2: 0.04, A3: 0.025 }
const state = {}

OUTLETS.forEach((id) => {
  state[id] = {
    value: baseline[id],
    spiking: false,
    spikeTarget: 0,
    spikeStep: 0,
    spikeCurrent: 0,
  }
})

function tick(outletId) {
  const s = state[outletId]
  if (s.spiking) {
    s.spikeCurrent += 1
    const progress = s.spikeCurrent / s.spikeStep
    s.value = baseline[outletId] + (s.spikeTarget - baseline[outletId]) * Math.min(progress, 1)
    s.value += (Math.random() - 0.5) * 10
    if (s.spikeCurrent >= s.spikeStep + 30) {
      s.spiking = false
      s.spikeCurrent = 0
    }
  } else {
    s.value += (Math.random() - 0.5) * 30
    s.value = Math.max(200, Math.min(baseline[outletId] + 150, s.value))
    s.value = s.value * 0.98 + baseline[outletId] * 0.02
    if (Math.random() < spikeConfig[outletId]) {
      s.spiking = true
      s.spikeTarget = baseline[outletId] + 600 + Math.random() * 400
      s.spikeStep = 15 + Math.floor(Math.random() * 15)
      s.spikeCurrent = 0
    }
  }
  return Math.round(s.value * 10) / 10
}

async function send(outletId, conductivity) {
  try {
    const res = await fetch(`${GATEWAY_URL}/api/sensor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ outlet_id: outletId, conductivity, timestamp: Date.now() }),
    })
    return res.ok
  } catch {
    return false
  }
}

async function main() {
  console.log(`传感器模拟器启动 → ${GATEWAY_URL}`)
  console.log(`排污口: ${OUTLETS.join(', ')}  频率: ${INTERVAL_MS}ms`)

  setInterval(async () => {
    for (const id of OUTLETS) {
      const val = tick(id)
      const ok = await send(id, val)
      const flag = state[id].spiking ? ' ⚡偷排中' : ''
      if (!ok) {
        console.log(`[${new Date().toLocaleTimeString()}] ${id}: ${val.toFixed(1)} μS/cm ✗ 发送失败`)
      } else if (state[id].spiking) {
        console.log(`[${new Date().toLocaleTimeString()}] ${id}: ${val.toFixed(1)} μS/cm ⚡偷排中`)
      }
    }
  }, INTERVAL_MS)
}

main()
