import { useState, useEffect } from 'react'

export default function OutletIcon({ outletId, conductivity, hasAlert, isExtreme }) {
  const [flashing, setFlashing] = useState(false)

  useEffect(() => {
    if (!hasAlert && !isExtreme) {
      setFlashing(false)
      return
    }
    setFlashing(true)
    const timer = setTimeout(() => setFlashing(false), isExtreme ? 60000 : 15000)
    return () => clearTimeout(timer)
  }, [hasAlert, isExtreme])

  const isOver = conductivity !== undefined && conductivity > 800
  const levelClass = isExtreme ? 'outlet-icon--extreme' : flashing ? 'outlet-icon--urgent' : ''
  const strokeColor = isExtreme ? '#ff1744' : flashing ? '#ff1744' : isOver ? '#ff9800' : '#4caf50'
  const valueColor = isExtreme ? '#ff1744' : flashing ? '#ff1744' : '#aaa'

  return (
    <div className={`outlet-icon ${levelClass} ${isOver && !flashing ? 'outlet-icon--over' : ''}`}>
      <div className="outlet-icon__ring">
        <svg viewBox="0 0 64 64" width="64" height="64">
          <circle cx="32" cy="32" r="28" fill="none" strokeWidth="3" stroke={strokeColor} />
          {isExtreme && <circle cx="32" cy="32" r="28" fill="none" strokeWidth="1.5" stroke="#ff1744" opacity="0.4">
            <animate attributeName="r" values="28;32;28" dur="0.6s" repeatCount="indefinite" />
            <animate attributeName="opacity" values="0.4;0;0.4" dur="0.6s" repeatCount="indefinite" />
          </circle>}
          <text x="32" y="28" textAnchor="middle" fontSize="11" fill="#fff" fontWeight="bold">
            {outletId}
          </text>
          <text x="32" y="44" textAnchor="middle" fontSize="10" fill={valueColor}>
            {conductivity !== undefined ? `${conductivity.toFixed(0)}` : '--'}
          </text>
        </svg>
      </div>
      <div className="outlet-icon__label">
        排污口 {outletId}
      </div>
      {isExtreme && <div className="outlet-icon__badge outlet-icon__badge--extreme">🚨 极度危险</div>}
      {!isExtreme && flashing && <div className="outlet-icon__badge">⚠ 加急</div>}
    </div>
  )
}
