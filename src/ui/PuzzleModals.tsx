import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { ChevronDown, ChevronUp, Compass, KeyRound, Lock, LockOpen, ScrollText, Telescope, TriangleAlert, X } from 'lucide-react';
import type { ClueDef, GameState } from '../types/game';
import { allClues, getClue } from './HUD';

type SubmitFn = (type: 'cryptex' | 'telescope', value: string | number) => { solved: boolean; feedback: string } | void;

interface PuzzleProps {
  state: GameState;
  onSubmit: SubmitFn;
  onClose: () => void;
}

const CRYPTEX_CLUES = ['foyer_ledger', 'portrait_trio'];
const TELESCOPE_CLUES = ['sluice_plate', 'cartographer_globe'];
const ROMAN = ['N', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];

function useReferenceClues(state: GameState, ids: string[]) {
  return useMemo(() => {
    const known = new Set(allClues().map((c) => c.id));
    const expected = ids.filter((id) => known.has(id));
    const discovered = new Set(state.player.discoveredClues);
    if (expected.length === 0) {
      // Data uses different ids — fall back to every discovered clue except the opening telegram.
      const found = state.player.discoveredClues
        .map((id) => getClue(id))
        .filter((c): c is ClueDef => !!c && c.category !== 'telegram');
      return { found, missing: 0 };
    }
    const found = expected.filter((id) => discovered.has(id)).map((id) => getClue(id)!) as ClueDef[];
    return { found, missing: expected.length - found.length };
  }, [state.player.discoveredClues, ids]);
}

function ReferenceDrawer({ state, ids, title }: { state: GameState; ids: string[]; title: string }) {
  const { found, missing } = useReferenceClues(state, ids);
  const [collapsed, setCollapsed] = useState(true);
  return (
    <aside className={`ref-drawer${collapsed ? ' collapsed' : ''}`} data-testid="ref-drawer">
      <button className="ref-drawer-toggle btn-ghost" onClick={() => setCollapsed((c) => !c)}>
        <ScrollText size={13} /> {collapsed ? 'Show' : 'Hide'} notebook references ({found.length})
      </button>
      <div className="ref-drawer-content">
        <div className="eyebrow">
          <ScrollText size={11} style={{ verticalAlign: '-1px', marginRight: 6 }} />
          {title}
        </div>
        {found.map((c) => (
          <div className="ref-clue" key={c.id}>
            <div className="ref-clue-title">{c.title}</div>
            <div className="ref-clue-text">“{c.excerpt}”</div>
          </div>
        ))}
        {missing > 0 && (
          <div className="ref-missing">
            {missing === 1 ? 'One relevant record is' : `${missing} relevant records are`} not yet in your notebook. Somewhere in
            the house, someone wrote this down.
          </div>
        )}
        {found.length === 0 && missing === 0 && <div className="ref-missing">No notes yet.</div>}
      </div>
    </aside>
  );
}

function useSubmitFlow(onSubmit: SubmitFn, onClose: () => void, state: GameState) {
  const [feedback, setFeedback] = useState<{ tone: 'error' | 'success' | 'idle'; text: string }>({ tone: 'idle', text: '' });
  const [shakeKey, setShakeKey] = useState(0);
  const [solved, setSolved] = useState(false);
  const phaseRef = useRef(state.phase);
  phaseRef.current = state.phase;

  const submit = useCallback(
    (type: 'cryptex' | 'telescope', value: string | number) => {
      if (solved) return;
      const res = onSubmit(type, value) ?? { solved: false, feedback: 'The mechanism does not respond.' };
      if (res.solved) {
        setSolved(true);
        setFeedback({ tone: 'success', text: res.feedback || 'The mechanism yields.' });
        window.setTimeout(() => {
          if (phaseRef.current === 'puzzle') onClose();
        }, 1300);
      } else {
        setFeedback({ tone: 'error', text: res.feedback || 'Wrong. The tumblers grind back into place.' });
        setShakeKey((k) => k + 1);
      }
    },
    [onSubmit, onClose, solved],
  );
  return { feedback, setFeedback, shakeKey, solved, submit };
}

/* ================================================================== */
/* Cryptex                                                             */
/* ================================================================== */

