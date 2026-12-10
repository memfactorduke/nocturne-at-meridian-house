export type FloorId = 0 | 1 | 2 | 3 | 4;

export interface Vec2 {
  x: number;
  z: number;
}

export type PropType =
  | 'wall'
  | 'outer_wall'
  | 'hedge'
  | 'fountain'
  | 'crate'
  | 'boiler'
  | 'pillar'
  | 'bookshelf'
  | 'display_case'
  | 'desk'
  | 'clock_gear'
  | 'pendulum_housing'
  | 'telegraph_rack'
  | 'telescope_base'
  | 'astrolabe_pedestal'
  | 'iron_fence'
  | 'railing'
  | 'column'
  | 'pipe_cluster'
  | 'arch_wall'
  | 'boat_dock';

export interface ObstacleDef {
  id: string;
  x: number;
  z: number;
  w: number;
  d: number;
  height: number;
  propType: PropType;
  blocksMovement: boolean;
  blocksVision: boolean;
  label?: string;
}

export type FloorZoneKind =
  | 'cobble_exterior'
  | 'water'
  | 'cistern_stone'
  | 'foyer_marble'
  | 'wood_parquet'
  | 'creaky_boards'
  | 'brass_catwalk'
  | 'dome_stone'
  | 'shadow_alcove'
  | 'carpet_runner';

export interface FloorZoneDef {
  x: number;
  z: number;
  w: number;
  d: number;
  kind: FloorZoneKind;
  shadowBonus?: number; // 0..0.6 reduction in light level
  creaky?: boolean;
}

export interface LightSourceDef {
  id: string;
  x: number;
  z: number;
  radius: number;
  intensity: number; // 0..1
  color: string;
  kind: 'lamp' | 'furnace' | 'chandelier' | 'beacon' | 'skylight' | 'console';
  sweeping?: boolean;
  sweepSpeed?: number;
  sweepArcDeg?: number;
  baseAngleRad?: number;
}

export type PortalKind =
  | 'grate'
  | 'ladder'
  | 'lift'
  | 'stairs'
  | 'dumbwaiter'
  | 'hatch'
  | 'skiff';

export interface PortalDef {
  id: string;
  name: string;
  kind: PortalKind;
  fromFloor: FloorId;
  toFloor: FloorId;
  fromPos: Vec2;
  toPos: Vec2;
  bidirectional: boolean;
  lockedByFlag?: string;
  lockedMessage?: string;
  isEscape?: boolean;
}

export type InteractableKind =
  | 'clue'
  | 'item'
  | 'valve'
  | 'breaker'
  | 'safe'
  | 'clockwork'
  | 'telescope'
  | 'door_latch'
  | 'coin_stash';

export interface InteractableDef {
  id: string;
  floor: FloorId;
  pos: Vec2;
  radius: number;
  kind: InteractableKind;
  label: string;
  propStyle:
    | 'plaque'
    | 'ledger'
    | 'memo'
    | 'valve_wheel'
    | 'key_pickup'
    | 'brass_safe'
    | 'portrait_trio'
    | 'globe'
    | 'breaker_panel'
    | 'clockwork_slot'
    | 'telescope_dial'
    | 'coin_pouch'
    | 'sluice_plate'
    | 'blueprint'
    | 'astrolabe_core';
  clueId?: string;
  itemId?: string;
  requiresItem?: string;
  requiresFlag?: string;
  missingRequirementText?: string;
  setsFlag?: string;
  noiseRadius?: number;
  puzzleType?: 'cryptex' | 'telescope';
  oneShot?: boolean;
  conduitTo?: {
    floor: FloorId;
    pos: Vec2;
    label: string;
    color: string;
  };
}

export type EnemyArchetype =
  | 'watchman'
  | 'signal_officer'
  | 'clockwork_hound'
  | 'sentinel';

export type CommsChannel = 'voice' | 'radio' | 'acoustic_link' | 'command';

export interface EnemyArchetypeSpec {
  archetype: EnemyArchetype;
  displayName: string;
  roleSummary: string;
  commsSummary: string;
  visionRange: number;
  coreHalfAngleRad: number;
  peripheralHalfAngleRad: number;
  hearingMultiplier: number;
  patrolSpeed: number;
  investigateSpeed: number;
  alarmSpeed: number;
  suspicionFillPerSec: number;
  suspicionDecayPerSec: number;
  commsChannel: CommsChannel;
  commsBaseDelaySec: number;
  commsDelayPerMeterSec: number;
  commsRange: number;
  canRelayCrossFloor: boolean;
  sameTypeSpeedBonus: number; // multiplier < 1 means faster between same archetype
  accentColor: string;
}

export interface EnemyDef {
  id: string;
  name: string;
  archetype: EnemyArchetype;
  floor: FloorId;
  waypoints: Vec2[];
  pauseSec: number;
  initialFacingRad?: number;
}

export interface FloorDef {
  id: FloorId;
  code: string;
  name: string;
  subtitle: string;
  environmentTag: string;
  width: number;
  depth: number;
  ambientLight: number; // 0..1 base ambient visibility
  skyMood: 'cavern' | 'courtyard_night' | 'gallery_warm' | 'belfry_brass' | 'dome_starlight';
  floorColor: string;
  wallColor: string;
  accentColor: string;
  zones: FloorZoneDef[];
  obstacles: ObstacleDef[];
  lights: LightSourceDef[];
  interactables: InteractableDef[];
}

