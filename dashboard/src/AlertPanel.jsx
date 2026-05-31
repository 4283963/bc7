export default function AlertPanel({ alerts, notifyLog }) {
  return (
    <div className="alert-panel">
      <h3 className="alert-title">警报与通知</h3>

      {alerts.length === 0 && notifyLog.length === 0 && (
        <div className="alert-empty">暂无警报</div>
      )}

      {notifyLog.length > 0 && (
        <>
          <h4 className="alert-section-title">📬 已发送通知</h4>
          <div className="alert-list">
            {notifyLog.map((n, i) => (
              <div key={`n-${i}`} className="alert-item alert-item--notify">
                <div className="alert-item__header">
                  <span className="alert-item__outlet alert-item__outlet--extreme">{n.outlet_name}</span>
                  <span className="alert-item__time">{new Date(n.sent_at).toLocaleTimeString()}</span>
                </div>
                <div className="alert-item__msg">
                  → {n.recipient_name}（{n.recipient_title}）{n.recipient_phone}
                </div>
                <div className="alert-item__plan">
                  📋 应急方案：{n.emergency_plan}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {alerts.length > 0 && (
        <>
          <h4 className="alert-section-title">⚠ 警报记录</h4>
          <div className="alert-list">
            {alerts.map((a, i) => (
              <div key={`a-${i}`} className={`alert-item ${a.level === 'extreme' ? 'alert-item--extreme' : 'alert-item--urgent'}`}>
                <div className="alert-item__header">
                  <span className={`alert-item__outlet ${a.level === 'extreme' ? 'alert-item__outlet--extreme' : ''}`}>
                    {a.level === 'extreme' && '🚨 '}{a.outlet_id}
                  </span>
                  <span className="alert-item__time">{new Date(a.timestamp).toLocaleTimeString()}</span>
                </div>
                <div className="alert-item__msg">{a.message}</div>
                {a.level !== 'extreme' && (
                  <div className="alert-item__meta">
                    电导率 {a.conductivity?.toFixed(1)} μS/cm · 爬升速率 {a.slope?.toFixed(2)} μS/cm/s
                  </div>
                )}
                {a.level === 'extreme' && a.sustained_seconds && (
                  <div className="alert-item__meta">
                    峰值 {a.peak_conductivity?.toFixed(1)} μS/cm · 持续超标 {Math.round(a.sustained_seconds / 60)} 分钟
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
