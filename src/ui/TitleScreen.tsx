import { Binoculars, Fingerprint, Play, RotateCw, ScanEye } from 'lucide-react';

interface TitleScreenProps {
  onBegin: () => void;
}

function DecoCorner({ className }: { className: string }) {
  return (
    <svg className={`title-corner ${className}`} viewBox="0 0 46 46" fill="none" aria-hidden>
      <path d="M1 45V1h44" stroke="currentColor" strokeWidth="1.5" />
      <path d="M7 45V7h38" stroke="currentColor" strokeOpacity="0.5" />
      <path d="M1 14 14 1M1 24 24 1" stroke="currentColor" strokeOpacity="0.45" />
      <rect x="10" y="10" width="5" height="5" transform="rotate(45 12.5 12.5)" fill="currentColor" />
    </svg>
  );
}

function Sunburst() {
  const rays = Array.from({ length: 13 }, (_, i) => -90 + (i * 180) / 12);
  return (
    <svg className="title-sunburst" viewBox="0 0 120 60" fill="none" aria-hidden>
      {rays.map((deg, i) => {
        const a = (deg * Math.PI) / 180;
        const long = i % 2 === 0;
        const r1 = 16;
        const r2 = long ? 56 : 42;
        return (
          <line
            key={deg}
            x1={60 + Math.sin(a) * r1}
            y1={58 - Math.cos(a) * r1}
            x2={60 + Math.sin(a) * r2}
            y2={58 - Math.cos(a) * r2}
            stroke="currentColor"
            strokeWidth={long ? 1.4 : 0.8}
            strokeOpacity={long ? 0.9 : 0.55}
          />
        );
      })}
      <path d="M46 58a14 14 0 0 1 28 0" stroke="currentColor" strokeWidth="1.5" />
      <path d="M52 58a8 8 0 0 1 16 0Z" fill="currentColor" />
      <line x1="2" y1="58.5" x2="118" y2="58.5" stroke="currentColor" strokeOpacity="0.6" />
    </svg>
  );
}

export function TitleScreen({ onBegin }: TitleScreenProps) {
  return (
    <div className="title-screen" data-testid="title-screen">
      <div className="title-frame">
        <DecoCorner className="tl" />
        <DecoCorner className="tr" />
        <DecoCorner className="bl" />
        <DecoCorner className="br" />
      </div>

      <div className="title-content">
        <div className="title-scrim" aria-hidden="true" />
        <Sunburst />
        <div className="title-eyebrow">HARBOR DISTRICT · OCTOBER 1926</div>
        <h1 className="title-heading">
          <span className="t-small">NOCTURNE AT</span>
          <span className="t-big">MERIDIAN HOUSE</span>
        </h1>
        <p className="title-subtitle">A 1926 Vertical-Layer Stealth Mystery</p>

        <div className="telegram" aria-label="Torn telegram">
          <div className="telegram-head">
            <span>WESTERN AETHER TELEGRAPH</span>
            <span>11:42 PM</span>
          </div>
          <div className="telegram-body">
            THE MERIDIAN DOES NOT KEEP TIME<span className="stop">.</span> FIND WHAT VANCE HID BEFORE THE BELL STRIKES
            ONE<span className="stop">.</span>
          </div>
          <div className="telegram-sign">— A.</div>
          <div className="telegram-stamp">URGENT</div>
        </div>

        <div className="title-cta">
          <button className="btn-brass" onClick={onBegin} autoFocus data-testid="begin-btn">
            <Play size={16} fill="currentColor" />
            BEGIN INFILTRATION
          </button>
          <span className="title-cta-hint">PRESS ENTER · BEST WITH HEADPHONES</span>
        </div>

        <div className="feature-pills">
          <span className="feature-pill">
            <RotateCw size={12} /> 90° Orbit
          </span>
          <span className="feature-pill">
            <Binoculars size={12} /> Vertical Peek
          </span>
          <span className="feature-pill aether">
            <ScanEye size={12} /> Aether X-Ray
          </span>
          <span className="feature-pill">
            <Fingerprint size={12} /> Clue Deduction
          </span>
        </div>
      </div>

      <div className="title-footer">FIVE FLOORS · FOUR KINDS OF WATCHER · ONE LEDGER</div>
    </div>
  );
}
