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
  FloorDef,
  FloorId,
  GameState,
  InventoryItemDef,
  ToastMessage,
} from '../types/game';
import { CLUES, FLOORS, ITEMS } from '../engine/worldData';
import { FLOOR_IDS } from '../engine/constants';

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

const CHANNEL_SHORT: Record<CommsChannel, string> = {
  voice: 'WHISTLE',
  radio: 'RADIO',
  acoustic_link: 'HOUND LINK',
  command: 'FLANK ORDER',
};

const STIMULUS_LABEL: Record<string, string> = {
  vision: 'MOVEMENT',
  footstep: 'FOOTSTEPS',
  creak: 'CREAK',
  mechanical: 'NOISE',
  coin: 'COIN',
  comms: 'ALERT',
};

function shortGuardName(name: string): string {
  const hound = name.match(/clockwork\s+hound\s+(.+)/i);
  if (hound) return `HOUND ${hound[1].toUpperCase()}`;
  const stripped = name
    .replace(/^(harbor\s+)?watchman\s+/i, '')
    .replace(/^signal\s+officer\s+/i, '')
    .replace(/^master\s+sentinel\s+/i, '')
    .replace(/^(captain|commander|sgt\.?|officer)\s+/i, '')
    .trim();
  return (stripped || name).toUpperCase();
}

function adaptTouchCopy(text: string): string {
  return text
    .replace(/\bpress\s+\[Tab\]/gi, 'tap the Notebook icon')
    .replace(/\[Tab\]/gi, 'the Notebook icon')
    .replace(/\bpress\s+\[F\]/gi, 'tap PEEK')
    .replace(/\[F\]/gi, 'PEEK')
    .replace(/\bpress\s+\[Space\]/gi, 'tap ACT')
    .replace(/\[Space\]/gi, 'ACT')
    .replace(/\bpress\s+\[X\]/gi, 'tap X-RAY')
    .replace(/\[X\]/gi, 'X-RAY')
    .replace(/\bpress\s+\[C\]/gi, 'tap COIN')
    .replace(/\[C\]/gi, 'COIN');
}

function hasActiveAlert(state: GameState): boolean {
  if (state.commsPulses.some((p) => !p.delivered && !p.cancelled)) return true;
  return state.enemies.some(
    (e) => e.alertStage === 'alarmed' || e.alertStage === 'caught' || e.alertStage === 'curious',
  );
}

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

export interface OffscreenThreat {
  id: string;
  angleRad: number;
  stage: 'curious' | 'alarmed' | 'approaching';
  suspicion: number;
  dist: number;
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
  offscreenThreats?: OffscreenThreat[];
}

function compactTutorialCopy(text: string): string {
  return text
    .replace(/\bF Peek Portal\b/g, 'F Peek')
    .replace(/\bSpace Interact\b/g, 'Space Act');
}

/* ------------------------------------------------------------------ */
/* HUD root                                                            */
/* ------------------------------------------------------------------ */

