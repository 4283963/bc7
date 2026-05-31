import { useRef, useEffect, useState, useCallback } from 'react'

export default function useWebSocket(url) {
  const wsRef = useRef(null)
  const [sensorData, setSensorData] = useState({})
  const [alerts, setAlerts] = useState([])
  const [extremeAlerts, setExtremeAlerts] = useState({})
  const [notifyLog, setNotifyLog] = useState([])
  const [connected, setConnected] = useState(false)
  const reconnectTimer = useRef(null)

  const connect = useCallback(() => {
    const ws = new WebSocket(url)
    wsRef.current = ws

    ws.onopen = () => setConnected(true)
    ws.onclose = () => {
      setConnected(false)
      reconnectTimer.current = setTimeout(connect, 3000)
    }
    ws.onerror = () => ws.close()

    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data)
      if (msg.type === 'sensor_data') {
        setSensorData((prev) => {
          const outletId = msg.payload.outlet_id
          const existing = prev[outletId] || { history: [] }
          const history = [...existing.history, { time: new Date(msg.payload.timestamp).toLocaleTimeString(), value: msg.payload.conductivity }].slice(-300)
          return {
            ...prev,
            [outletId]: {
              ...msg.payload,
              history,
            },
          }
        })
      }
      if (msg.type === 'urgent_alert') {
        setAlerts((prev) => [msg.payload, ...prev].slice(0, 50))
      }
      if (msg.type === 'extreme_alert') {
        setExtremeAlerts((prev) => ({
          ...prev,
          [msg.payload.outlet_id]: { ...msg.payload, receivedAt: Date.now() },
        }))
        setAlerts((prev) => [msg.payload, ...prev].slice(0, 50))
      }
      if (msg.type === 'notify_sent') {
        setNotifyLog((prev) => [msg.payload, ...prev].slice(0, 50))
      }
    }
  }, [url])

  useEffect(() => {
    connect()
    return () => {
      clearTimeout(reconnectTimer.current)
      wsRef.current?.close()
    }
  }, [connect])

  return { sensorData, alerts, extremeAlerts, notifyLog, connected }
}