export function CryptexModal({ state, onSubmit, onClose }: PuzzleProps) {
  const [digits, setDigits] = useState([0, 0, 0]);
  const [dirs, setDirs] = useState<[number, number, number]>([0, 0, 0]);
  const [rollKeys, setRollKeys] = useState([0, 0, 0]);
  const [sel, setSel] = useState(0);
  const { feedback, setFeedback, shakeKey, solved, submit } = useSubmitFlow(onSubmit, onClose, state);

  const spin = useCallback(
    (i: number, delta: number) => {
      setDigits((d) => d.map((v, j) => (j === i ? (v + delta + 10) % 10 : v)));
      setDirs((d) => d.map((v, j) => (j === i ? (delta > 0 ? 1 : -1) : v)) as [number, number, number]);
      setRollKeys((k) => k.map((v, j) => (j === i ? v + 1 : v)));
      setSel(i);
      setFeedback((f) => (f.tone === 'error' ? { tone: 'idle', text: '' } : f));
    },
    [setFeedback],
  );

  const setDigit = useCallback(
    (i: number, value: number) => {
      setDigits((d) => {
        const dir = value === d[i] ? 0 : (value - d[i] + 10) % 10 <= 5 ? 1 : -1;
        setDirs((ds) => ds.map((v, j) => (j === i ? dir : v)) as [number, number, number]);
        return d.map((v, j) => (j === i ? value : v));
      });
      setRollKeys((k) => k.map((v, j) => (j === i ? v + 1 : v)));
    },
    [],
  );

  const code = digits.join('');
  const doSubmit = useCallback(() => submit('cryptex', code), [submit, code]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        setDigit(sel, Number(e.key));
        setSel((s) => Math.min(2, s + 1));
        setFeedback((f) => (f.tone === 'error' ? { tone: 'idle', text: '' } : f));
      } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        spin(sel, 1);
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        spin(sel, -1);
      } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        setSel((s) => (s + 2) % 3);
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D' || e.key === 'Tab') {
        e.preventDefault();
        setSel((s) => (s + 1) % 3);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setSel((s) => Math.max(0, s - 1));
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        doSubmit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sel, spin, setDigit, doSubmit, onClose, setFeedback]);

  // Vertical drag on a drum spins it.
  const drag = useRef<{ i: number; y: number; id: number } | null>(null);
  const onDrumDown = (i: number) => (e: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = { i, y: e.clientY, id: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
    setSel(i);
  };
  const onDrumMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dy = e.clientY - d.y;
    if (Math.abs(dy) >= 22) {
      spin(d.i, dy < 0 ? 1 : -1);
      d.y = e.clientY;
    }
  };
  const onDrumUp = () => {
    drag.current = null;
  };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()} data-testid="cryptex-modal">
      <div className="modal puzzle-modal" role="dialog" aria-label="Curator's Cryptex Safe">
        <div className="modal-header">
          <div>
            <div className="eyebrow">Curator’s Brass Safe · Vance &amp; Sons, 1919</div>
            <h2 className="modal-title">The Three-Drum Cryptex</h2>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Close (Esc)">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div className="puzzle-layout">
            <div className="puzzle-stage">
              <div key={shakeKey} className={`safe-face${shakeKey > 0 && !solved ? ' shake' : ''}${solved ? ' solved' : ''}`}>
                <span className="safe-rivet" style={{ top: 8, left: 8 }} />
                <span className="safe-rivet" style={{ top: 8, right: 8 }} />
                <span className="safe-rivet" style={{ bottom: 8, left: 8 }} />
                <span className="safe-rivet" style={{ bottom: 8, right: 8 }} />
                <div className="safe-plate">{solved ? 'VAULT OPEN' : 'MERIDIAN · VAULT'}</div>
                <div className="drums">
                  {digits.map((v, i) => (
                    <div className={`drum${sel === i ? ' selected' : ''}`} key={i} data-drum={i}>
                      <span className="drum-glyph">DRUM {['I', 'II', 'III'][i]}</span>
                      <button className="drum-arrow" onClick={() => spin(i, 1)} aria-label={`Drum ${i + 1} up`}>
                        <ChevronUp size={16} />
                      </button>
                      <div
                        className="drum-window"
                        onPointerDown={onDrumDown(i)}
                        onPointerMove={onDrumMove}
                        onPointerUp={onDrumUp}
                        onPointerCancel={onDrumUp}
                        onWheel={(e) => spin(i, e.deltaY < 0 ? 1 : -1)}
                      >
                        <div
                          key={rollKeys[i]}
                          className={`drum-strip${dirs[i] > 0 ? ' roll-down' : dirs[i] < 0 ? ' roll-up' : ''}`}
                        >
                          <div className="drum-num">{(v + 1) % 10}</div>
                          <div className="drum-num current">{v}</div>
                          <div className="drum-num">{(v + 9) % 10}</div>
                        </div>
                      </div>
                      <button className="drum-arrow" onClick={() => spin(i, -1)} aria-label={`Drum ${i + 1} down`}>
                        <ChevronDown size={16} />
                      </button>
                      <span className="drum-roman">{ROMAN[v]}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className={`puzzle-feedback ${feedback.tone}`} data-testid="puzzle-feedback" role="status">
                {feedback.tone === 'error' && <TriangleAlert size={14} />}
                {feedback.tone === 'success' && <LockOpen size={14} />}
                {feedback.text || 'Align the three drums, then try the handle.'}
              </div>

              <button className="btn-brass" onClick={doSubmit} disabled={solved} data-testid="cryptex-submit">
                {solved ? <LockOpen size={16} /> : <KeyRound size={16} />}
                UNLOCK VAULT <kbd>Enter</kbd>
              </button>

              <div className="puzzle-hint-keys">
                <span>
                  <kbd>0–9</kbd> type
                </span>
                <span>
                  <kbd>↑</kbd>
                  <kbd>↓</kbd> spin
                </span>
                <span>
                  <kbd>←</kbd>
                  <kbd>→</kbd> select drum
                </span>
                <span>
                  <kbd>Esc</kbd> step away
                </span>
              </div>
            </div>
            <ReferenceDrawer state={state} ids={CRYPTEX_CLUES} title="Notebook references" />
          </div>
        </div>
      </div>
    </div>
  );
}

/* ================================================================== */
/* Telescope azimuth                                                   */
/* ================================================================== */

const POINTS_16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const SECTORS = [
  { deg: 60, label: 'I' },
  { deg: 120, label: 'II' },
  { deg: 180, label: 'III' },
  { deg: 240, label: 'IV' },
  { deg: 300, label: 'V' },
];

function polar(cx: number, cy: number, r: number, deg: number) {
  const a = (deg * Math.PI) / 180;
  return { x: cx + Math.sin(a) * r, y: cy - Math.cos(a) * r };
}

const norm = (d: number) => ((Math.round(d / 5) * 5) % 360 + 360) % 360;

export function TelescopeModal({ state, onSubmit, onClose }: PuzzleProps) {
  const [deg, setDeg] = useState(0);
  // Unwrapped angle so the needle animates the short way around.
  const [visualDeg, setVisualDeg] = useState(0);
  const { feedback, setFeedback, shakeKey, solved, submit } = useSubmitFlow(onSubmit, onClose, state);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragging = useRef<number | null>(null);

  const sectorsKnown = state.player.discoveredClues.includes('cartographer_globe') || !allClues().some((c) => c.id === 'cartographer_globe');

  const degRef = useRef(0);
  const setAngle = useCallback(
    (next: number) => {
      const n = norm(next);
      let diff = n - degRef.current;
      if (diff > 180) diff -= 360;
      if (diff < -180) diff += 360;
      degRef.current = n;
      setDeg(n);
      setVisualDeg((v) => v + diff);
      setFeedback((f) => (f.tone === 'error' ? { tone: 'idle', text: '' } : f));
    },
    [setFeedback],
  );

  const doSubmit = useCallback(() => submit('telescope', deg), [submit, deg]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const step = e.shiftKey ? 15 : 5;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'd' || e.key === 'D' || e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        setAngle(deg + step);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'a' || e.key === 'A' || e.key === 'q' || e.key === 'Q') {
        e.preventDefault();
        setAngle(deg - step);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        doSubmit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deg, setAngle, doSubmit, onClose]);

  const angleFromEvent = (e: ReactPointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const r = svg.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    if (Math.hypot(dx, dy) < r.width * 0.06) return null;
    return (Math.atan2(dx, -dy) * 180) / Math.PI;
  };

  const C = 200;
  const ticks = useMemo(() => {
    const out: { x1: number; y1: number; x2: number; y2: number; major: boolean; mid: boolean }[] = [];
    for (let d = 0; d < 360; d += 5) {
      const major = d % 30 === 0;
      const mid = !major && d % 15 === 0;
      const p1 = polar(C, C, 186, d);
      const p2 = polar(C, C, major ? 168 : mid ? 174 : 179, d);
      out.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, major, mid });
    }
    return out;
  }, []);

  const dirName = POINTS_16[Math.round(deg / 22.5) % 16];

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()} data-testid="telescope-modal">
      <div className="modal puzzle-modal" role="dialog" aria-label="Great Meridian Telescope">
        <div className="modal-header">
          <div>
            <div className="eyebrow">Observatory Dome · Great Meridian Telescope</div>
            <h2 className="modal-title">Set the Azimuth</h2>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Close (Esc)">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div className="puzzle-layout">
            <div className="puzzle-stage">
              <div key={shakeKey} className={`rose-wrap${shakeKey > 0 && !solved ? ' shake' : ''}`}>
                <svg
                  ref={svgRef}
                  className="rose-svg"
                  viewBox="0 0 400 400"
                  data-testid="compass-rose"
                  onPointerDown={(e) => {
                    dragging.current = e.pointerId;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    const a = angleFromEvent(e);
                    if (a !== null) setAngle(a);
                  }}
                  onPointerMove={(e) => {
                    if (dragging.current !== e.pointerId) return;
                    const a = angleFromEvent(e);
                    if (a !== null) setAngle(a);
                  }}
                  onPointerUp={() => (dragging.current = null)}
                  onPointerCancel={() => (dragging.current = null)}
                >
                  <defs>
                    <radialGradient id="rose-bg" cx="50%" cy="45%" r="60%">
                      <stop offset="0%" stopColor="#1c2236" />
                      <stop offset="100%" stopColor="#080b14" />
                    </radialGradient>
                    <linearGradient id="brass-g" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#f6dc9c" />
                      <stop offset="55%" stopColor="#d4a853" />
                      <stop offset="100%" stopColor="#7a5a22" />
                    </linearGradient>
                  </defs>
                  <circle cx={C} cy={C} r={196} fill="url(#brass-g)" />
                  <circle cx={C} cy={C} r={190} fill="url(#rose-bg)" stroke="#2a2214" strokeWidth={2} />
                  <circle cx={C} cy={C} r={160} fill="none" stroke="rgba(212,168,83,0.25)" />
                  <circle cx={C} cy={C} r={110} fill="none" stroke="rgba(212,168,83,0.18)" strokeDasharray="2 5" />
                  {ticks.map((t, i) => (
                    <line
                      key={i}
                      x1={t.x1}
                      y1={t.y1}
                      x2={t.x2}
                      y2={t.y2}
                      stroke={t.major ? '#f0cf86' : t.mid ? 'rgba(240,207,134,0.7)' : 'rgba(240,207,134,0.38)'}
                      strokeWidth={t.major ? 2 : 1}
                    />
                  ))}
                  {Array.from({ length: 12 }, (_, i) => i * 30).map((d) => {
                    const p = polar(C, C, 150, d);
                    return (
                      <text
                        key={d}
                        x={p.x}
                        y={p.y}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontFamily="JetBrains Mono, monospace"
                        fontSize={10}
                        fill="rgba(242,234,216,0.55)"
                      >
                        {String(d).padStart(3, '0')}
                      </text>
                    );
                  })}
                  {/* Eight-point Art Deco star, kept dim so the needle reads first */}
                  <g opacity={0.42}>
                  {[0, 45, 90, 135, 180, 225, 270, 315].map((d) => {
                    const long = d % 90 === 0;
                    const tip = polar(C, C, long ? 100 : 66, d);
                    const l = polar(C, C, 18, d - 45);
                    const r = polar(C, C, 18, d + 45);
                    return (
                      <g key={d}>
                        <polygon points={`${C},${C} ${l.x},${l.y} ${tip.x},${tip.y}`} fill={long ? '#d4a853' : 'rgba(212,168,83,0.55)'} />
                        <polygon points={`${C},${C} ${r.x},${r.y} ${tip.x},${tip.y}`} fill={long ? '#8a6a2c' : 'rgba(138,106,44,0.55)'} />
                      </g>
                    );
                  })}
                  </g>
                  {(['N', 'E', 'S', 'W'] as const).map((c, i) => {
                    const p = polar(C, C, 124, i * 90);
                    return (
                      <text
                        key={c}
                        x={p.x}
                        y={p.y}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fontFamily="Cinzel, serif"
                        fontWeight={700}
                        fontSize={20}
                        fill={c === 'N' ? '#e5484d' : '#f2ead8'}
                      >
                        {c}
                      </text>
                    );
                  })}
                  {sectorsKnown &&
                    SECTORS.map((s) => {
                      const p = polar(C, C, 204, s.deg);
                      const inner = polar(C, C, 160, s.deg);
                      const outer = polar(C, C, 190, s.deg);
                      return (
                        <g key={s.label}>
                          <line x1={inner.x} y1={inner.y} x2={outer.x} y2={outer.y} stroke="#48d6e8" strokeWidth={1.5} strokeDasharray="3 3" />
                          <circle cx={p.x} cy={p.y} r={11} fill="#0b1220" stroke="#48d6e8" strokeWidth={1.2} />
                          <text
                            x={p.x}
                            y={p.y}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontFamily="Cinzel, serif"
                            fontWeight={700}
                            fontSize={9}
                            fill="#48d6e8"
                          >
                            {s.label}
                          </text>
                        </g>
                      );
                    })}
                  {/* Telescope needle */}
                  <g style={{ transform: `rotate(${visualDeg}deg)`, transformOrigin: '200px 200px', transition: 'transform 180ms cubic-bezier(0.22,1,0.36,1)' }}>
                    <polygon points={`${C - 7},${C} ${C},${C - 176} ${C + 7},${C}`} fill={solved ? '#5fd39a' : '#f0cf86'} stroke="#2a1d08" strokeWidth={1} />
                    <polygon points={`${C - 5},${C} ${C},${C + 40} ${C + 5},${C}`} fill="#8a6a2c" />
                    <circle cx={C} cy={C - 176} r={4} fill={solved ? '#5fd39a' : '#48d6e8'} />
                  </g>
                  <circle cx={C} cy={C} r={10} fill="url(#brass-g)" stroke="#2a1d08" />
                  <circle cx={C} cy={C} r={3} fill="#2a1d08" />
                </svg>
              </div>

              <div className="rose-readout">
                <span className="rose-deg" data-testid="azimuth-readout">
                  {String(deg).padStart(3, '0')}°
                </span>
                <span className="rose-dir">{dirName}</span>
              </div>

              <div className="rose-step-row">
                <button className="btn-ghost" onClick={() => setAngle(deg - 15)} aria-label="-15 degrees">
                  −15°
                </button>
                <button className="btn-ghost" onClick={() => setAngle(deg - 5)} aria-label="-5 degrees">
                  −5°
                </button>
                <button className="btn-ghost" onClick={() => setAngle(deg + 5)} aria-label="+5 degrees">
                  +5°
                </button>
                <button className="btn-ghost" onClick={() => setAngle(deg + 15)} aria-label="+15 degrees">
                  +15°
                </button>
              </div>

              <div className={`puzzle-feedback ${feedback.tone}`} data-testid="puzzle-feedback" role="status">
                {feedback.tone === 'error' && <TriangleAlert size={14} />}
                {feedback.tone === 'success' && <LockOpen size={14} />}
                {feedback.text ||
                  (sectorsKnown
                    ? 'Drag the needle or use ← → (Shift for 15°).'
                    : 'The sector engravings are worn smooth. Perhaps a cartographer recorded them.')}
              </div>

              <button className="btn-brass" onClick={doSubmit} disabled={solved} data-testid="telescope-submit">
                {solved ? <LockOpen size={16} /> : <Telescope size={16} />}
                ALIGN &amp; LOCK AZIMUTH <kbd>Enter</kbd>
              </button>
              <div className="puzzle-hint-keys">
                <span>
                  <Compass size={12} /> drag the rose
                </span>
                <span>
                  <kbd>←</kbd>
                  <kbd>→</kbd> 5°
                </span>
                <span>
                  <kbd>Esc</kbd> step away
                </span>
                {!sectorsKnown && (
                  <span>
                    <Lock size={11} /> sectors unknown
                  </span>
                )}
              </div>
            </div>
            <ReferenceDrawer state={state} ids={TELESCOPE_CLUES} title="Star-chart references" />
          </div>
        </div>
      </div>
    </div>
  );
}

type ActivePuzzle = NonNullable<GameState['activePuzzle']>;

/**
 * The simulation closes the puzzle the instant it is solved; we keep the modal on screen
 * for a beat so the player sees the vault swing open / the needle lock.
 */
export function PuzzleModals({ state, onSubmit, onClose }: PuzzleProps) {
  const [linger, setLinger] = useState<ActivePuzzle | null>(null);
  const live = state.phase === 'puzzle' ? state.activePuzzle : null;
  const p = live ?? linger;

  useEffect(() => {
    if (!linger) return;
    const t = window.setTimeout(() => setLinger(null), 1400);
    return () => window.clearTimeout(t);
  }, [linger]);

  const submit = useCallback<SubmitFn>(
    (type, value) => {
      const current = state.activePuzzle;
      const res = onSubmit(type, value);
      if (res && res.solved && current) setLinger(current);
      return res;
    },
    [onSubmit, state.activePuzzle],
  );

  const close = useCallback(() => {
    setLinger(null);
    onClose();
  }, [onClose]);

  if (!p) return null;
  const props = { state, onSubmit: submit, onClose: close };
  return p.type === 'cryptex' ? <CryptexModal key={p.interactableId} {...props} /> : <TelescopeModal key={p.interactableId} {...props} />;
}
