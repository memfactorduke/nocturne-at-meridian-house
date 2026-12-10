import {
  AETHER_DEPLETION_LOCKOUT_SEC,
  AETHER_MAX_DURATION_SEC,
  AETHER_RECHARGE_PER_SEC,
  COIN_NOISE_RADIUS,
  COIN_START_COUNT,
  COIN_TOSS_RANGE,
  CRYPTEX_SOLUTION,
  PLAYER_CREAK_NOISE_RADIUS,
  PLAYER_CROUCH_SPEED,
  PLAYER_RADIUS,
  PLAYER_RUN_NOISE_RADIUS,
  PLAYER_WALK_SPEED,
  TELESCOPE_SOLUTION_DEG,
  WORLD_DEPTH,
  WORLD_WIDTH,
} from './constants';
import { SoundEngine } from './audio';
import {
  checkObstacleCollision,
  clamp,
  dist2D,
  resolveMovement,
  rotateToward,
  stepEnemies,
} from './stealthAI';
import type { PortalTraversalRecord } from './stealthAI';
import {
  CLUES,
  FLOORS,
  INITIAL_ENEMIES,
  ITEMS,
  PLAYER_START,
  PORTALS,
  getFloor,
  getInteractableById,
  getInteractablesOnFloor,
  getLightLevelAt,
  getPortalById,
  getPortalsOnFloor,
  isCreakyAt,
} from './worldData';
import type {
  EnemyDef,
  EnemyState,
  FloorDef,
  FloorId,
  GameState,
  InputSnapshot,
  InteractableDef,
  PortalDef,
  SoundEvent,
  ToastMessage,
  Vec2,
} from '../types/game';

const PORTAL_INTERACT_RADIUS = 1.55;
const COIN_FLIGHT_DURATION_SEC = 0.42;

function floorCode(floorId: FloorId): string {
  if (floorId === 0) return 'B1';
  if (floorId === 4) return 'ROOF';
  return `${floorId}F`;
}

function buildInitialEnemies(): EnemyState[] {
  return INITIAL_ENEMIES.map((def: EnemyDef) => {
    const startPos = def.waypoints[0] ?? { x: 12, z: 9 };
    const secondPos = def.waypoints[1] ?? startPos;
    const computedFacing =
      def.initialFacingRad !== undefined
        ? def.initialFacingRad
        : def.waypoints.length > 1
          ? Math.atan2(secondPos.z - startPos.z, secondPos.x - startPos.x)
          : 0;

    return {
      id: def.id,
      name: def.name,
      archetype: def.archetype,
      floor: def.floor,
      pos: { x: startPos.x, z: startPos.z },
      facingRad: computedFacing,
      suspicion: 0,
      alertStage: 'unaware',
      behavior: 'patrol',
      vigilanceTimer: 0,
      targetPos: null,
      waypointIndex: def.waypoints.length > 1 ? 1 : 0,
      pauseTimer: 0,
      sweepTimer: 0,
      sweepOriginFacing: computedFacing,
      commsCooldown: 0,
      lastStimulus: null,
      lastCommsFrom: null,
      bark: null,
      waypoints: def.waypoints.map((w) => ({ x: w.x, z: w.z })),
      pauseSec: def.pauseSec,
      walkPhase: 0,
    };
  });
}

function buildFloorRecord(): Record<FloorId, FloorDef> {
  return {
    0: getFloor(0),
    1: getFloor(1),
    2: getFloor(2),
    3: getFloor(3),
    4: getFloor(4),
  };
}

export function createInitialGameState(): GameState {
  const startFloor = PLAYER_START.floor;
  const startPos = { x: PLAYER_START.pos.x, z: PLAYER_START.pos.z };
  const startFacing =
    'facingRad' in PLAYER_START && typeof PLAYER_START.facingRad === 'number'
      ? PLAYER_START.facingRad
      : -Math.PI / 4;

  const hasStartingTelegram = CLUES.some((c) => c.id === 'torn_telegram');

  return {
    phase: 'title',
    cameraQuarterTurn: 0,
    activePuzzle: null,
    player: {
      floor: startFloor,
      pos: { ...startPos },
      facingRad: startFacing,
      velocity: { x: 0, z: 0 },
      crouching: false,
      moving: false,
      lightLevel: getLightLevelAt(startFloor, startPos, 0),
      noiseLevel: 0,
      onCreakyFloor: isCreakyAt(startFloor, startPos),
      coins: COIN_START_COUNT,
      aetherCharge: 1.0,
      aetherActive: false,
      aetherLockout: 0,
      peekingPortalId: null,
      peekTargetFloor: null,
      peekTargetPos: null,
      visitedFloors: [startFloor],
      inventory: ITEMS.torn_telegram ? ['torn_telegram'] : [],
      discoveredClues: hasStartingTelegram ? ['torn_telegram'] : [],
      unreadClues: 0,
      flags: {},
      usedInteractables: [],
      walkPhase: 0,
      respawnGraceSec: 0,
    },
    enemies: buildInitialEnemies(),
    commsPulses: [],
    soundEvents: [],
    coins: [],
    toasts: [],
    activePrompt: null,
    tutorialText:
      'WASD Move · Shift Crouch · Q/E Rotate 90° · X Aether X-Ray · F Peek Portal · C Coin · Space Interact',
    checkpointFloor: startFloor,
    checkpointPos: { ...startPos },
    captureReport: null,
    stats: {
      elapsedSec: 0,
      curiousTriggered: 0,
      alarmsTriggered: 0,
      commsRelaysCompleted: 0,
      radioSabotaged: false,
      peeksUsed: 0,
      aetherUses: 0,
      coinsTossed: 0,
    },
    clockTimeSec: 0,
    muted: false,
    notebookOpen: false,
    controlsOpen: false,
  };
}