export function HUD({ state, actions, offscreenThreats = [] }: HUDProps) {
  const narrow = useMediaQuery('(max-width: 1000px)');
  const touchMode = useMediaQuery('(pointer: coarse), (max-width: 760px)');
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
  const showTutorial = Boolean(state.tutorialText) && !peeking && !player.aetherActive && !hasActiveAlert(state);
  const toasts = <ToastStack toasts={state.toasts} touchMode={touchMode} />;

  return (
    <div ref={hudRef} className={`hud${narrow ? ' narrow' : ''}`} data-testid="hud">
      {player.aetherActive && <AetherOverlay />}
      {peeking && <PeekOverlay />}
      {!player.aetherActive && offscreenThreats.length > 0 && (
        <OffscreenThreatIndicators threats={offscreenThreats} narrow={narrow} />
      )}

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
        {showTutorial && (
          <div className="tutorial-line tutorial-strip" data-testid="tutorial-strip">
            {compactTutorialCopy(state.tutorialText!)}
          </div>
        )}
        {narrow && toasts}
      </div>

      {!narrow && toasts}

      <div className="hud-bottom">
        {peeking ? (
          <PeekCard state={state} actions={actions} touchMode={touchMode} />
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
const VIEW_HEADINGS = ['NW', 'NE', 'SE', 'SW'];

function TopRightBar({ state, actions }: HUDProps) {
  const q = state.cameraQuarterTurn;
  // +45° aligns N accurately with world North (-Z) at the isometric π/4 camera azimuth.
  const [dialDeg, setDialDeg] = useState(45 - q * 90);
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
        <div className="compass-dial" title={`View looking ${VIEW_HEADINGS[q]}`}>
          <div className="compass-ring" style={{ transform: `rotate(${dialDeg}deg)` }}>
            {CARDINALS.map((c, i) => {
              const a = (i * Math.PI) / 2;
              return (
                <span
                  key={c}
                  className={c === 'N' ? 'n' : ''}
                  style={{
                    transform: `translate(calc(${Math.sin(a).toFixed(4)} * var(--compass-r, 13px)), calc(${(-Math.cos(a)).toFixed(4)} * var(--compass-r, 13px))) translate(-50%, -50%) rotate(${-dialDeg}deg)`,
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

interface AlertChip {
  tone: 'alarm' | 'comms' | 'curious';
  text: string;
  progress: number | null;
  icon: ReactNode;
}

function AlertBanner({ state }: { state: GameState }) {
  const enemies = state.enemies;
  const chips: AlertChip[] = [];

  const alarmed = enemies.filter((e) => e.alertStage === 'alarmed' || e.alertStage === 'caught');
  if (alarmed.length > 0) {
    const e = alarmed.find((a) => a.floor === state.player.floor) ?? alarmed[0];
    const where = e.floor === state.player.floor ? 'YOUR FLOOR' : floorCode(e.floor);
    chips.push({
      tone: 'alarm',
      text: `${shortGuardName(e.name)} ALARMED · ${where}${alarmed.length > 1 ? ` (+${alarmed.length - 1})` : ''}`,
      progress: Math.min(1, e.suspicion / 100),
      icon: <ShieldAlert size={14} />,
    });
  }

  const pulses = state.commsPulses.filter((p) => !p.delivered && !p.cancelled);
  if (pulses.length > 0) {
    const p = [...pulses].sort((a, b) => b.elapsed / b.duration - a.elapsed / a.duration)[0];
    const targetName = shortGuardName(p.toName);
    const dest = p.toFloor !== p.fromFloor ? `${floorCode(p.toFloor)} ${targetName}` : targetName;
    chips.push({
      tone: 'comms',
      text: `${CHANNEL_SHORT[p.channel]} → ${dest}${pulses.length > 1 ? ` (+${pulses.length - 1})` : ''}`,
      progress: Math.min(1, p.elapsed / Math.max(0.01, p.duration)),
      icon: <Radio size={14} />,
    });
  }

  if (chips.length === 0) {
    const curious = enemies.filter((e) => e.alertStage === 'curious');
    if (curious.length > 0) {
      const e = curious.find((c) => c.floor === state.player.floor) ?? curious[0];
      const what = e.lastStimulus ? STIMULUS_LABEL[e.lastStimulus] ?? 'NOISE' : 'NOISE';
      const verb = e.behavior === 'investigate' ? 'CHECKING' : 'ALERTED';
      chips.push({
        tone: 'curious',
        text: `${shortGuardName(e.name)} ${verb} · ${what}${e.floor !== state.player.floor ? ` (${floorCode(e.floor)})` : ''}`,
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

function ToastStack({ toasts, touchMode }: { toasts: ToastMessage[]; touchMode: boolean }) {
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
        const body = t.body && touchMode ? adaptTouchCopy(t.body) : t.body;
        return (
          <div key={t.id} className={`deco-panel toast tone-${t.tone}${t.ttl < 0.4 ? ' leaving' : ''}`}>
            <div className="toast-icon">{TOAST_ICON[t.tone] ?? <Sparkles size={15} />}</div>
            <div>
              <div className="toast-title">{t.title}</div>
              {body && <div className="toast-body">{body}</div>}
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

function PeekCard({ state, actions, touchMode }: HUDProps & { touchMode: boolean }) {
  const target = state.player.peekTargetFloor as FloorId;
  const locked = !!state.activePrompt?.locked;
  return (
    <div className="deco-panel peek-card" data-testid="peek-card">
      <div className="peek-title">
        <Binoculars size={14} />
        {touchMode
          ? `PEEKING FLOOR ${floorCode(target)} — MOVE OR TAP RETURN`
          : `PEEKING FLOOR ${floorCode(target)} — MOVE OR PRESS [F] TO RETURN`}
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
  const { player } = state;
  const prompt = state.activePrompt;
  const peeking = !!player.peekingPortalId;
  const canPeek = peeking || !!prompt?.secondaryAction;
  const charge = Math.max(0, Math.min(1, player.aetherCharge));
  const overloaded = !player.aetherActive && player.aetherLockout > 0;
  const r = 23;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - charge);

  return (
    <div className="touch-actions" data-testid="touch-actions">
      <button
        className={`touch-btn touch-aether${player.aetherActive ? ' aether-on' : ''}${overloaded ? ' overloaded' : ''}`}
        onClick={actions.toggleAether}
        aria-label={`Aether Lens ${Math.round(charge * 100)}%`}
        data-testid="touch-aether-btn"
      >
        <svg className="touch-ring" viewBox="0 0 52 52" aria-hidden="true">
          <circle className="touch-ring-track" cx="26" cy="26" r={r} />
          <circle
            className="touch-ring-fill"
            cx="26"
            cy="26"
            r={r}
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <ScanEye size={16} />
        <span>X-RAY</span>
      </button>

      <button
        className="touch-btn"
        onClick={actions.togglePeek}
        disabled={!canPeek}
        style={{ opacity: canPeek ? 1 : 0.4 }}
        aria-label="Peek"
        data-testid="touch-peek-btn"
      >
        <Binoculars size={16} />
        <span>{peeking ? 'BACK' : 'PEEK'}</span>
      </button>

      <button
        className={`touch-btn touch-crouch${player.crouching ? ' crouch-on' : ''}`}
        onClick={actions.toggleCrouch}
        aria-label={player.crouching ? 'Stand up' : 'Crouch'}
        data-testid="touch-crouch-btn"
      >
        <Footprints size={16} />
        <span>{player.crouching ? 'CREEP' : 'CROUCH'}</span>
      </button>

      <button
        className={`touch-btn${player.coins <= 0 ? ' empty' : ''}`}
        onClick={actions.tossCoin}
        aria-label={`Toss coin (${player.coins} left)`}
        data-testid="touch-coin-btn"
      >
        <Coins size={16} />
        <span>×{player.coins}</span>
      </button>

      <button
        className="touch-btn primary touch-act"
        onClick={actions.interact}
        disabled={!prompt && !peeking}
        aria-label="Interact"
        data-testid="touch-act-btn"
      >
        <Hand size={17} />
        <span>{peeking ? 'GO' : 'ACT'}</span>
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Edge-of-screen off-screen threat arrows                             */
/* ------------------------------------------------------------------ */

function OffscreenThreatIndicators({ threats, narrow }: { threats: OffscreenThreat[]; narrow: boolean }) {
  const halfW = narrow ? 0.43 : 0.455;
  const halfH = narrow ? 0.28 : 0.36;
  const centerY = narrow ? 48 : 50;

  return (
    <div className="threat-edge-layer" data-testid="offscreen-threats" aria-hidden="true">
      {threats.slice(0, 4).map((t) => {
        const cos = Math.cos(t.angleRad);
        const sin = Math.sin(t.angleRad);
        const tx = Math.abs(cos) > 1e-4 ? halfW / Math.abs(cos) : 999;
        const ty = Math.abs(sin) > 1e-4 ? halfH / Math.abs(sin) : 999;
        const scale = Math.min(tx, ty);
        const leftPct = 50 + cos * scale * 100;
        let topPct = centerY + sin * scale * 100;
        // Keep edge arrows clear of top-left Floor/Telemetry HUD and top-right Controls bar.
        if (!narrow) {
          if (leftPct < 24 && topPct < 31) topPct = 31;
          else if (leftPct > 70 && topPct < 13) topPct = 13;
          else if (leftPct > 75 && topPct > 78) topPct = 78;
        }
        const badge = t.stage === 'alarmed' ? '!' : t.stage === 'curious' ? '?' : `${Math.max(1, Math.round(t.dist))}m`;
        return (
          <div
            key={t.id}
            className={`threat-arrow stage-${t.stage}`}
            data-testid="offscreen-threat"
            data-stage={t.stage}
            style={{ left: `${leftPct.toFixed(2)}%`, top: `${topPct.toFixed(2)}%` }}
          >
            <svg
              className="threat-chevron"
              viewBox="0 0 24 24"
              style={{ transform: `rotate(${t.angleRad.toFixed(3)}rad)` }}
            >
              <path d="M5 4 L21 12 L5 20 L9.5 12 Z" fill="currentColor" />
            </svg>
            <span className="threat-badge">{badge}</span>
          </div>
        );
      })}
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
