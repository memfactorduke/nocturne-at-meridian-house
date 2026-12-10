import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Binoculars,
  ChevronDown,
  ChevronUp,
  CircleHelp,
  Coins,
  Eye,
  Footprints,
  Hand,
  KeyRound,
  Lock,
  Radio,
  RotateCcw,
  RotateCw,
  ScanEye,
  ScrollText,
  ShieldAlert,
  Sparkles,
  TriangleAlert,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type {
  ClueDef,
  CommsChannel,
  EnemyState,
  FloorDef,
  FloorId,
  GameState,
  InventoryItemDef,
  ToastMessage,
} from '../types/game';
import { CLUES, FLOORS, ITEMS } from '../engine/worldData';
import { ENEMY_SPECS, FLOOR_IDS } from '../engine/constants';

/* ------------------------------------------------------------------ */
/* Shared lookup helpers (tolerant of array- or record-shaped data)    */
/* ------------------------------------------------------------------ */

function valuesOf<T>(src: unknown): T[] {
  if (!src) return [];
  if (Array.isArray(src)) return src as T[];
  return Object.values(src as Record<string, T>);
}

const FALLBACK_CODES: Record<FloorId, string> = { 0: 'B1', 1: '1F', 2: '2F', 3: '3F', 4: 'ROOF' };

export function getFloorDef(id: FloorId): FloorDef | undefined {
  return valuesOf<FloorDef>(FLOORS).find((f) => f.id === id);
}

export function floorCode(id: FloorId): string {
  return getFloorDef(id)?.code ?? FALLBACK_CODES[id];
}

export function floorName(id: FloorId): string {
  return getFloorDef(id)?.name ?? `Floor ${id}`;
}

export function allClues(): ClueDef[] {
  return valuesOf<ClueDef>(CLUES);
}

export function getClue(id: string): ClueDef | undefined {
  return allClues().find((c) => c.id === id);
}

export function getItem(id: string): InventoryItemDef | undefined {
  return valuesOf<InventoryItemDef>(ITEMS).find((i) => i.id === id);
}

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function prettyKey(key: string | undefined): string {
  if (!key) return '';
  const k = key.trim();
  if (k === ' ' || /^space$/i.test(k)) return 'Space';
  if (k.length === 1) return k.toUpperCase();
  return k.charAt(0).toUpperCase() + k.slice(1);
}

const CHANNEL_LABEL: Record<CommsChannel, string> = {
  voice: 'WHISTLE ALERT',
  radio: 'RADIO ALERT',
  acoustic_link: 'HARMONIC CHIME',
  command: 'COMMAND WHISTLE',
};

const STIMULUS_LABEL: Record<string, string> = {
  vision: 'A SHAPE IN THE DARK',
  footstep: 'FOOTSTEPS',
  creak: 'CREAKING BOARDS',
  mechanical: 'MACHINERY NOISE',
  coin: 'A COIN',
  comms: 'A RELAYED ALERT',
};

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

/* ------------------------------------------------------------------ */
/* Props                                                               */
/* ------------------------------------------------------------------ */