export class GameSimulation {
  private state: GameState;
  private listeners = new Set<(state: GameState) => void>();
  private audio: SoundEngine;
  private floors: Record<FloorId, FloorDef>;
  private pendingSounds: SoundEvent[] = [];
  private puzzleClankQueued = false;
  private lastPortalTraversal: PortalTraversalRecord | null = null;
  private footstepTimer = 0.12;
  private idCounter = 1;

  constructor(audio?: SoundEngine) {
    this.audio = audio ?? new SoundEngine();
    this.floors = buildFloorRecord();
    this.state = createInitialGameState();
    this.updateActivePrompt();
  }

  private nextId = (prefix: string): string => {
    const id = `${prefix}_${this.idCounter}`;
    this.idCounter += 1;
    return id;
  };

  public getState(): GameState {
    return this.state;
  }

  public subscribe(listener: (state: GameState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    // Provide fresh top-level snapshot reference so React hooks detect updates cleanly
    const snapshot: GameState = { ...this.state };
    this.state = snapshot;
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private pushToast(
    title: string,
    body: string,
    tone: ToastMessage['tone'],
    ttl = 4.6
  ): void {
    this.state.toasts.push({
      id: this.nextId('toast'),
      title,
      body,
      tone,
      ttl,
    });
    if (this.state.toasts.length > 4) {
      this.state.toasts.splice(0, this.state.toasts.length - 4);
    }
  }

  private emitSound(
    floor: FloorId,
    pos: Vec2,
    maxRadius: number,
    kind: SoundEvent['kind'],
    duration = 0.9
  ): void {
    const evt: SoundEvent = {
      id: this.nextId('snd'),
      floor,
      pos: { x: pos.x, z: pos.z },
      maxRadius,
      kind,
      age: 0,
      duration,
    };
    this.state.soundEvents.push(evt);
    this.pendingSounds.push(evt);
  }

  public startGame(): void {
    this.audio.unlock();
    if (this.state.phase === 'title') {
      this.state.phase = 'playing';
      this.pushToast(
        'Meridian House · 12:15 AM',
        'Inspect the courtyard and press [Tab] to review your torn telegram.',
        'system',
        5.5
      );
      this.updateActivePrompt();
      this.emit();
    }
  }

  public setPhase(phase: GameState['phase']): void {
    this.state.phase = phase;
    this.emit();
  }

  public rotateCamera(delta: 1 | -1): void {
    const next = (((this.state.cameraQuarterTurn + delta) % 4) + 4) % 4;
    this.state.cameraQuarterTurn = next as 0 | 1 | 2 | 3;
    this.state.tutorialText = null;
    this.audio.playRotateCamera();
    this.emit();
  }

  public toggleAetherLens(): void {
    const { player } = this.state;
    if (player.aetherActive) {
      player.aetherActive = false;
      this.audio.playAetherToggle(false);
      this.emit();
      return;
    }

    if (this.state.phase !== 'playing') return;

    if (player.aetherLockout > 0 || player.aetherCharge < 0.08) {
      this.pushToast(
        'Aether Capacitor Cooling',
        'Allow the prism coil to recharge before activating X-Ray again.',
        'warning',
        3.0
      );
      this.emit();
      return;
    }

    if (player.peekingPortalId !== null) {
      this.clearPeekState(false);
    }

    player.aetherActive = true;
    this.state.stats.aetherUses += 1;
    this.audio.playAetherToggle(true);
    this.emit();
  }

  private clearPeekState(playSound: boolean): void {
    const { player } = this.state;
    if (player.peekingPortalId === null) return;
    player.peekingPortalId = null;
    player.peekTargetFloor = null;
    player.peekTargetPos = null;
    if (playSound) {
      this.audio.playPeek(false);
    }
  }

  public cancelPeek(): void {
    if (this.state.player.peekingPortalId === null) return;
    this.clearPeekState(true);
    this.updateActivePrompt();
    this.emit();
  }

  public togglePeek(): void {
    if (this.state.phase !== 'playing') return;
    const { player } = this.state;

    if (player.peekingPortalId !== null) {
      this.clearPeekState(true);
      this.updateActivePrompt();
      this.emit();
      return;
    }

    const portalInfo = this.findNearestPortalOnCurrentFloor();
    if (!portalInfo || portalInfo.portal.isEscape) return;

    if (player.aetherActive) {
      player.aetherActive = false;
    }

    player.peekingPortalId = portalInfo.portal.id;
    player.peekTargetFloor = portalInfo.targetFloor;
    player.peekTargetPos = { ...portalInfo.targetPos };
    this.state.stats.peeksUsed += 1;
    this.audio.playPeek(true);
    this.updateActivePrompt();
    this.emit();
  }

  private resolvePortalEndpoints(
    portal: PortalDef,
    currentFloor: FloorId
  ): {
    entryPos: Vec2;
    targetFloor: FloorId;
    targetPos: Vec2;
  } | null {
    if (portal.fromFloor === currentFloor) {
      return {
        entryPos: portal.fromPos,
        targetFloor: portal.toFloor,
        targetPos: portal.toPos,
      };
    }
    if (portal.bidirectional && portal.toFloor === currentFloor) {
      return {
        entryPos: portal.toPos,
        targetFloor: portal.fromFloor,
        targetPos: portal.fromPos,
      };
    }
    return null;
  }

  private findNearestPortalOnCurrentFloor(): {
    portal: PortalDef;
    dist: number;
    entryPos: Vec2;
    targetFloor: FloorId;
    targetPos: Vec2;
  } | null {
    const { player } = this.state;
    const floorPortals = getPortalsOnFloor(player.floor);
    let best: {
      portal: PortalDef;
      dist: number;
      entryPos: Vec2;
      targetFloor: FloorId;
      targetPos: Vec2;
    } | null = null;

    for (let i = 0; i < floorPortals.length; i++) {
      const portal = floorPortals[i];
      const ep = this.resolvePortalEndpoints(portal, player.floor);
      if (!ep) continue;
      const d = dist2D(player.pos, ep.entryPos);
      if (d <= PORTAL_INTERACT_RADIUS && (!best || d < best.dist)) {
        best = {
          portal,
          dist: d,
          entryPos: ep.entryPos,
          targetFloor: ep.targetFloor,
          targetPos: ep.targetPos,
        };
      }
    }
    return best;
  }

  private findNearestInteractableOnCurrentFloor(): {
    inter: InteractableDef;
    dist: number;
  } | null {
    const { player } = this.state;
    const interactables = getInteractablesOnFloor(player.floor);
    let best: { inter: InteractableDef; dist: number } | null = null;

    for (let i = 0; i < interactables.length; i++) {
      const inter = interactables[i];
      if (player.usedInteractables.includes(inter.id)) continue;
      if (inter.puzzleType === 'cryptex' && player.flags.safe_opened) continue;
      if (inter.puzzleType === 'telescope' && player.flags.astrolabe_unlocked) continue;

      const effectiveRadius = Math.max(inter.radius, 1.35);
      const d = dist2D(player.pos, inter.pos);
      if (d <= effectiveRadius && (!best || d < best.dist)) {
        best = { inter, dist: d };
      }
    }
    return best;
  }

  private updateActivePrompt(): void {
    const { player } = this.state;

    // While actively peeking a portal, keep that portal prompt pinned for direct commit/cancel
    if (player.peekingPortalId !== null) {
      const peekPortal = getPortalById(player.peekingPortalId);
      if (peekPortal) {
        const ep = this.resolvePortalEndpoints(peekPortal, player.floor);
        if (ep) {
          const locked = Boolean(
            peekPortal.lockedByFlag && !player.flags[peekPortal.lockedByFlag]
          );
          const targetDef = getFloor(ep.targetFloor);
          this.state.activePrompt = {
            kind: 'portal',
            id: peekPortal.id,
            title: peekPortal.name,
            subtitle: `Peeking ${targetDef.code} · ${targetDef.name}`,
            primaryAction: locked
              ? 'Passage Locked'
              : `Commit & Traverse to ${targetDef.code}`,
            primaryKey: 'Space',
            secondaryAction: 'Stop Peeking',
            secondaryKey: 'F',
            locked,
            lockedReason: locked
              ? peekPortal.lockedMessage ?? 'Requires mechanism activation.'
              : undefined,
            targetFloor: ep.targetFloor,
          };
          return;
        }
      }
    }

    const nearPortal = this.findNearestPortalOnCurrentFloor();
    const nearInter = this.findNearestInteractableOnCurrentFloor();

    if (!nearPortal && !nearInter) {
      this.state.activePrompt = null;
      return;
    }

    // Prefer whichever is closer (with tiny tie-break favoring unused interactables)
    const chooseInteractable =
      nearInter !== null &&
      (nearPortal === null || nearInter.dist <= nearPortal.dist + 0.15);

    if (chooseInteractable && nearInter) {
      const inter = nearInter.inter;
      const missingItem =
        inter.requiresItem && !player.inventory.includes(inter.requiresItem);
      const missingFlag =
        inter.requiresFlag && !player.flags[inter.requiresFlag];
      const locked = Boolean(missingItem || missingFlag);

      const actionByKind: Record<InteractableDef['kind'], string> = {
        clue:
          inter.clueId && player.discoveredClues.includes(inter.clueId)
            ? 'Re-read Clue'
            : 'Inspect Clue',
        item: 'Take Item',
        valve: 'Turn Brass Valve',
        breaker: 'Sabotage Relay Breaker',
        safe: 'Open Brass Cryptex',
        clockwork: 'Wind Clockwork Mechanism',
        telescope: 'Align Great Telescope',
        door_latch: 'Unlatch Side Door',
        coin_stash: 'Collect Brass Coins',
      };

      this.state.activePrompt = {
        kind: 'interactable',
        id: inter.id,
        title: inter.label,
        subtitle:
          inter.noiseRadius && inter.noiseRadius > 0
            ? `Caution: Emits sound (${inter.noiseRadius.toFixed(1)}m radius)`
            : undefined,
        primaryAction: locked ? 'Locked' : actionByKind[inter.kind],
        primaryKey: 'Space',
        locked,
        lockedReason: locked
          ? inter.missingRequirementText ?? 'Requirement not yet met.'
          : undefined,
      };
      return;
    }

    if (nearPortal) {
      const { portal, targetFloor } = nearPortal;
      const locked = Boolean(
        portal.lockedByFlag && !player.flags[portal.lockedByFlag]
      );
      const targetDef = getFloor(targetFloor);

      this.state.activePrompt = {
        kind: 'portal',
        id: portal.id,
        title: portal.name,
        subtitle: portal.isEscape
          ? 'Extraction Point'
          : `Leads to ${targetDef.code} · ${targetDef.name}`,
        primaryAction: locked
          ? 'Locked'
          : portal.isEscape
            ? 'Escape Meridian House'
            : `Traverse to ${targetDef.code}`,
        primaryKey: 'Space',
        secondaryAction: portal.isEscape
          ? undefined
          : `Peek ${targetDef.code}`,
        secondaryKey: portal.isEscape ? undefined : 'F',
        locked,
        lockedReason: locked
          ? portal.lockedMessage ?? 'Passage is locked.'
          : undefined,
        targetFloor: portal.isEscape ? undefined : targetFloor,
      };
    }
  }

  private discoverClue(clueId: string): void {
    const clue = CLUES.find((c) => c.id === clueId);
    if (!clue) return;
    const { player } = this.state;
    const isNew = !player.discoveredClues.includes(clueId);
    if (isNew) {
      player.discoveredClues.push(clueId);
      player.unreadClues += 1;
      this.audio.playClueFound();
    }
    this.pushToast(
      isNew ? `Clue Logged: ${clue.title}` : clue.title,
      clue.excerpt,
      'clue',
      6.0
    );
  }

  private grantItem(itemId: string): void {
    const { player } = this.state;
    if (!player.inventory.includes(itemId)) {
      player.inventory.push(itemId);
    }
    const itemDef = ITEMS[itemId];
    if (itemDef) {
      this.pushToast(
        `Acquired: ${itemDef.name}`,
        itemDef.description,
        'clue',
        5.2
      );
    }
  }

  public interactOrTraverse(): void {
    if (this.state.phase !== 'playing') return;
    this.updateActivePrompt();
    const prompt = this.state.activePrompt;
    if (!prompt) return;

    const { player } = this.state;

    if (prompt.kind === 'portal') {
      const portal = getPortalById(prompt.id);
      if (!portal) return;

      if (portal.lockedByFlag && !player.flags[portal.lockedByFlag]) {
        this.pushToast(
          portal.name,
          portal.lockedMessage ?? 'This passage is currently locked.',
          'warning',
          4.0
        );
        this.emit();
        return;
      }

      if (portal.isEscape) {
        this.clearPeekState(false);
        player.aetherActive = false;
        this.state.phase = 'victory';
        this.audio.playVictory();
        this.pushToast(
          'Escaped Meridian House!',
          'The Meridian Ledger is safe — the Harbor Syndicate is finished.',
          'clue',
          6.0
        );
        this.emit();
        return;
      }

      const ep = this.resolvePortalEndpoints(portal, player.floor);
      if (!ep) return;

      const prevFloor = player.floor;
      this.lastPortalTraversal = {
        portalId: portal.id,
        fromFloor: prevFloor,
        toFloor: ep.targetFloor,
        fromPos: { x: ep.entryPos.x, z: ep.entryPos.z },
        toPos: { x: ep.targetPos.x, z: ep.targetPos.z },
        timeSec: this.state.clockTimeSec,
      };

      this.clearPeekState(false);
      this.state.tutorialText = null;
      player.floor = ep.targetFloor;
      player.pos = { x: ep.targetPos.x, z: ep.targetPos.z };
      player.velocity = { x: 0, z: 0 };
      player.moving = false;
      player.lightLevel = getLightLevelAt(
        player.floor,
        player.pos,
        this.state.clockTimeSec
      );
      player.onCreakyFloor = isCreakyAt(player.floor, player.pos);

      this.state.checkpointFloor = ep.targetFloor;
      this.state.checkpointPos = { x: ep.targetPos.x, z: ep.targetPos.z };

      if (!player.visitedFloors.includes(ep.targetFloor)) {
        player.visitedFloors.push(ep.targetFloor);
      }

      const destDef = getFloor(ep.targetFloor);
      this.audio.playPortalTraverse();
      this.pushToast(
        `${destDef.code} · ${destDef.name}`,
        destDef.subtitle,
        'system',
        4.2
      );
      this.updateActivePrompt();
      this.emit();
      return;
    }

    // Handle Interactable
    const inter = getInteractableById(prompt.id);
    if (!inter) return;

    if (inter.requiresItem && !player.inventory.includes(inter.requiresItem)) {
      this.pushToast(
        inter.label,
        inter.missingRequirementText ?? 'You are missing a required item.',
        'warning',
        4.2
      );
      this.emit();
      return;
    }

    if (inter.requiresFlag && !player.flags[inter.requiresFlag]) {
      this.pushToast(
        inter.label,
        inter.missingRequirementText ?? 'A prerequisite mechanism is still sealed.',
        'warning',
        4.2
      );
      this.emit();
      return;
    }

    if (inter.puzzleType === 'cryptex') {
      if (player.flags.safe_opened) return;
      this.clearPeekState(false);
      this.puzzleClankQueued = false;
      this.state.activePuzzle = { type: 'cryptex', interactableId: inter.id };
      this.state.phase = 'puzzle';
      this.emit();
      return;
    }

    if (inter.puzzleType === 'telescope') {
      if (player.flags.astrolabe_unlocked) return;
      this.clearPeekState(false);
      this.puzzleClankQueued = false;
      this.state.activePuzzle = { type: 'telescope', interactableId: inter.id };
      this.state.phase = 'puzzle';
      this.emit();
      return;
    }

    if (inter.clueId) {
      this.discoverClue(inter.clueId);
    }

    if (inter.itemId) {
      this.grantItem(inter.itemId);
      if (!inter.clueId) {
        this.audio.playClueFound();
      }
    }

    if (inter.kind === 'coin_stash') {
      player.coins += 3;
      this.audio.playCoinLand();
      this.pushToast(
        'Brass Coin Pouch',
        'Collected +3 decoy coins.',
        'system',
        3.6
      );
    }

    if (inter.setsFlag) {
      player.flags[inter.setsFlag] = true;

      if (inter.setsFlag === 'radio_sabotaged') {
        this.state.stats.radioSabotaged = true;
        // Sever any in-flight cross-floor radio pulses immediately
        for (const p of this.state.commsPulses) {
          if (p.fromFloor !== p.toFloor && !p.delivered) {
            p.cancelled = true;
          }
        }
        this.audio.playMechanical('breaker');
        this.pushToast(
          'Telegraph Relay Severed!',
          'Cross-floor Signal Officer radio relays are now offline.',
          'sabotage',
          5.6
        );
      } else if (inter.kind === 'valve') {
        this.audio.playMechanical('valve');
        this.pushToast(
          'Steam Pressure Restored',
          'Boiler hydraulics are pressurized — freight lift and roof dome hydraulics are live.',
          'system',
          5.0
        );
      } else if (inter.kind === 'clockwork') {
        this.audio.playMechanical('gong');
        this.pushToast(
          'Belfry Mechanism Engaged!',
          'The Skylight Hatch to the Roof Observatory is unsealed — watch out, the bell echoed!',
          'warning',
          5.6
        );
      } else if (inter.kind === 'door_latch') {
        this.audio.playMechanical('unlock');
        this.pushToast(
          'Conservatory Door Unlatched',
          'Shortcut passage opened.',
          'system',
          4.0
        );
      } else if (inter.setsFlag === 'has_ledger') {
        this.audio.playClueFound();
        this.pushToast(
          'Meridian Ledger Recovered!',
          'Descend and escape via the B1 Smuggler’s Skiff or the 1F Outer Gate!',
          'clue',
          6.5
        );
      } else {
        this.audio.playMechanical('unlock');
      }
    }

    if (inter.noiseRadius && inter.noiseRadius > 0) {
      this.emitSound(
        inter.floor,
        inter.pos,
        inter.noiseRadius,
        inter.kind === 'clockwork' ? 'gong' : 'mechanical',
        1.25
      );
    }

    if (inter.kind !== 'clue' && inter.oneShot !== false) {
      if (!player.usedInteractables.includes(inter.id)) {
        player.usedInteractables.push(inter.id);
      }
    }

    this.updateActivePrompt();
    this.emit();
  }

  public submitPuzzleSolution(
    type: 'cryptex' | 'telescope',
    value: string | number
  ): { solved: boolean; feedback: string } {
    const { player } = this.state;

    if (type === 'cryptex') {
      const normalized = String(value).replace(/\s+/g, '');
      if (normalized === CRYPTEX_SOLUTION) {
        player.flags.safe_opened = true;
        this.grantItem('escapement_gear');
        if (CLUES.some((c) => c.id === 'burned_blueprint')) {
          this.discoverClue('burned_blueprint');
        }
        if (
          this.state.activePuzzle &&
          !player.usedInteractables.includes(this.state.activePuzzle.interactableId)
        ) {
          player.usedInteractables.push(this.state.activePuzzle.interactableId);
        }
        this.state.activePuzzle = null;
        this.puzzleClankQueued = false;
        this.state.phase = 'playing';
        this.audio.playMechanical('unlock');
        this.updateActivePrompt();
        this.emit();
        return {
          solved: true,
          feedback:
            'Tumblers aligned (7-3-9)! Recovered the Brass Escapement Gear and Half-Burned Blueprint.',
        };
      }
      if (!this.puzzleClankQueued) {
        this.puzzleClankQueued = true;
        this.emitSound(player.floor, player.pos, 6.2, 'mechanical', 1.15);
      }
      this.audio.playMechanical('breaker');
      this.emit();
      return {
        solved: false,
        feedback:
          'The brass tumblers jam with a loud clank! Nearby patrols may have heard that.',
      };
    }

    // Telescope azimuth puzzle
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
      return {
        solved: false,
        feedback: 'Enter a valid compass bearing in degrees.',
      };
    }
    const deg = ((numeric % 360) + 360) % 360;
    const rawDiff = Math.abs(deg - TELESCOPE_SOLUTION_DEG);
    const angularDiff = Math.min(rawDiff, 360 - rawDiff);

    if (angularDiff <= 5) {
      player.flags.astrolabe_unlocked = true;
      if (
        this.state.activePuzzle &&
        !player.usedInteractables.includes(this.state.activePuzzle.interactableId)
      ) {
        player.usedInteractables.push(this.state.activePuzzle.interactableId);
      }
      this.state.activePuzzle = null;
      this.puzzleClankQueued = false;
      this.state.phase = 'playing';
      this.audio.playMechanical('unlock');
      this.pushToast(
        'Great Telescope Aligned (240°)',
        'Starlight converged on the Meridian Astrolabe Pedestal — its vault core is open!',
        'clue',
        5.5
      );
      this.updateActivePrompt();
      this.emit();
      return {
        solved: true,
        feedback: 'Bearing 240° locked! The Astrolabe Core has unsealed.',
      };
    }

    if (!this.puzzleClankQueued) {
      this.puzzleClankQueued = true;
      this.emitSound(player.floor, player.pos, 6.2, 'mechanical', 1.15);
    }
    this.audio.playMechanical('breaker');
    this.emit();
    return {
      solved: false,
      feedback:
        'The azimuth gears grind with a loud clank — the prism stays dark.',
    };
  }

  public closePuzzle(): void {
    this.state.activePuzzle = null;
    this.puzzleClankQueued = false;
    if (this.state.phase === 'puzzle') {
      this.state.phase = 'playing';
    }
    this.emit();
  }

  public tossCoin(targetWorldPos?: Vec2): void {
    if (this.state.phase !== 'playing') return;
    const { player } = this.state;

    if (player.coins <= 0) {
      this.pushToast(
        'No Coins Remaining',
        'Find a coin pouch in the Foyer to replenish decoys.',
        'warning',
        3.2
      );
      this.emit();
      return;
    }

    this.clearPeekState(false);

    let dx: number;
    let dz: number;
    if (targetWorldPos) {
      dx = targetWorldPos.x - player.pos.x;
      dz = targetWorldPos.z - player.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.4) {
        dx = Math.cos(player.facingRad) * 2.5;
        dz = Math.sin(player.facingRad) * 2.5;
      } else if (d > COIN_TOSS_RANGE) {
        dx = (dx / d) * COIN_TOSS_RANGE;
        dz = (dz / d) * COIN_TOSS_RANGE;
      }
    } else {
      dx = Math.cos(player.facingRad) * COIN_TOSS_RANGE;
      dz = Math.sin(player.facingRad) * COIN_TOSS_RANGE;
    }

    const floor = this.floors[player.floor];
    let endPos: Vec2 = {
      x: clamp(player.pos.x + dx, 0.85, WORLD_WIDTH - 0.85),
      z: clamp(player.pos.z + dz, 0.85, WORLD_DEPTH - 0.85),
    };

    // Walk back toward player if landing inside a solid obstacle
    if (checkObstacleCollision(floor, endPos, 0.25)) {
      for (let step = 0.9; step >= 0.15; step -= 0.1) {
        const cand: Vec2 = {
          x: clamp(player.pos.x + dx * step, 0.85, WORLD_WIDTH - 0.85),
          z: clamp(player.pos.z + dz * step, 0.85, WORLD_DEPTH - 0.85),
        };
        if (!checkObstacleCollision(floor, cand, 0.25)) {
          endPos = cand;
          break;
        }
      }
    }

    player.coins -= 1;
    player.facingRad = Math.atan2(
      endPos.z - player.pos.z,
      endPos.x - player.pos.x
    );
    this.state.stats.coinsTossed += 1;

    this.state.coins.push({
      id: this.nextId('coin'),
      floor: player.floor,
      startPos: { x: player.pos.x, z: player.pos.z },
      endPos,
      progress: 0,
      landed: false,
    });

    this.audio.playCoinToss();
    this.emit();
  }

