const express = require('express')
const http = require('http')
const fs = require('fs')
const path = require('path')
const { WebSocketServer } = require('ws')
const cors = require('cors')
const fetch = require('node-fetch')

const app = express()
app.use(cors())
app.use(express.json({ limit: '1mb' }))

const server = http.createServer(app)
const wss = new WebSocketServer({ server })

const PYTHON_SERVICE_URL = process.env.PYTHON_URL || 'http://localhost:5001'
const REQUEST_TIMEOUT_MS = 3000
const CIRCUIT_BREAKER_THRESHOLD = 10
const CIRCUIT_BREAKER_RESET_MS = 10000
const NOTIFY_INTERVAL_MS = 500
const MAX_QUEUE_SIZE = 200

let contacts = {}
try {
  const raw = fs.readFileSync(path.join(__dirname, 'contacts.json'), 'utf-8')
  contacts = JSON.parse(raw)
} catch (e) {
  console.error('读取通讯录失败:', e.message)
}

const clients = new Set()
let circuitBreaker = {
  failures: 0,
  openedAt: 0,
  totalRequests: 0,
  totalFailures: 0,
}

const notifyQueue = []
let notifyIdCounter = 0
const notifyLog = []
const MAX_LOG_SIZE = 100

wss.on('connection', (ws) => {
  clients.add(ws)
  ws.on('close', () => clients.delete(ws))
  ws.on('error', () => {
    try {
      clients.delete(ws)
      ws.close()
    } catch {
    }
  })
})

function broadcast(type, payload) {
  let msg
  try {
    msg = JSON.stringify({ type, payload, timestamp: Date.now() })
  } catch (e) {
    console.error('广播消息序列化失败:', e.message)
    return
  }
  clients.forEach((ws) => {
    try {
      if (ws.readyState === ws.OPEN) {
        ws.send(msg)
      }
    } catch (e) {
      console.warn('WebSocket 发送失败:', e.message)
      try {
        clients.delete(ws)
      } catch {
      }
    }
  })
}

function isCircuitBreakerOpen() {
  const now = Date.now()
  if (circuitBreaker.openedAt > 0) {
    if (now - circuitBreaker.openedAt > CIRCUIT_BREAKER_RESET_MS) {
      circuitBreaker.openedAt = 0
      circuitBreaker.failures = 0
      console.log('[熔断] 已关闭，恢复转发至 Python')
      return false
    }
    return true
  }
  return false
}

function recordFailure() {
  circuitBreaker.failures++
  circuitBreaker.totalFailures++
  if (circuitBreaker.failures >= CIRCUIT_BREAKER_THRESHOLD && circuitBreaker.openedAt === 0) {
    circuitBreaker.openedAt = Date.now()
    console.warn(`[熔断] 连续 ${CIRCUIT_BREAKER_THRESHOLD} 次失败，熔断 ${CIRCUIT_BREAKER_RESET_MS / 1000}s`)
  }
}

function recordSuccess() {
  circuitBreaker.failures = Math.max(0, circuitBreaker.failures - 1)
}

function lookupContact(outletId) {
  return contacts[outletId] || null
}

function enqueueNotification(extremeAlert) {
  const outletId = extremeAlert.outlet_id
  const contact = lookupContact(outletId)
  if (!contact) {
    console.warn(`[发信] 未找到排污口 ${outletId} 的通讯录信息，跳过通知`)
    return
  }

  const recipients = [contact.manager]
  if (contact.deputy) {
    recipients.push(contact.deputy)
  }

  for (const person of recipients) {
    const item = {
      id: ++notifyIdCounter,
      outlet_id: outletId,
      outlet_name: contact.name || outletId,
      recipient: person,
      department: contact.department || '',
      location: contact.location || '',
      emergency_plan: contact.emergency_plan || '',
      alert: extremeAlert,
      status: 'pending',
      enqueued_at: Date.now(),
      sent_at: null,
    }
    notifyQueue.push(item)
    if (notifyQueue.length > MAX_QUEUE_SIZE) {
      notifyQueue.shift()
    }
    console.log(
      `[发信] 入队 #${item.id} → ${person.name} (${person.phone}) | 排污口 ${outletId}`
    )
  }
}

function processNotifyQueue() {
  while (notifyQueue.length > 0) {
    const item = notifyQueue.shift()
    if (!item) break

    try {
      item.status = 'sent'
      item.sent_at = Date.now()

      console.log(
        `[发信] ✅ 已发送 #${item.id} → ${item.recipient.name} (${item.recipient.phone}) | ` +
        `排污口 ${item.outlet_name} | 应急方案: ${item.emergency_plan.substring(0, 40)}...`
      )

      broadcast('notify_sent', {
        id: item.id,
        outlet_id: item.outlet_id,
        outlet_name: item.outlet_name,
        recipient_name: item.recipient.name,
        recipient_title: item.recipient.title,
        recipient_phone: item.recipient.phone,
        emergency_plan: item.emergency_plan,
        alert_message: item.alert.message,
        sent_at: item.sent_at,
      })

      notifyLog.push(item)
      if (notifyLog.length > MAX_LOG_SIZE) {
        notifyLog.shift()
      }
    } catch (e) {
      item.status = 'failed'
      console.error(`[发信] ❌ 发送失败 #${item.id}:`, e.message)
    }
  }
}

