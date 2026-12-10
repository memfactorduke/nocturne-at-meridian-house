import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { GameState, InputSnapshot } from './types/game';
import { GameSimulation } from './engine/simulation';
import { SceneRenderer } from './renderer/SceneRenderer';
import { TitleScreen } from './ui/TitleScreen';
import { ControlsModal, HUD } from './ui/HUD';
import type { HUDActions, OffscreenThreat, TouchDir } from './ui/HUD';
import { NotebookModal } from './ui/NotebookModal';
import type { NotebookTab } from './ui/NotebookModal';
import { PuzzleModals } from './ui/PuzzleModals';
import { OutcomeModal } from './ui/OutcomeModal';

type RendererWithExtras = SceneRenderer & {
  adjustZoom?: (factorDelta: number) => void;
  getOffscreenThreats?: (state: GameState) => OffscreenThreat[];
};

declare global {
  interface ImportMeta {
    readonly env?: {
      readonly DEV?: boolean;
    };
  }
  interface Window {
    __MERIDIAN_DEBUG__?: {
      getState: () => GameState;
      sim: GameSimulation;
      renderer: SceneRenderer | null;
    };
  }
}

const MOVE_CODES: Record<string, keyof TouchDir> = {
  KeyW: 'up',
  ArrowUp: 'up',
  KeyS: 'down',
  ArrowDown: 'down',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
};

/** A Shift press shorter than this toggles a latched crouch; longer presses act as hold-to-crouch. */
const CROUCH_TAP_MS = 220;
/** HUD re-render cadence; the 3D scene itself renders every frame. */
const UI_INTERVAL_MS = 33;

interface InputState {
  keys: Set<string>;
  touch: TouchDir;
  shiftHeld: boolean;
  shiftDownAt: number;
  crouchLatched: boolean;
}