  public toggleNotebook(): void {
    this.state.notebookOpen = !this.state.notebookOpen;
    if (this.state.notebookOpen) {
      this.state.player.unreadClues = 0;
      this.state.controlsOpen = false;
    }
    this.emit();
  }

  public toggleControls(): void {
    this.state.controlsOpen = !this.state.controlsOpen;
    if (this.state.controlsOpen) {
      this.state.notebookOpen = false;
    }
    this.emit();
  }

  public toggleMute(): void {
    this.state.muted = !this.state.muted;
    this.audio.setMuted(this.state.muted);
    this.emit();
  }

  public retryCheckpoint(): void {
    const { player, checkpointFloor, checkpointPos } = this.state;

    player.floor = checkpointFloor;
    player.pos = { x: checkpointPos.x, z: checkpointPos.z };
    player.velocity = { x: 0, z: 0 };
    player.moving = false;
    player.noiseLevel = 0;
    player.aetherActive = false;
    player.aetherCharge = 1.0;
    player.aetherLockout = 0;
    player.peekingPortalId = null;
    player.peekTargetFloor = null;
    player.peekTargetPos = null;
    player.lightLevel = getLightLevelAt(
      checkpointFloor,
      checkpointPos,
      this.state.clockTimeSec
    );
    player.onCreakyFloor = isCreakyAt(checkpointFloor, checkpointPos);
    player.respawnGraceSec = 2.5;

    this.state.enemies = buildInitialEnemies();
    this.state.commsPulses = [];
    this.state.soundEvents = [];
    this.state.coins = [];
    this.state.captureReport = null;
    this.state.activePuzzle = null;
    this.state.phase = 'playing';
    this.pendingSounds = [];
    this.puzzleClankQueued = false;
    this.lastPortalTraversal = null;
    this.footstepTimer = 0.15;

    const fl = getFloor(checkpointFloor);
    this.pushToast(
      `Checkpoint Restored (${fl.code})`,
      'Your clues, satchel items, and unlocked mechanisms remain intact.',
      'system',
      4.2
    );
    this.updateActivePrompt();
    this.emit();
  }