setInterval(processNotifyQueue, NOTIFY_INTERVAL_MS)

async function forwardToAnalysis(enriched) {
  circuitBreaker.totalRequests++

  if (isCircuitBreakerOpen()) {
    return null
  }

  let timeoutId
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(`请求超时 ${REQUEST_TIMEOUT_MS}ms`))
    }, REQUEST_TIMEOUT_MS)
  })

  try {
    const resp = await Promise.race([
      fetch(`${PYTHON_SERVICE_URL}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(enriched),
      }),
      timeoutPromise,
    ])
    clearTimeout(timeoutId)

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`)
    }

    const result = await resp.json()
    recordSuccess()

    if (result && result.alert && result.alert.level === 'urgent') {
      broadcast('urgent_alert', result.alert)
    }

    if (result && result.extreme_alert && result.extreme_alert.level === 'extreme') {
      broadcast('extreme_alert', result.extreme_alert)
      if (result.extreme_alert.notify) {
        enqueueNotification(result.extreme_alert)
      }
    }

    return result
  } catch (err) {
    clearTimeout(timeoutId)
    recordFailure()
    if (circuitBreaker.failures === 1 || circuitBreaker.failures === CIRCUIT_BREAKER_THRESHOLD) {
      console.warn(`转发至 Python 失败: ${err.message} (累计失败 ${circuitBreaker.failures})`)
    }
    return null
  }
}

app.post('/api/sensor', (req, res) => {
  const data = req.body

  if (!data || typeof data !== 'object') {
    return res.status(200).json({ ok: true, error: '无效请求体' })
  }

  const outletId = data.outlet_id
  const conductivityRaw = data.conductivity

  if (!outletId || typeof outletId !== 'string' || outletId.trim().length === 0) {
    return res.status(200).json({ ok: true, error: '无效 outlet_id' })
  }

  if (conductivityRaw === undefined || conductivityRaw === null || Number.isNaN(Number(conductivityRaw))) {
    return res.status(200).json({ ok: true, error: '无效 conductivity' })
  }

  const conductivity = Number(conductivityRaw)

  const enriched = {
    outlet_id: outletId,
    conductivity: conductivity,
    timestamp: Number(data.timestamp) || Date.now(),
  }

  broadcast('sensor_data', enriched)
  setImmediate(() => forwardToAnalysis(enriched))

  res.json({ ok: true })
})

app.post('/api/alert', (req, res) => {
  const alert = req.body
  if (alert && alert.level && alert.outlet_id) {
    broadcast('urgent_alert', alert)
  }
  res.json({ ok: true })
})

app.get('/api/contacts', (_req, res) => {
  res.json(contacts)
})

app.get('/api/notify/queue', (_req, res) => {
  res.json({ pending: notifyQueue.length, items: notifyQueue })
})

app.get('/api/notify/log', (_req, res) => {
  res.json({ total: notifyLog.length, items: notifyLog })
})

app.get('/api/status', (_req, res) => {
  res.json({
    service: 'gateway',
    connected_clients: clients.size,
    uptime: process.uptime(),
    python_service: PYTHON_SERVICE_URL,
    circuit_breaker: {
      open: isCircuitBreakerOpen(),
      consecutive_failures: circuitBreaker.failures,
      total_requests: circuitBreaker.totalRequests,
      total_failures: circuitBreaker.totalFailures,
    },
    notify_queue: notifyQueue.length,
    notify_sent: notifyLog.length,
  })
})

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: Date.now() })
})

const PORT = process.env.PORT || 4000
server.listen(PORT, () => {
  console.log(`网关服务启动于 http://localhost:${PORT}`)
  console.log(`WebSocket 端点 ws://localhost:${PORT}`)
  console.log(`Python 分析服务地址 ${PYTHON_SERVICE_URL}`)
  console.log(`熔断阈值: ${CIRCUIT_BREAKER_THRESHOLD} 次失败后熔断 ${CIRCUIT_BREAKER_RESET_MS / 1000}s`)
  console.log(`通讯录已加载: ${Object.keys(contacts).join(', ') || '(空)'}`)
})

server.on('error', (err) => {
  console.error('Server error:', err)
})

process.on('uncaughtException', (err) => {
  console.error('未捕获异常:', err)
})

process.on('unhandledRejection', (reason) => {
  console.warn('未处理的 Promise 拒绝:', reason)
})
