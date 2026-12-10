import type { EnemyArchetype, EnemyArchetypeSpec, FloorId } from '../types/game';

export const WORLD_WIDTH = 24;
export const WORLD_DEPTH = 18;
export const FLOOR_HEIGHT = 5.4;

export const PLAYER_RADIUS = 0.34;
export const ENEMY_RADIUS = 0.36;
export const PLAYER_WALK_SPEED = 4.35;
export const PLAYER_CROUCH_SPEED = 2.45;
export const PLAYER_RUN_NOISE_RADIUS = 4.3;
export const PLAYER_CREAK_NOISE_RADIUS = 6.2;

export const AETHER_MAX_DURATION_SEC = 6.0;
export const AETHER_RECHARGE_PER_SEC = 0.16; // ~6.25s full recharge
export const AETHER_DEPLETION_LOCKOUT_SEC = 2.0;

export const COIN_START_COUNT = 5;
export const COIN_TOSS_RANGE = 5.4;
export const COIN_NOISE_RADIUS = 7.4;

export const CRYPTEX_SOLUTION = '739';
export const TELESCOPE_SOLUTION_DEG = 240;

export const FLOOR_IDS: FloorId[] = [0, 1, 2, 3, 4];

export const ENEMY_SPECS: Record<EnemyArchetype, EnemyArchetypeSpec> = {
  watchman: {
    archetype: 'watchman',
    displayName: 'Harbor Watchman',
    roleSummary: 'Patrols courtyards and foyers with an oil lantern. Steady sightline, ordinary hearing.',
    commsSummary: 'Whistle & Shout (Slow: 1.8s + 0.32s/m, max 10.5m, same floor only).',
    visionRange: 7.2,
    coreHalfAngleRad: (22 * Math.PI) / 180,
    peripheralHalfAngleRad: (48 * Math.PI) / 180,
    hearingMultiplier: 1.0,
    patrolSpeed: 1.85,
    investigateSpeed: 2.35,
    alarmSpeed: 3.15,
    suspicionFillPerSec: 46,
    suspicionDecayPerSec: 12.5,
    commsChannel: 'voice',
    commsBaseDelaySec: 1.8,
    commsDelayPerMeterSec: 0.32,
    commsRange: 10.5,
    canRelayCrossFloor: false,
    sameTypeSpeedBonus: 0.9,
    accentColor: '#e6b85c',
  },
  signal_officer: {
    archetype: 'signal_officer',
    displayName: 'Signal Officer',
    roleSummary: 'Carries a brass-and-aether transceiver pack linked to the Belfry Telegraph Hub.',
    commsSummary: 'Shortwave Radio (Fast: 0.38s + 0.055s/m, 18.5m + relays across adjacent floors until sabotaged!).',
    visionRange: 7.8,
    coreHalfAngleRad: (24 * Math.PI) / 180,
    peripheralHalfAngleRad: (52 * Math.PI) / 180,
    hearingMultiplier: 1.05,
    patrolSpeed: 1.95,
    investigateSpeed: 2.55,
    alarmSpeed: 3.3,
    suspicionFillPerSec: 52,
    suspicionDecayPerSec: 11.0,
    commsChannel: 'radio',
    commsBaseDelaySec: 0.38,
    commsDelayPerMeterSec: 0.055,
    commsRange: 18.5,
    canRelayCrossFloor: true,
    sameTypeSpeedBonus: 0.72,
    accentColor: '#48d6e8',
  },
  clockwork_hound: {
    archetype: 'clockwork_hound',
    displayName: 'Clockwork Hound',
    roleSummary: 'Brass automaton with narrow crimson optics and hyper-acute acoustic sensors.',
    commsSummary: 'Harmonic Chime Link (Instant with other Hounds: 0.28s + 0.04s/m; slower 1.6s to humans).',
    visionRange: 6.4,
    coreHalfAngleRad: (18 * Math.PI) / 180,
    peripheralHalfAngleRad: (38 * Math.PI) / 180,
    hearingMultiplier: 1.55,
    patrolSpeed: 2.4,
    investigateSpeed: 3.1,
    alarmSpeed: 3.95,
    suspicionFillPerSec: 58,
    suspicionDecayPerSec: 14.0,
    commsChannel: 'acoustic_link',
    commsBaseDelaySec: 0.28,
    commsDelayPerMeterSec: 0.04,
    commsRange: 13.5,
    canRelayCrossFloor: false,
    sameTypeSpeedBonus: 0.65,
    accentColor: '#f05a5a',
  },
  sentinel: {
    archetype: 'sentinel',
    displayName: 'Master Sentinel',
    roleSummary: 'Syndicate captain with a wide arc-lamp and tactical command authority.',
    commsSummary: 'Command Whistle (Rapid 0.65s + 0.11s/m, 14.5m — directs allies to flank nearest portals!).',
    visionRange: 8.6,
    coreHalfAngleRad: (26 * Math.PI) / 180,
    peripheralHalfAngleRad: (56 * Math.PI) / 180,
    hearingMultiplier: 1.15,
    patrolSpeed: 2.05,
    investigateSpeed: 2.7,
    alarmSpeed: 3.55,
    suspicionFillPerSec: 62,
    suspicionDecayPerSec: 9.5,
    commsChannel: 'command',
    commsBaseDelaySec: 0.65,
    commsDelayPerMeterSec: 0.11,
    commsRange: 14.5,
    canRelayCrossFloor: false,
    sameTypeSpeedBonus: 0.85,
    accentColor: '#c78cff',
  },
};