export interface ClueDef {
  id: string;
  title: string;
  locationLabel: string;
  floor: FloorId;
  category: 'telegram' | 'inscription' | 'ledger' | 'blueprint' | 'dossier' | 'astrolabe';
  excerpt: string;
  deductionNote: string;
}

export interface InventoryItemDef {
  id: string;
  name: string;
  description: string;
  icon: 'key' | 'gear' | 'ledger' | 'telegram';
}

export interface MysteryHintTier {
  id: string;
  conditionFlag?: string; // hint applies while this flag is NOT set
  requiresFlag?: string; // hint applies only once this flag IS set
  subtle: string;
  direct: string;
}

export type AlertStage = 'unaware' | 'curious' | 'alarmed' | 'caught';

export type EnemyBehavior =
  | 'patrol'
  | 'pause'
  | 'turn_to_stimulus'
  | 'investigate'
  | 'sweep'
  | 'flank'
  | 'returning';

export type StimulusKind =
  | 'vision'
  | 'footstep'
  | 'creak'
  | 'mechanical'
  | 'coin'
  | 'comms';

export interface EnemyState {
  id: string;
  name: string;
  archetype: EnemyArchetype;
  floor: FloorId;
  pos: Vec2;
  facingRad: number;
  suspicion: number; // 0..100
  alertStage: AlertStage;
  behavior: EnemyBehavior;
  vigilanceTimer: number; // heightened awareness after returning from curiosity
  targetPos: Vec2 | null;
  waypointIndex: number;
  pauseTimer: number;
  sweepTimer: number;
  sweepOriginFacing: number;
  commsCooldown: number;
  lastStimulus: StimulusKind | null;
  lastCommsFrom: string | null;
  bark: { text: string; ttl: number } | null;
  waypoints: Vec2[];
  pauseSec: number;
  walkPhase: number;
}

export interface CommsPulse {
  id: string;
  fromEnemyId: string;
  toEnemyId: string;
  fromName: string;
  toName: string;
  fromFloor: FloorId;
  toFloor: FloorId;
  fromPos: Vec2;
  toPos: Vec2;
  channel: CommsChannel;
  elapsed: number;
  duration: number;
  targetPos: Vec2;
  targetFloor: FloorId;
  assignFlank: boolean;
  delivered: boolean;
  cancelled: boolean;
}

export interface SoundEvent {
  id: string;
  floor: FloorId;
  pos: Vec2;
  maxRadius: number;
  kind: 'footstep' | 'creak' | 'coin' | 'mechanical' | 'gong' | 'whistle';
  age: number;
  duration: number;
}

export interface CoinToss {
  id: string;
  floor: FloorId;
  startPos: Vec2;
  endPos: Vec2;
  progress: number; // 0..1
  landed: boolean;
}

export interface ToastMessage {
  id: string;
  title: string;
  body: string;
  tone: 'clue' | 'warning' | 'alert' | 'system' | 'sabotage';
  ttl: number;
}

export interface ContextPrompt {
  kind: 'portal' | 'interactable';
  id: string;
  title: string;
  subtitle?: string;
  primaryAction: string;
  primaryKey: string;
  secondaryAction?: string;
  secondaryKey?: string;
  locked?: boolean;
  lockedReason?: string;
  targetFloor?: FloorId;
}

export interface CaptureReport {
  catcherId: string;
  catcherName: string;
  catcherArchetype: EnemyArchetype;
  floor: FloorId;
  triggerReason: string;
  coordinatedBy: string | null;
  tacticalTip: string;
  elapsedSec: number;
  cluesFound: number;
  totalClues: number;
}

export interface RunStats {
  elapsedSec: number;
  curiousTriggered: number;
  alarmsTriggered: number;
  commsRelaysCompleted: number;
  radioSabotaged: boolean;
  peeksUsed: number;
  aetherUses: number;
  coinsTossed: number;
}

export interface PlayerState {
  floor: FloorId;
  pos: Vec2;
  facingRad: number;
  velocity: Vec2;
  crouching: boolean;
  moving: boolean;
  lightLevel: number; // 0..1
  noiseLevel: number; // 0..1
  onCreakyFloor: boolean;
  coins: number;
  aetherCharge: number; // 0..1
  aetherActive: boolean;
  aetherLockout: number; // seconds before recharge starts after draining
  peekingPortalId: string | null;
  peekTargetFloor: FloorId | null;
  peekTargetPos: Vec2 | null;
  visitedFloors: FloorId[];
  inventory: string[];
  discoveredClues: string[];
  unreadClues: number;
  flags: Record<string, boolean>;
  usedInteractables: string[];
  walkPhase: number;
  respawnGraceSec?: number;
}

export interface GameState {
  phase: 'title' | 'playing' | 'paused' | 'puzzle' | 'caught' | 'victory';
  cameraQuarterTurn: 0 | 1 | 2 | 3;
  activePuzzle: null | {
    type: 'cryptex' | 'telescope';
    interactableId: string;
  };
  player: PlayerState;
  enemies: EnemyState[];
  commsPulses: CommsPulse[];
  soundEvents: SoundEvent[];
  coins: CoinToss[];
  toasts: ToastMessage[];
  activePrompt: ContextPrompt | null;
  tutorialText: string | null;
  checkpointFloor: FloorId;
  checkpointPos: Vec2;
  captureReport: CaptureReport | null;
  stats: RunStats;
  clockTimeSec: number;
  muted: boolean;
  notebookOpen: boolean;
  controlsOpen: boolean;
}

export interface InputSnapshot {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  crouch: boolean;
}