  public restartFull(): void {
    const wasMuted = this.state.muted;
    this.state = createInitialGameState();
    this.state.muted = wasMuted;
    this.state.phase = 'playing';
    this.pendingSounds = [];
    this.puzzleClankQueued = false;
    this.lastPortalTraversal = null;
    this.footstepTimer = 0.12;
    this.pushToast(
      'New Infiltration Started',
      'Meridian House awaits. Trust the shadows and your notebook.',
      'system',
      4.5
    );
    this.updateActivePrompt();
    this.emit();
  }

  public step(dtSec: number, input: InputSnapshot): void {
    const dt = clamp(dtSec, 0, 0.1);
    if (dt <= 0) return;

    this.state.clockTimeSec += dt;
    this.audio.updateAmbience(
      this.state.player.floor,
      this.state.player.aetherActive,
      this.state.phase === 'playing'
    );

    if (this.state.phase !== 'playing') {
      return;
    }

    const { player } = this.state;
    this.state.stats.elapsedSec += dt;

    if ((player.respawnGraceSec ?? 0) > 0) {
      player.respawnGraceSec = Math.max(0, (player.respawnGraceSec ?? 0) - dt);
    }

    // 1. Aether Lens (X-Ray) Capacitor Drain, Lockout & Recharge
    if (player.aetherActive) {
      player.aetherCharge = Math.max(
        0,
        player.aetherCharge - dt / AETHER_MAX_DURATION_SEC
      );
      if (player.aetherCharge <= 0) {
        player.aetherActive = false;
        player.aetherLockout = AETHER_DEPLETION_LOCKOUT_SEC;
        this.audio.playAetherToggle(false);
        this.pushToast(
          'Aether Lens Depleted',
          'Prism coil overheated — recharging shortly.',
          'warning',
          3.2
        );
      }
    } else if (player.aetherLockout > 0) {
      player.aetherLockout = Math.max(0, player.aetherLockout - dt);
    } else if (player.aetherCharge < 1.0) {
      player.aetherCharge = Math.min(
        1.0,
        player.aetherCharge + AETHER_RECHARGE_PER_SEC * dt
      );
    }

    // 2. Camera-Relative 2D Movement
    const moveUp = (input.up ? 1 : 0) - (input.down ? 1 : 0);
    const moveRight = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    player.crouching = input.crouch;

    const floor = this.floors[player.floor];

    if (moveUp !== 0 || moveRight !== 0) {
      if (player.peekingPortalId !== null) {
        this.clearPeekState(true);
      }

      const azimuth =
        Math.PI / 4 + this.state.cameraQuarterTurn * (Math.PI / 2);
      const fwdX = -Math.cos(azimuth);
      const fwdZ = -Math.sin(azimuth);
      const rightX = Math.sin(azimuth);
      const rightZ = -Math.cos(azimuth);

      let wx = fwdX * moveUp + rightX * moveRight;
      let wz = fwdZ * moveUp + rightZ * moveRight;
      const len = Math.hypot(wx, wz) || 1;
      wx /= len;
      wz /= len;

      const speed = player.crouching ? PLAYER_CROUCH_SPEED : PLAYER_WALK_SPEED;
      const nextPos = resolveMovement(
        floor,
        player.pos,
        { x: wx * speed * dt, z: wz * speed * dt },
        PLAYER_RADIUS
      );

      const movedDist = dist2D(player.pos, nextPos);
      player.velocity = {
        x: (nextPos.x - player.pos.x) / dt,
        z: (nextPos.z - player.pos.z) / dt,
      };
      player.pos = nextPos;
      player.moving = movedDist > 1e-4;
      player.facingRad = rotateToward(
        player.facingRad,
        Math.atan2(wz, wx),
        14 * dt
      );
      player.walkPhase += movedDist * (player.crouching ? 2.2 : 3.2);

      if (
        this.state.tutorialText !== null &&
        (player.floor !== PLAYER_START.floor ||
          dist2D(player.pos, PLAYER_START.pos) > 2.2)
      ) {
        this.state.tutorialText = null;
      }
    } else {
      player.velocity = { x: 0, z: 0 };
      player.moving = false;
    }

    // 3. Player Light, Creaky Floor & Footstep Acoustics
    player.lightLevel = getLightLevelAt(
      player.floor,
      player.pos,
      this.state.clockTimeSec
    );
    player.onCreakyFloor = isCreakyAt(player.floor, player.pos);

    if (player.moving) {
      player.noiseLevel = player.crouching
        ? 0.14
        : player.onCreakyFloor
          ? 1.0
          : 0.62;

      this.footstepTimer -= dt;
      if (this.footstepTimer <= 0) {
        this.footstepTimer = player.crouching ? 0.56 : 0.38;
        this.audio.playFootstep(player.crouching, player.onCreakyFloor);
        if (!player.crouching) {
          if (player.onCreakyFloor) {
            this.emitSound(
              player.floor,
              player.pos,
              PLAYER_CREAK_NOISE_RADIUS,
              'creak',
              0.95
            );
          } else {
            this.emitSound(
              player.floor,
              player.pos,
              PLAYER_RUN_NOISE_RADIUS,
              'footstep',
              0.75
            );
          }
        }
      }
    } else {
      player.noiseLevel = Math.max(0, player.noiseLevel - dt * 2.8);
      this.footstepTimer = Math.min(this.footstepTimer, 0.12);
    }

    // 4. Advance Tossed Coins
    for (let i = this.state.coins.length - 1; i >= 0; i--) {
      const coin = this.state.coins[i];
      coin.progress += dt / COIN_FLIGHT_DURATION_SEC;
      if (!coin.landed && coin.progress >= 1.0) {
        coin.landed = true;
        this.audio.playCoinLand();
        this.emitSound(
          coin.floor,
          coin.endPos,
          COIN_NOISE_RADIUS,
          'coin',
          1.15
        );
      }
      if (coin.progress >= 1.65) {
        this.state.coins.splice(i, 1);
      }
    }

    // 5. Age Visual Sound Ripples & Toasts
    for (let i = this.state.soundEvents.length - 1; i >= 0; i--) {
      const s = this.state.soundEvents[i];
      s.age += dt;
      if (s.age >= s.duration) {
        this.state.soundEvents.splice(i, 1);
      }
    }

    for (let i = this.state.toasts.length - 1; i >= 0; i--) {
      this.state.toasts[i].ttl -= dt;
      if (this.state.toasts[i].ttl <= 0) {
        this.state.toasts.splice(i, 1);
      }
    }

    // 6. Step Enemy Stealth AI & Coordination
    const newSounds = this.pendingSounds;
    this.pendingSounds = [];

    const aiResult = stepEnemies({
      dt,
      enemies: this.state.enemies,
      commsPulses: this.state.commsPulses,
      newSounds,
      player,
      floors: this.floors,
      portals: PORTALS,
      clockTimeSec: this.state.clockTimeSec,
      stats: this.state.stats,
      totalClues: CLUES.length,
      lastPortalTraversal: this.lastPortalTraversal,
      nextId: this.nextId,
      onToast: (title, body, tone) => this.pushToast(title, body, tone, 4.4),
      onSoundEffect: (effect) => {
        if (effect.type === 'suspicion') {
          this.audio.playSuspicion(effect.stage);
        } else {
          this.audio.playCommsPulse(effect.channel);
        }
      },
    });

    if (aiResult.captureReport) {
      this.state.captureReport = aiResult.captureReport;
      this.state.phase = 'caught';
      player.aetherActive = false;
      this.clearPeekState(false);
      this.audio.playCaught();
      this.emit();
      return;
    }

    // 7. Refresh Context Prompt & Notify UI
    this.updateActivePrompt();
    this.emit();
  }
}

export { FLOORS, floorCode };
