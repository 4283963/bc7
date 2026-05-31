import useWebSocket from './useWebSocket'
import OutletIcon from './OutletIcon'
import ConductivityChart from './ConductivityChart'
import AlertPanel from './AlertPanel'
import './App.css'

const WS_URL = import.meta.env.VITE_WS_URL || 'ws://localhost:4000'

function App() {
  const { sensorData, alerts, extremeAlerts, notifyLog, connected } = useWebSocket(WS_URL)
  const outletIds = Object.keys(sensorData)
  const latestAlertsMap = {}
  alerts.forEach((a) => {
    if (!latestAlertsMap[a.outlet_id]) latestAlertsMap[a.outlet_id] = a
  })

  const hasExtreme = Object.keys(extremeAlerts).length > 0

  return (
    <div className={`dashboard ${hasExtreme ? 'dashboard--extreme' : ''}`}>
      <header className="dashboard-header">
        <h1>化工园区排污口重金属离子电导率动态监控</h1>
        <div className="header-status">
          <span className={`status-dot ${connected ? 'status-dot--on' : 'status-dot--off'}`} />
          {connected ? '已连接' : '断开中...'}
          {hasExtreme && <span className="header-extreme-badge">🚨 极度危险警报激活</span>}
        </div>
      </header>

      <main className="dashboard-body">
        <section className="panel panel-outlets">
          <h2 className="panel-title">排污口状态</h2>
          <div className="outlet-grid">
            {outletIds.length === 0 && <div className="outlet-empty">等待传感器接入...</div>}
            {outletIds.map((id) => (
              <OutletIcon
                key={id}
                outletId={id}
                conductivity={sensorData[id]?.conductivity}
                hasAlert={!!latestAlertsMap[id]}
                isExtreme={!!extremeAlerts[id]}
              />
            ))}
          </div>
        </section>

        <section className="panel panel-charts">
          <h2 className="panel-title">实时电导率曲线</h2>
          <div className="chart-grid">
            {outletIds.map((id) => (
              <ConductivityChart key={id} outletId={id} data={sensorData[id]?.history || []} />
            ))}
            {outletIds.length === 0 && <div className="chart-empty">等待传感器数据...</div>}
          </div>
        </section>

        <section className="panel panel-alerts">
          <AlertPanel alerts={alerts} notifyLog={notifyLog} />
        </section>
      </main>

      <footer className="dashboard-footer">
        数据更新频率 1Hz · 超标阈值 800 μS/cm · 斜率警报阈值 5.0 μS/cm/s · 极度危险 15 min 连续超标飙升 · 自动通知已启用
      </footer>
    </div>
  )
}

export default App