export interface TouchDir {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

export interface HUDActions {
  rotateCamera: (delta: 1 | -1) => void;
  toggleNotebook: () => void;
  toggleControls: () => void;
  toggleMute: () => void;
  toggleAether: () => void;
  togglePeek: () => void;
  interact: () => void;
  tossCoin: () => void;
  toggleCrouch: () => void;
  setTouchDir: (dir: TouchDir) => void;
}

interface HUDProps {
  state: GameState;
  actions: HUDActions;
}

/* ------------------------------------------------------------------ */
/* HUD root                                                            */
/* ------------------------------------------------------------------ */

export function HUD({ state, actions }: HUDProps) {
  const narrow = useMediaQuery('(max-width: 1000px)');
  const headerRef = useRef<HTMLDivElement>(null);
  const hudRef = useRef<HTMLDivElement>(null);

  // Keep the narrow-mode feed column directly under the header, whatever its height.
  useLayoutEffect(() => {
    const header = headerRef.current;
    const hud = hudRef.current;
    if (!header || !hud || typeof ResizeObserver === 'undefined') return;
    const apply = () => hud.style.setProperty('--hud-header-h', `${Math.ceil(header.getBoundingClientRect().bottom)}px`);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(header);
    return () => ro.disconnect();
  }, []);

  const { player } = state;
  const peeking = player.peekingPortalId !== null && player.peekTargetFloor !== null;
  const toasts = <ToastStack toasts={state.toasts} />;

  return (
    <div ref={hudRef} className={`hud${narrow ? ' narrow' : ''}`} data-testid="hud">
      {player.aetherActive && <AetherOverlay />}
      {peeking && <PeekOverlay />}

      <div className="hud-top-left" ref={headerRef}>
        <FloorPanel state={state} />
        <TelemetryPill state={state} />
      </div>

      <TopRightBar state={state} actions={actions} />

      <div className="hud-top-center">
        {player.aetherActive && (
          <div className="aether-badge" data-testid="aether-badge">
            <ScanEye size={14} />
            AETHER LENS ACTIVE — ALL 5 VERTICAL LAYERS REVEALED
          </div>
        )}
        <AlertBanner state={state} />
        {state.tutorialText && !peeking && <div className="tutorial-line">{state.tutorialText}</div>}
        {narrow && toasts}
      </div>

      {!narrow && toasts}

      <div className="hud-bottom">
        {peeking ? (
          <PeekCard state={state} actions={actions} />
        ) : (
          state.activePrompt && <ContextCard state={state} actions={actions} />
        )}
        <div className="touch-row">
          <TouchPad onChange={actions.setTouchDir} />
          <TouchActions state={state} actions={actions} />
        </div>
        <AbilityBar state={state} actions={actions} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Floor banner + stack                                                */
/* ------------------------------------------------------------------ */

function FloorPanel({ state }: { state: GameState }) {
  const { player } = state;
  const floor = getFloorDef(player.floor);
  const stackOrder = [...FLOOR_IDS].sort((a, b) => b - a);
  const peekTarget = player.peekingPortalId ? player.peekTargetFloor : null;

  return (
    <div className="deco-panel floor-card" data-testid="floor-panel">
      <div className="floor-banner">
        <div className="floor-banner-code">
          <span className="floor-code-badge">{floorCode(player.floor)}</span>
          <span className="eyebrow">Meridian House</span>
        </div>
        <div className="floor-name" data-testid="floor-name">
          {floor?.name ?? `Floor ${player.floor}`}
        </div>
        {floor?.subtitle && <div className="floor-sub">{floor.subtitle}</div>}
        {floor?.environmentTag && <span className="env-tag">{floor.environmentTag}</span>}
      </div>

      <div className="floor-stack" aria-label="Floor stack">
        <div className="floor-stack-roof" />
        {stackOrder.map((id) => {
          const isCurrent = id === player.floor;
          const visited = player.visitedFloors.includes(id);
          const isPeek = peekTarget === id;
          const known = visited || isCurrent || player.aetherActive || isPeek;
          const cls = [
            'stack-row',
            isCurrent && 'current',
            visited && 'visited',
            !known && 'unknown',
            player.aetherActive && 'aether',
            isPeek && 'peek-target',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <div key={id} className={cls} data-floor={id}>
              <div className="stack-slab">{known ? floorCode(id) : '???'}</div>
              {isPeek ? (
                <span className="stack-label peek-arrow">
                  {id > player.floor ? <ArrowUp size={9} /> : <ArrowDown size={9} />}
                  PEEKING
                </span>
              ) : (
                <div className="stack-label">{isCurrent ? 'YOU' : known ? (visited ? 'MAPPED' : 'X-RAY') : ''}</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TelemetryPill({ state }: { state: GameState }) {
  const { player } = state;
  const light = player.lightLevel;
  const lightClass = light < 0.3 ? 'shadow' : light < 0.6 ? 'dim' : 'exposed';
  const lightLabel = light < 0.3 ? 'DEEP SHADOW' : light < 0.6 ? 'DIM' : 'EXPOSED';
  const bars = Math.max(1, Math.min(5, Math.round(light * 5)));

  return (
    <div className="deco-panel telemetry" data-testid="telemetry">
      <span className={`tele-chip ${lightClass}`} title={`Light level ${Math.round(light * 100)}%`}>
        <span className="light-meter">
          {[0, 1, 2, 3, 4].map((i) => (
            <i key={i} className={i < bars ? 'on' : ''} />
          ))}
        </span>
        {lightLabel}
      </span>
      <span className={`tele-chip ${player.crouching ? 'creeping' : ''}`}>
        <Footprints size={11} />
        {player.crouching ? 'CREEPING' : 'STANDING'}
      </span>
      {player.onCreakyFloor && (
        <span className="tele-chip creaky">
          <TriangleAlert size={11} />
          CREAKY PLANKS!
        </span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Top-right controls                                                  */
/* ------------------------------------------------------------------ */

const CARDINALS = ['N', 'E', 'S', 'W'];

function TopRightBar({ state, actions }: HUDProps) {
  const q = state.cameraQuarterTurn;
  // Accumulate rotation so the dial always turns the short way.
  const [dialDeg, setDialDeg] = useState(-q * 90);
  const lastQ = useRef(q);
  useEffect(() => {
    if (lastQ.current === q) return;
    let diff = q - lastQ.current;
    if (diff > 2) diff -= 4;
    if (diff < -2) diff += 4;
    lastQ.current = q;
    setDialDeg((d) => d - diff * 90);
  }, [q]);

  const unread = state.player.unreadClues;

  return (
    <div className="deco-panel hud-top-right" data-testid="top-right">
      <div className="compass">
        <button className="icon-btn" onClick={() => actions.rotateCamera(-1)} title="Rotate camera 90° (Q)" aria-label="Rotate camera left">
          <RotateCcw size={15} />
        </button>
        <div className="compass-dial" title={`Facing ${CARDINALS[q]}`}>
          <div className="compass-ring" style={{ transform: `rotate(${dialDeg}deg)` }}>
            {CARDINALS.map((c, i) => {
              const a = (i * Math.PI) / 2;
              const r = 13;
              return (
                <span
                  key={c}
                  className={c === 'N' ? 'n' : ''}
                  style={{
                    transform: `translate(${Math.sin(a) * r}px, ${-Math.cos(a) * r}px) translate(-50%, -50%) rotate(${-dialDeg}deg)`,
                  }}
                >
                  {c}
                </span>
              );
            })}
          </div>
          <div className="compass-needle" />
          <div className="compass-center" />
        </div>
        <button className="icon-btn" onClick={() => actions.rotateCamera(1)} title="Rotate camera 90° (E)" aria-label="Rotate camera right">
          <RotateCw size={15} />
        </button>
      </div>

      <button
        className={`icon-btn${state.notebookOpen ? ' active' : ''}`}
        onClick={actions.toggleNotebook}
        title="Field Notebook (Tab)"
        data-testid="notebook-btn"
      >
        <BookOpen size={16} />
        <span className="btn-label">Notebook</span>
        <kbd className="btn-label">Tab</kbd>
        {unread > 0 && <span className="notebook-badge">{unread}</span>}
      </button>
      <button
        className={`icon-btn${state.controlsOpen ? ' active' : ''}`}
        onClick={actions.toggleControls}
        title="Controls & Dossier (H)"
      >
        <CircleHelp size={16} />
        <kbd className="btn-label">H</kbd>
      </button>
      <button
        className={`icon-btn${state.muted ? ' muted' : ''}`}
        onClick={actions.toggleMute}
        title={state.muted ? 'Unmute (M)' : 'Mute (M)'}
        aria-label={state.muted ? 'Unmute' : 'Mute'}
      >
        {state.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Alert / coordination banner                                         */
/* ------------------------------------------------------------------ */

function enemyLabel(e: EnemyState | undefined, fallback: string): string {
  if (!e) return fallback.toUpperCase();
  return (ENEMY_SPECS[e.archetype]?.displayName ?? e.name).toUpperCase();
}

interface AlertChip {
  tone: 'alarm' | 'comms' | 'curious';
  text: string;
  progress: number | null;
  icon: ReactNode;
}

function AlertBanner({ state }: { state: GameState }) {
  const enemies = state.enemies;
  const byId = (id: string) => enemies.find((e) => e.id === id);
  const chips: AlertChip[] = [];

  const alarmed = enemies.filter((e) => e.alertStage === 'alarmed' || e.alertStage === 'caught');
  if (alarmed.length > 0) {
    const e = alarmed.find((a) => a.floor === state.player.floor) ?? alarmed[0];
    const where = e.floor === state.player.floor ? 'ON YOUR FLOOR' : `ON ${floorCode(e.floor)}`;
    chips.push({
      tone: 'alarm',
      text: `${enemyLabel(e, e.name)} ALARMED — HUNTING ${where}${alarmed.length > 1 ? ` · ${alarmed.length} UNITS` : ''}`,
      progress: Math.min(1, e.suspicion / 100),
      icon: <ShieldAlert size={14} />,
    });
  }

  const pulses = state.commsPulses.filter((p) => !p.delivered && !p.cancelled);
  if (pulses.length > 0) {
    const p = [...pulses].sort((a, b) => b.elapsed / b.duration - a.elapsed / a.duration)[0];
    const sender = enemyLabel(byId(p.fromEnemyId), p.fromName);
    const dest = p.toFloor !== p.fromFloor ? `FLOOR ${floorCode(p.toFloor)}` : p.toName.toUpperCase();
    const verb = p.channel === 'radio' ? 'RELAYING' : p.channel === 'command' ? 'ORDERING FLANK VIA' : 'SIGNALLING';
    chips.push({
      tone: 'comms',
      text: `${sender} ${verb} ${CHANNEL_LABEL[p.channel]} → ${dest}${pulses.length > 1 ? ` (+${pulses.length - 1})` : ''}`,
      progress: Math.min(1, p.elapsed / Math.max(0.01, p.duration)),
      icon: <Radio size={14} />,
    });
  }

  if (chips.length === 0) {
    const curious = enemies.filter((e) => e.alertStage === 'curious');
    if (curious.length > 0) {
      const e = curious.find((c) => c.floor === state.player.floor) ?? curious[0];
      const what = e.lastStimulus ? STIMULUS_LABEL[e.lastStimulus] ?? 'A DISTURBANCE' : 'A DISTURBANCE';
      const verb = e.behavior === 'investigate' ? 'INVESTIGATING' : 'NOTICED';
      chips.push({
        tone: 'curious',
        text: `${enemyLabel(e, e.name)} ${verb} ${what}${e.floor !== state.player.floor ? ` (${floorCode(e.floor)})` : ''}`,
        progress: Math.min(1, e.suspicion / 100),
        icon: <Eye size={14} />,
      });
    }
  }

  if (chips.length === 0) return null;
  return (
    <div className="alert-stack" data-testid="alert-banner" role="status">
      {chips.map((c) => (
        <div key={c.tone} className={`alert-banner ${c.tone}`} data-tone={c.tone}>
          {c.icon}
          <span className="alert-text">{c.text}</span>
          {c.progress !== null && (
            <span className="alert-progress">
              <i style={{ width: `${Math.round(c.progress * 100)}%` }} />
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

const TOAST_ICON: Record<ToastMessage['tone'], ReactNode> = {
  clue: <ScrollText size={15} />,
  warning: <TriangleAlert size={15} />,
  alert: <ShieldAlert size={15} />,
  system: <Sparkles size={15} />,
  sabotage: <Zap size={15} />,
};

function ToastStack({ toasts }: { toasts: ToastMessage[] }) {
  // Track each toast's initial ttl so the timer bar is accurate.
  const maxTtl = useRef(new Map<string, number>());
  const visible = toasts.slice(-4);
  for (const t of visible) {
    const prev = maxTtl.current.get(t.id);
    if (prev === undefined || t.ttl > prev) maxTtl.current.set(t.id, t.ttl);
  }
  if (maxTtl.current.size > 40) {
    const keep = new Set(toasts.map((t) => t.id));
    for (const k of [...maxTtl.current.keys()]) if (!keep.has(k)) maxTtl.current.delete(k);
  }

  if (visible.length === 0) return null;
  return (
    <div className="toast-stack" data-testid="toasts">
      {[...visible].reverse().map((t) => {
        const max = maxTtl.current.get(t.id) ?? t.ttl;
        const frac = max > 0 ? Math.max(0, Math.min(1, t.ttl / max)) : 0;
        return (
          <div key={t.id} className={`deco-panel toast tone-${t.tone}${t.ttl < 0.4 ? ' leaving' : ''}`}>
            <div className="toast-icon">{TOAST_ICON[t.tone] ?? <Sparkles size={15} />}</div>
            <div>
              <div className="toast-title">{t.title}</div>
              {t.body && <div className="toast-body">{t.body}</div>}
            </div>
            <div className="toast-bar" style={{ width: `${frac * 100}%` }} />
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Context + Peek cards                                                */
/* ------------------------------------------------------------------ */

function ContextCard({ state, actions }: HUDProps) {
  const p = state.activePrompt!;
  const locked = !!p.locked;
  return (
    <div className="deco-panel context-card" data-testid="context-card">
      <div className="context-head">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">{p.kind === 'portal' ? 'Passage' : 'Point of Interest'}</div>
          <div className="context-title">{p.title}</div>
          {p.subtitle && <div className="context-subtitle">{p.subtitle}</div>}
        </div>
        {p.targetFloor !== undefined && p.targetFloor !== null && (
          <span className="context-floor-chip">
            {p.targetFloor > state.player.floor ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
            {floorCode(p.targetFloor)}
          </span>
        )}
      </div>
      {locked && (
        <div className="lock-row">
          <span className="lock-badge">
            <Lock size={11} /> LOCKED
          </span>
          <span>{p.lockedReason ?? 'Something is still missing.'}</span>
        </div>
      )}
      <div className="context-actions">
        <button className={`ctx-btn primary${locked ? ' locked' : ''}`} onClick={actions.interact} data-testid="ctx-primary">
          <kbd>{prettyKey(p.primaryKey) || 'Space'}</kbd>
          {p.primaryAction}
        </button>
        {p.secondaryAction && (
          <button className="ctx-btn secondary" onClick={actions.togglePeek} data-testid="ctx-secondary">
            <kbd>{prettyKey(p.secondaryKey) || 'F'}</kbd>
            {p.secondaryAction}
          </button>
        )}
      </div>
    </div>
  );
}

function PeekCard({ state, actions }: HUDProps) {
  const target = state.player.peekTargetFloor as FloorId;
  const locked = !!state.activePrompt?.locked;
  return (
    <div className="deco-panel peek-card" data-testid="peek-card">
      <div className="peek-title">
        <Binoculars size={14} />
        PEEKING FLOOR {floorCode(target)} — MOVE OR PRESS [F] TO RETURN
      </div>
      <div className="peek-floor-name">{floorName(target)}</div>
      {locked && state.activePrompt?.lockedReason && (
        <div className="lock-row">
          <span className="lock-badge">
            <Lock size={11} /> LOCKED
          </span>
          <span>{state.activePrompt.lockedReason}</span>
        </div>
      )}
      <div className="context-actions">
        <button className={`ctx-btn primary${locked ? ' locked' : ''}`} onClick={actions.interact} data-testid="peek-commit">
          <kbd>Space</kbd>
          Commit &amp; Traverse
        </button>
        <button className="ctx-btn secondary" onClick={actions.togglePeek}>
          <kbd>F</kbd>
          Return
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Ability bar                                                         */
/* ------------------------------------------------------------------ */

function AbilityBar({ state, actions }: HUDProps) {
  const { player } = state;
  const pct = Math.round(Math.max(0, Math.min(1, player.aetherCharge)) * 100);
  const overloaded = !player.aetherActive && player.aetherLockout > 0;
  const aetherState = player.aetherActive ? 'active' : overloaded ? 'overloaded' : pct >= 100 ? 'ready' : 'charging';
  const aetherStatus =
    aetherState === 'active'
      ? 'ACTIVE — X-RAY ALL LAYERS'
      : aetherState === 'overloaded'
        ? 'OVERLOADED — RECHARGING'
        : aetherState === 'ready'
          ? 'READY'
          : `CHARGING`;

  return (
    <div className="deco-panel ability-bar" data-testid="ability-bar">
      <button
        className={`ability aether ${aetherState}`}
        onClick={actions.toggleAether}
        title="Aether Lens X-Ray (X)"
        data-testid="aether-btn"
      >
        <span className="ability-icon">
          <ScanEye size={16} />
        </span>
        <span className="ability-meta">
          <span className="ability-name">
            Aether Lens <kbd>X</kbd>
            <span style={{ marginLeft: 'auto', fontFamily: 'var(--font-mono)', color: 'var(--aether)' }}>{pct}%</span>
          </span>
          <span className="capacitor">
            <span className="capacitor-fill" style={{ width: `${pct}%` }} />
            <span className="capacitor-ticks" />
          </span>
          <span className="ability-status">{aetherStatus}</span>
        </span>
      </button>

      <button
        className={`ability coin${player.coins <= 0 ? ' empty' : ''}`}
        onClick={actions.tossCoin}
        title="Toss brass coin decoy (C or right-click)"
        data-testid="coin-btn"
      >
        <span className="ability-icon">
          <Coins size={16} />
        </span>
        <span className="ability-meta">
          <span className="ability-name">
            Coin <kbd>C</kbd>
          </span>
          <span className="ability-status">DECOY · R-CLICK</span>
        </span>
        <span className="coin-count">×{player.coins}</span>
      </button>

      <button
        className={`ability crouch${player.crouching ? ' on' : ''}`}
        onClick={actions.toggleCrouch}
        title="Crouch (hold or tap Shift)"
        data-testid="crouch-btn"
      >
        <span className="ability-icon">
          <Footprints size={16} />
        </span>
        <span className="ability-meta">
          <span className="ability-name">
            {player.crouching ? 'Creep' : 'Crouch'} <kbd>Shift</kbd>
          </span>
          <span className="ability-status">{player.crouching ? 'SILENT STEPS' : 'TAP TO TOGGLE'}</span>
        </span>
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Touch controls                                                      */
/* ------------------------------------------------------------------ */

function TouchPad({ onChange }: { onChange: (d: TouchDir) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [dir, setDir] = useState<TouchDir>({ up: false, down: false, left: false, right: false });
  const activePointer = useRef<number | null>(null);

  const update = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const radius = r.width / 2;
    let dx = (e.clientX - (r.left + radius)) / radius;
    let dy = (e.clientY - (r.top + radius)) / radius;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    setKnob({ x: dx * (radius - 26), y: dy * (radius - 26) });
    const t = 0.32;
    const next = { up: dy < -t, down: dy > t, left: dx < -t, right: dx > t };
    setDir(next);
    onChange(next);
  };

  const release = () => {
    activePointer.current = null;
    setKnob({ x: 0, y: 0 });
    const none = { up: false, down: false, left: false, right: false };
    setDir(none);
    onChange(none);
  };

  return (
    <div
      ref={ref}
      className="dpad"
      data-testid="dpad"
      onPointerDown={(e) => {
        e.preventDefault();
        activePointer.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        update(e);
      }}
      onPointerMove={(e) => {
        if (activePointer.current === e.pointerId) update(e);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      <ChevronUp className={`dpad-arrow up${dir.up ? ' on' : ''}`} size={16} />
      <ChevronDown className={`dpad-arrow down${dir.down ? ' on' : ''}`} size={16} />
      <ChevronUp className={`dpad-arrow left${dir.left ? ' on' : ''}`} size={16} style={{ rotate: '-90deg' }} />
      <ChevronUp className={`dpad-arrow right${dir.right ? ' on' : ''}`} size={16} style={{ rotate: '90deg' }} />
      <div className="dpad-knob" style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
    </div>
  );
}

function TouchActions({ state, actions }: HUDProps) {
  const prompt = state.activePrompt;
  const peeking = !!state.player.peekingPortalId;
  const canPeek = peeking || !!prompt?.secondaryAction;
  return (
    <div className="touch-actions">
      <button
        className={`touch-btn${state.player.aetherActive ? ' aether-on' : ''}`}
        onClick={actions.toggleAether}
        aria-label="Aether Lens"
      >
        <ScanEye size={18} />
        X-RAY
      </button>
      <button className="touch-btn" onClick={actions.togglePeek} disabled={!canPeek} style={{ opacity: canPeek ? 1 : 0.4 }} aria-label="Peek">
        <Binoculars size={18} />
        {peeking ? 'BACK' : 'PEEK'}
      </button>
      <button className="touch-btn" onClick={actions.tossCoin} aria-label="Toss coin">
        <Coins size={18} />×{state.player.coins}
      </button>
      <button className="touch-btn primary" onClick={actions.interact} disabled={!prompt && !peeking} aria-label="Interact">
        <Hand size={18} />
        {peeking ? 'GO' : 'ACT'}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Aether + Peek overlays                                              */
/* ------------------------------------------------------------------ */

function AetherOverlay() {
  return (
    <div className="aether-vignette" data-testid="aether-overlay">
      <div className="bracket tl" />
      <div className="bracket tr" />
      <div className="bracket bl" />
      <div className="bracket br" />
    </div>
  );
}

function PeekOverlay() {
  return (
    <div className="peek-frame" data-testid="peek-overlay">
      <div className="peek-ring">
        {Array.from({ length: 12 }, (_, i) => (
          <span key={i} className="peek-tick" style={{ transform: `rotate(${i * 30}deg) translateY(calc(-1 * var(--peek-r) + 2px))`, height: i % 3 === 0 ? 18 : 9 }} />
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Controls sheet (H)                                                  */
/* ------------------------------------------------------------------ */

const CONTROL_ROWS: { label: string; keys: string[] }[] = [
  { label: 'Move (camera-relative)', keys: ['W', 'A', 'S', 'D'] },
  { label: 'Crouch — hold or tap', keys: ['Shift'] },
  { label: 'Rotate camera 90°', keys: ['Q', 'E'] },
  { label: 'Interact / Traverse', keys: ['Space', 'Enter'] },
  { label: 'Peek through a portal', keys: ['F'] },
  { label: 'Aether Lens X-Ray', keys: ['X'] },
  { label: 'Toss coin decoy', keys: ['C', 'R-Click'] },
  { label: 'Field Notebook', keys: ['Tab'] },
  { label: 'Controls & Dossier', keys: ['H'] },
  { label: 'Mute audio', keys: ['M'] },
  { label: 'Close / cancel peek', keys: ['Esc'] },
];

export function ControlsModal({ onClose, onOpenNotebook }: { onClose: () => void; onOpenNotebook: () => void }) {
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()} data-testid="controls-modal">
      <div className="modal" style={{ width: 'min(720px, 100%)' }} role="dialog" aria-label="Controls">
        <div className="modal-header">
          <div>
            <div className="eyebrow">Operative Briefing</div>
            <h2 className="modal-title">Controls &amp; Field Craft</h2>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div className="controls-grid">
            {CONTROL_ROWS.map((r) => (
              <div className="control-row" key={r.label}>
                <span>{r.label}</span>
                <span className="control-keys">
                  {r.keys.map((k) => (
                    <kbd key={k}>{k}</kbd>
                  ))}
                </span>
              </div>
            ))}
          </div>
          <div className="dossier-note">
            <strong style={{ color: 'var(--brass-bright)' }}>Field craft.</strong> Shadows shorten every sightline; crouching
            silences footsteps and creaky planks. Guards pass alerts to one another — watch the coordination banner, and
            consult the <button className="btn-ghost" style={{ padding: '3px 8px', fontSize: 10 }} onClick={onOpenNotebook}>
              <KeyRound size={11} /> Security Dossier
            </button>{' '}
            in your notebook for each unit's comms delay and counterplay.
          </div>
        </div>
      </div>
    </div>
  );
}