export function App() {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [sim] = useState(() => new GameSimulation());
  const rendererRef = useRef<RendererWithExtras | null>(null);
  const offscreenThreatsRef = useRef<OffscreenThreat[]>([]);
  const [, forceRender] = useReducer((x: number) => x + 1, 0);
  const [rendererError, setRendererError] = useState<string | null>(null);
  const [notebookTab, setNotebookTab] = useState<NotebookTab>('clues');
  const [unreadAtOpen, setUnreadAtOpen] = useState(0);
  const input = useRef<InputState>({
    keys: new Set(),
    touch: { up: false, down: false, left: false, right: false },
    shiftHeld: false,
    shiftDownAt: 0,
    crouchLatched: false,
  });

  /* ---------------------------------------------------------------- */
  /* Actions (shared by keyboard, mouse and touch)                     */
  /* ---------------------------------------------------------------- */

  const syncPause = useCallback(() => {
    // Reading the notebook or briefing pauses the house so guards don't walk in on you.
    const s = sim.getState();
    const modalOpen = s.notebookOpen || s.controlsOpen;
    if (modalOpen && s.phase === 'playing') sim.setPhase('paused');
    else if (!modalOpen && s.phase === 'paused') sim.setPhase('playing');
  }, [sim]);

  const toggleNotebook = useCallback(
    (tab?: NotebookTab) => {
      const s = sim.getState();
      if (s.phase !== 'playing' && s.phase !== 'paused') return;
      if (!s.notebookOpen) {
        setUnreadAtOpen(s.player.unreadClues);
        setNotebookTab(tab ?? 'clues');
      }
      sim.toggleNotebook();
      syncPause();
      forceRender();
    },
    [sim, syncPause],
  );

  const toggleControls = useCallback(() => {
    const s = sim.getState();
    if (s.phase !== 'playing' && s.phase !== 'paused') return;
    sim.toggleControls();
    syncPause();
    forceRender();
  }, [sim, syncPause]);

  const tossCoinAt = useCallback(
    (clientX?: number, clientY?: number) => {
      const s = sim.getState();
      if (s.phase !== 'playing') return;
      let target: { x: number; z: number } | undefined;
      const renderer = rendererRef.current;
      if (renderer && clientX !== undefined && clientY !== undefined) {
        try {
          target = renderer.screenToFloorPoint(clientX, clientY, s.player.floor) ?? undefined;
        } catch {
          target = undefined;
        }
      }
      sim.tossCoin(target);
      forceRender();
    },
    [sim],
  );

  const begin = useCallback(() => {
    sim.startGame();
    forceRender();
  }, [sim]);

  const retry = useCallback(() => {
    sim.retryCheckpoint();
    forceRender();
  }, [sim]);

  const restart = useCallback(() => {
    input.current.crouchLatched = false;
    sim.restartFull();
    if (sim.getState().phase === 'title') sim.startGame();
    forceRender();
  }, [sim]);

  const run = useCallback(
    (fn: () => void) => () => {
      fn();
      forceRender();
    },
    [],
  );

  const hudActions: HUDActions = {
    rotateCamera: (d) => {
      sim.rotateCamera(d);
      forceRender();
    },
    toggleNotebook: () => toggleNotebook(),
    toggleControls,
    toggleMute: run(() => sim.toggleMute()),
    toggleAether: run(() => sim.toggleAetherLens()),
    togglePeek: run(() => sim.togglePeek()),
    interact: run(() => sim.interactOrTraverse()),
    tossCoin: () => tossCoinAt(),
    toggleCrouch: () => {
      input.current.crouchLatched = !input.current.crouchLatched;
      forceRender();
    },
    setTouchDir: (dir) => {
      input.current.touch = dir;
    },
  };

  /* ---------------------------------------------------------------- */
  /* Renderer + main loop                                              */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    const host = canvasRef.current;
    if (!host) return;
    let renderer: RendererWithExtras | null = null;
    try {
      renderer = new SceneRenderer(host) as RendererWithExtras;
      setRendererError(null);
    } catch (err) {
      console.error('[Meridian] SceneRenderer failed to initialise', err);
      setRendererError(err instanceof Error ? err.message : String(err));
    }
    rendererRef.current = renderer;
    const exposeDebug =
      Boolean(import.meta.env?.DEV) ||
      (typeof window !== 'undefined' && window.location.search.includes('qa=1'));
    if (exposeDebug) {
      window.__MERIDIAN_DEBUG__ = { getState: () => sim.getState(), sim, renderer };
    }

    const canZoomNow = () => {
      const s = sim.getState();
      return s.phase === 'playing' && !s.notebookOpen && !s.controlsOpen;
    };

    const onWheel = (e: WheelEvent) => {
      if (!renderer?.adjustZoom || !canZoomNow()) return;
      e.preventDefault();
      const delta = Math.sign(e.deltaY) * Math.min(0.12, Math.max(0.03, Math.abs(e.deltaY) * 0.0008));
      renderer.adjustZoom(delta);
    };

    let lastPinchDist: number | null = null;
    const pinchDist = (touches: TouchList) => {
      const dx = touches[0].clientX - touches[1].clientX;
      const dy = touches[0].clientY - touches[1].clientY;
      return Math.hypot(dx, dy);
    };
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2 && canZoomNow()) {
        lastPinchDist = pinchDist(e.touches);
      } else {
        lastPinchDist = null;
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && lastPinchDist !== null && renderer?.adjustZoom && canZoomNow()) {
        e.preventDefault();
        const dist = pinchDist(e.touches);
        const delta = (lastPinchDist - dist) / 240;
        lastPinchDist = dist;
        if (Math.abs(delta) > 0.001) {
          renderer.adjustZoom(delta);
        }
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) lastPinchDist = null;
    };

    host.addEventListener('wheel', onWheel, { passive: false });
    host.addEventListener('touchstart', onTouchStart, { passive: true });
    host.addEventListener('touchmove', onTouchMove, { passive: false });
    host.addEventListener('touchend', onTouchEnd, { passive: true });
    host.addEventListener('touchcancel', onTouchEnd, { passive: true });

    const buildInput = (): InputSnapshot => {
      const s = sim.getState();
      const i = input.current;
      const crouch = i.shiftHeld || i.crouchLatched;
      if (s.phase !== 'playing' || s.notebookOpen || s.controlsOpen) {
        return { up: false, down: false, left: false, right: false, crouch };
      }
      const k = i.keys;
      const t = i.touch;
      return {
        up: t.up || k.has('KeyW') || k.has('ArrowUp'),
        down: t.down || k.has('KeyS') || k.has('ArrowDown'),
        left: t.left || k.has('KeyA') || k.has('ArrowLeft'),
        right: t.right || k.has('KeyD') || k.has('ArrowRight'),
        crouch,
      };
    };

    let raf = 0;
    let last = performance.now();
    let lastUi = 0;
    let lastSig = '';
    let loggedStepError = false;
    let loggedRenderError = false;

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      try {
        sim.step(dt, buildInput());
      } catch (err) {
        if (!loggedStepError) console.error('[Meridian] simulation step failed', err);
        loggedStepError = true;
      }
      const s = sim.getState();
      if (renderer) {
        try {
          renderer.render(s, dt);
          if (s.phase === 'playing' && typeof renderer.getOffscreenThreats === 'function') {
            offscreenThreatsRef.current = renderer.getOffscreenThreats(s);
          } else {
            offscreenThreatsRef.current = [];
          }
        } catch (err) {
          if (!loggedRenderError) console.error('[Meridian] render failed', err);
          loggedRenderError = true;
        }
      }
      // Re-render the HUD at ~30 Hz, or immediately when a screen-level state flips.
      const sig = `${s.phase}|${s.notebookOpen}|${s.controlsOpen}|${s.activePuzzle?.interactableId ?? ''}|${s.player.floor}|${s.player.peekingPortalId ?? ''}|${s.player.aetherActive}`;
      if (sig !== lastSig || now - lastUi >= UI_INTERVAL_MS) {
        lastSig = sig;
        lastUi = now;
        forceRender();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    const onResize = () => renderer?.resize();
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(raf);
      host.removeEventListener('wheel', onWheel);
      host.removeEventListener('touchstart', onTouchStart);
      host.removeEventListener('touchmove', onTouchMove);
      host.removeEventListener('touchend', onTouchEnd);
      host.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
      try {
        renderer?.dispose();
      } catch (err) {
        console.error('[Meridian] renderer dispose failed', err);
      }
      while (host.firstChild) host.removeChild(host.firstChild);
      rendererRef.current = null;
      offscreenThreatsRef.current = [];
      if (window.__MERIDIAN_DEBUG__?.sim === sim) delete window.__MERIDIAN_DEBUG__;
    };
  }, [sim]);

  /* ---------------------------------------------------------------- */
  /* Keyboard                                                          */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const code = e.code;
      const s = sim.getState();
      const i = input.current;

      if (code in MOVE_CODES) i.keys.add(code);
      if (code === 'ShiftLeft' || code === 'ShiftRight') {
        if (!e.repeat && !i.shiftHeld) {
          i.shiftHeld = true;
          i.shiftDownAt = performance.now();
        }
      }

      // Global keys must not also "click" whatever button last had focus.
      const handled = (fn: () => void) => {
        e.preventDefault();
        if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
        fn();
        forceRender();
      };

      if (s.phase === 'puzzle') return; // The puzzle modal owns the keyboard.

      if (s.phase === 'title') {
        if ((code === 'Enter' || code === 'Space' || code === 'NumpadEnter') && !e.repeat) handled(begin);
        return;
      }
      if (s.phase === 'caught') {
        if ((code === 'Enter' || code === 'NumpadEnter' || code === 'Space') && !e.repeat) handled(retry);
        else if (code === 'KeyR' && !e.repeat) handled(restart);
        return;
      }
      if (s.phase === 'victory') {
        if ((code === 'Enter' || code === 'NumpadEnter') && !e.repeat) handled(restart);
        return;
      }

      if (code === 'Tab') {
        e.preventDefault();
        if (!e.repeat) handled(() => toggleNotebook());
        return;
      }
      if (code === 'KeyM' && !e.repeat) {
        handled(() => sim.toggleMute());
        return;
      }
      if (s.notebookOpen) {
        if (code === 'Escape') handled(() => toggleNotebook());
        else if (code === 'KeyH' && !e.repeat) handled(toggleControls);
        return;
      }
      if (s.controlsOpen) {
        if (code === 'Escape' || (code === 'KeyH' && !e.repeat)) handled(toggleControls);
        return;
      }
      if (e.repeat) {
        if (code === 'Space' || code === 'Enter') e.preventDefault();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      switch (code) {
        case 'KeyQ':
          handled(() => sim.rotateCamera(-1));
          break;
        case 'KeyE':
          handled(() => sim.rotateCamera(1));
          break;
        case 'KeyX':
          handled(() => sim.toggleAetherLens());
          break;
        case 'KeyF':
          handled(() => sim.togglePeek());
          break;
        case 'Space':
        case 'Enter':
        case 'NumpadEnter':
          handled(() => sim.interactOrTraverse());
          break;
        case 'KeyC':
          handled(() => sim.tossCoin());
          break;
        case 'KeyH':
          handled(toggleControls);
          break;
        case 'Escape':
          if (s.player.peekingPortalId) handled(() => sim.cancelPeek());
          else if (s.player.aetherActive) handled(() => sim.toggleAetherLens());
          break;
        default:
          if (code in MOVE_CODES) e.preventDefault();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const i = input.current;
      i.keys.delete(e.code);
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        if (i.shiftHeld && performance.now() - i.shiftDownAt < CROUCH_TAP_MS && sim.getState().phase === 'playing') {
          i.crouchLatched = !i.crouchLatched;
        }
        i.shiftHeld = false;
      }
    };

    const onBlur = () => {
      input.current.keys.clear();
      input.current.shiftHeld = false;
      input.current.touch = { up: false, down: false, left: false, right: false };
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [sim, begin, retry, restart, toggleNotebook, toggleControls]);

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  const state = sim.getState();
  const phase = state.phase;
  const inMission = phase === 'playing' || phase === 'paused' || phase === 'puzzle';

  return (
    <div
      className="app-root"
      onContextMenu={(e) => {
        e.preventDefault();
        if ((e.target as HTMLElement).closest('.scene-host')) tossCoinAt(e.clientX, e.clientY);
      }}
    >
      <div ref={canvasRef} className="scene-host" data-testid="scene" />
      {rendererError && <div className="scene-fallback">3D VIEW UNAVAILABLE — {rendererError}</div>}

      <div className="ui-layer">
        {phase === 'title' && <TitleScreen onBegin={begin} />}
        {inMission && <HUD state={state} actions={hudActions} offscreenThreats={offscreenThreatsRef.current} />}
        {state.notebookOpen && inMission && (
          <NotebookModal
            key={`nb-${notebookTab}`}
            state={state}
            initialTab={notebookTab}
            unreadAtOpen={unreadAtOpen}
            onClose={() => toggleNotebook()}
          />
        )}
        {state.controlsOpen && inMission && (
          <ControlsModal onClose={toggleControls} onOpenNotebook={() => toggleNotebook('dossier')} />
        )}
        <PuzzleModals
          state={state}
          onSubmit={(type, value) => {
            const res = sim.submitPuzzleSolution(type, value);
            forceRender();
            return res;
          }}
          onClose={() => {
            sim.closePuzzle();
            forceRender();
          }}
        />
        <OutcomeModal state={state} onRetry={retry} onRestart={restart} />
      </div>
    </div>
  );
}
