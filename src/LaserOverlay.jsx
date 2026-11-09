import React, { useEffect, useState } from 'react';

export default function LaserOverlay() {
  const [laserEvent, setLaserEvent] = useState(null);
  const [sphereOrigin, setSphereOrigin] = useState({ x: 0, y: 0 });
  const [isFading, setIsFading] = useState(false);

  useEffect(() => {
    if (!window.caelura?.onLaserPointerTriggered) return;

    window.caelura.onLaserPointerTriggered(async (data) => {
      // { x, y, label }
      
      // Fetch current sphere bounds
      const bounds = await window.caelura.getMainWindowBounds();
      if (bounds) {
        // Calculate the center of the sphere
        setSphereOrigin({
          x: bounds.x + Math.floor(bounds.width / 2),
          y: bounds.y + Math.floor(bounds.height / 2)
        });
      }

      setLaserEvent(data);
      setIsFading(false);

      // Auto-cleanup after 3 seconds (start fading at 2.5s)
      setTimeout(() => {
        setIsFading(true);
      }, 2500);

      setTimeout(() => {
        setLaserEvent(null);
        setIsFading(false);
      }, 3000);
    });
  }, []);

  if (!laserEvent) return null;

  return (
    <div 
      className={`laser-overlay-container ${isFading ? 'fade-out' : 'fade-in'}`}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100vw',
        height: '100vh',
        pointerEvents: 'none',
        overflow: 'hidden'
      }}
    >
      {/* SVG Canvas for Laser Beam */}
      <svg style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' }}>
        <defs>
          <linearGradient id="laserGradient" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#00FFFF" stopOpacity="0.8" />
            <stop offset="50%" stopColor="#8A2BE2" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#FF00FF" stopOpacity="1" />
          </linearGradient>
          <filter id="glow">
            <feGaussianBlur stdDeviation="3.5" result="coloredBlur"/>
            <feMerge>
              <feMergeNode in="coloredBlur"/>
              <feMergeNode in="SourceGraphic"/>
            </feMerge>
          </filter>
        </defs>

        {/* Outer Glow Beam */}
        <line
          x1={sphereOrigin.x}
          y1={sphereOrigin.y}
          x2={laserEvent.x}
          y2={laserEvent.y}
          stroke="url(#laserGradient)"
          strokeWidth="6"
          filter="url(#glow)"
          opacity="0.6"
          className="laser-beam-pulse"
        />

        {/* Inner Core Beam */}
        <line
          x1={sphereOrigin.x}
          y1={sphereOrigin.y}
          x2={laserEvent.x}
          y2={laserEvent.y}
          stroke="#FFFFFF"
          strokeWidth="2"
          filter="url(#glow)"
          className="laser-beam-pulse"
        />
      </svg>

      {/* Target Cursor Ring */}
      <div 
        className="laser-target-ring"
        style={{
          position: 'absolute',
          left: laserEvent.x - 20,
          top: laserEvent.y - 20,
          width: '40px',
          height: '40px',
          borderRadius: '50%',
          border: '2px solid #00FFFF',
          boxShadow: '0 0 15px #00FFFF, inset 0 0 10px #00FFFF',
        }}
      />

      {/* Target Crosshair Dot */}
      <div 
        style={{
          position: 'absolute',
          left: laserEvent.x - 3,
          top: laserEvent.y - 3,
          width: '6px',
          height: '6px',
          borderRadius: '50%',
          backgroundColor: '#FFFFFF',
          boxShadow: '0 0 8px #FF00FF',
        }}
      />

      {/* Label Pill */}
      {laserEvent.label && (
        <div 
          className="laser-pill-fade-in"
          style={{
            position: 'absolute',
            left: laserEvent.x + 30,
            top: laserEvent.y - 15,
            background: 'rgba(10, 10, 20, 0.85)',
            border: '1px solid rgba(0, 255, 255, 0.4)',
            boxShadow: '0 4px 15px rgba(0, 255, 255, 0.2)',
            backdropFilter: 'blur(8px)',
            color: '#FFFFFF',
            padding: '6px 14px',
            borderRadius: '20px',
            fontSize: '13px',
            fontWeight: '600',
            fontFamily: '"Inter", sans-serif',
            letterSpacing: '0.5px',
            whiteSpace: 'nowrap',
            textTransform: 'uppercase',
            display: 'flex',
            alignItems: 'center',
            gap: '6px'
          }}
        >
          <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#00FFFF', boxShadow: '0 0 5px #00FFFF' }} />
          {laserEvent.label}
        </div>
      )}
    </div>
  );
}
