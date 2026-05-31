import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine } from 'recharts'

export default function ConductivityChart({ data, outletId }) {
  if (!data || data.length === 0) {
    return <div className="chart-empty">等待数据...</div>
  }

  return (
    <div className="chart-wrapper">
      <h3 className="chart-title">排污口 {outletId} — 电导率实时曲线 (μS/cm)</h3>
      <ResponsiveContainer width="100%" height={280}>
        <LineChart data={data} margin={{ top: 10, right: 30, left: 10, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1e3a5f" />
          <XAxis dataKey="time" tick={{ fill: '#8aa8c7', fontSize: 11 }} interval="preserveStartEnd" />
          <YAxis tick={{ fill: '#8aa8c7', fontSize: 11 }} domain={['auto', 'auto']} />
          <Tooltip
            contentStyle={{ backgroundColor: '#0d1f3c', border: '1px solid #1e3a5f', borderRadius: 6, color: '#e0e8f0' }}
            labelStyle={{ color: '#8aa8c7' }}
          />
          <ReferenceLine y={800} stroke="#ff5252" strokeDasharray="6 3" label={{ value: '超标线 800', fill: '#ff5252', fontSize: 12 }} />
          <Line type="monotone" dataKey="value" stroke="#00e5ff" strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
