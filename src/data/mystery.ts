import type { ClueDef, InventoryItemDef, MysteryHintTier } from '../types/game';

export const CLUES: ClueDef[] = [
  {
    id: 'torn_telegram',
    title: 'Torn Telegram',
    locationLabel: 'Arrived in Coat Pocket',
    floor: 1,
    category: 'telegram',
    excerpt:
      'THE MERIDIAN DOES NOT KEEP TIME. FIND WHAT VANCE HID BEFORE THE BELL STRIKES ONE. — A.',
    deductionNote:
      'Arthur Vance, chief horologist of Meridian House, vanished before midnight. Search all five architectural levels to uncover what he concealed.',
  },
  {
    id: 'fountain_plaque',
    title: 'Weathered Fountain Plaque',
    locationLabel: '1F · West Courtyard Fountain',
    floor: 1,
    category: 'inscription',
    excerpt:
      'Below the dry rose lies the tide-man’s door; iron teeth guard the sea-cave floor.',
    deductionNote:
      'A Storm Drain Grate lies directly south of the courtyard fountain — an unguarded vertical entry into the B1 Sea-Cave Cistern below.',
  },
  {
    id: 'foyer_ledger',
    title: 'Foyer Registry Ledger',
    locationLabel: '1F · Grand Foyer Reception Desk',
    floor: 1,
    category: 'ledger',
    excerpt:
      'Vance’s Vault Rule: First dial is the Sun’s hour, second is the Moon’s phase, third is the Comet’s tail — read from the Gallery Trio.',
    deductionNote:
      'Gives the dial ordering for the 2F Curator’s Brass Safe — find the Celestial Portrait Trio in the Velvet Gallery to supply the three numerals.',
  },
  {
    id: 'guardhouse_memo',
    title: 'Syndicate Watch Memo',
    locationLabel: '1F · South Foyer Guard Alcove',
    floor: 1,
    category: 'dossier',
    excerpt:
      'Signal Officers remain linked across adjacent floors through the 3F Belfry Telegraph Relay. Should the west-wall relay breaker trip, cross-floor radio dies immediately. Watchmen carry only whistles.',
    deductionNote:
      'Throwing the Telegraph Relay Breaker on 3F severs cross-floor Signal Officer radio alerts. Watchmen can only alert nearby guards on the same floor.',
  },
  {
    id: 'caretaker_log',
    title: 'Caretaker’s Boiler Log',
    locationLabel: 'B1 · Boiler Room Bench',
    floor: 0,
    category: 'ledger',
    excerpt:
      'Freight lift pressure bled off for the night. Opening the B1 Brass Steam Valve restores lift service across B1–3F, though the steam burst wakes the brass hounds. Spare Conservatory key hangs by the east sluice.',
    deductionNote:
      'Cranking the B1 Steam Valve powers the Brass Freight Lift across four floors (expect noise). The Brass Service Key unlocks the 1F Conservatory Dumbwaiter bypass.',
  },
  {
    id: 'sluice_plate',
    title: 'Tide-Sluice Brass Plate',
    locationLabel: 'B1 · West Sea-Cave Sluice',
    floor: 0,
    category: 'inscription',
    excerpt:
      'S.S. Albatross lost at bearing WEST-SOUTHWEST — Sector IV of the Brass Rose.',
    deductionNote:
      'Identifies the S.S. Albatross’s sector on the Brass Compass Rose (Sector IV). Look for a cartographer’s instrument upstairs to translate that sector into telescope degrees.',
  },
  {
    id: 'portrait_trio',
    title: 'The Celestial Portrait Trio',
    locationLabel: '2F · Velvet Gallery North Wall',
    floor: 2,
    category: 'inscription',
    excerpt:
      'Three gilded oils hang in order: SOL VII (7) — LUNA III (3) — COMET IX (9).',
    deductionNote:
      'Associates each celestial body with a numeral. Cross-reference with Vance’s Vault Rule in the 1F Foyer Ledger to order the dials on the 2F Brass Safe.',
  },
  {
    id: 'cartographer_globe',
    title: 'Cartographer’s Brass Globe',
    locationLabel: '2F · Cartographer’s Study',
    floor: 2,
    category: 'inscription',
    excerpt:
      'Brass Compass Rose: Sector I = 060°, Sector II = 120°, Sector III = 180°, Sector IV = 240°, Sector V = 300°.',
    deductionNote:
      'Maps each Brass Rose sector to an observatory azimuth in degrees. Pair with a maritime bearing record elsewhere in the estate to align the Roof telescope.',
  },
  {
    id: 'burned_blueprint',
    title: 'Half-Burned Belfry Blueprint',
    locationLabel: '2F · Inside Curator’s Brass Safe',
    floor: 2,
    category: 'blueprint',
    excerpt:
      'Seat the Master Escapement Gear in the 3F Belfry Clockwork to unbolt the Skylight Hatch up to the Glass Dome Roof. Beware the midnight chime — it echoes through the belfry.',
    deductionNote:
      'Carry the Master Escapement Gear up to the 3F Master Clockwork Mechanism to unlock the Skylight Hatch, and be ready to slip into shadow when the gong sounds.',
  },
  {
    id: 'syndicate_dossier',
    title: 'The Meridian Shipping Ledger',
    locationLabel: 'ROOF · Meridian Astrolabe Core',
    floor: 4,
    category: 'astrolabe',
    excerpt:
      'Harbor Syndicate Manifest: On November 14th, Meridian Beacon was deliberately extinguished to wreck the S.S. Albatross and claim her bullion. Vance sealed the signed proof inside the Astrolabe Core.',
    deductionNote:
      'You hold Vance’s irrefutable evidence! Escape via the Roof Emergency Rope Chute to the 1F Courtyard Gate, or descend to B1 and cast off in the Smuggler’s Skiff.',
  },
];

export const ITEMS: Record<string, InventoryItemDef> = {
  torn_telegram: {
    id: 'torn_telegram',
    name: 'Torn Telegram',
    description:
      'A rain-spotted Western Union slip warning that Meridian House hides Arthur Vance’s final secret.',
    icon: 'telegram',
  },
  brass_key: {
    id: 'brass_key',
    name: 'Brass Service Key',
    description:
      'Stamped "CONSERVATORY & DUMBWAITER". Unlocks the 1F Conservatory Latch for a quiet stealth shortcut to 2F.',
    icon: 'key',
  },
  escapement_gear: {
    id: 'escapement_gear',
    name: 'Master Escapement Gear',
    description:
      'Precision-milled bronze escapement wheel recovered from Vance’s Cryptex Safe. Fits the 3F Belfry Clockwork Mechanism.',
    icon: 'gear',
  },
  meridian_ledger: {
    id: 'meridian_ledger',
    name: 'Meridian Astrolabe Ledger',
    description:
      'Waterproof oilskin ledger hidden inside the Roof Astrolabe Core, proving the Harbor Syndicate deliberately darkened the lighthouse to wreck the S.S. Albatross.',
    icon: 'ledger',
  },
};

export const MYSTERY_HINTS: MysteryHintTier[] = [
  {
    id: 'stage_safe',
    conditionFlag: 'safe_opened',
    subtle:
      'Begin with what Vance left in plain sight: inspect the Foyer Registry Ledger on 1F and search the 2F Velvet Gallery to crack the Curator’s Brass Safe.',
    direct:
      'Read the Foyer Ledger (1F reception desk) and the Celestial Portrait Trio (2F north gallery). Enter 7-3-9 into the 2F Curator’s Brass Safe to claim the Master Escapement Gear.',
  },
  {
    id: 'stage_belfry',
    requiresFlag: 'safe_opened',
    conditionFlag: 'belfry_hatch_open',
    subtle:
      'With the Escapement Gear secured, climb to the 3F Clockwork Belfry. Consider silencing the Telegraph Relay before waking the giant clockwork.',
    direct:
      'Take the 2F southwest Spiral Stairway (or powered Freight Lift) to 3F. Optionally flip the west-wall Telegraph Relay Breaker to cut cross-floor radio, then install the Escapement Gear in the central Master Clockwork to unbolt the Roof Skylight Hatch.',
  },
  {
    id: 'stage_telescope',
    requiresFlag: 'belfry_hatch_open',
    conditionFlag: 'astrolabe_unlocked',
    subtle:
      'The Great Meridian Telescope locks onto the grave of the S.S. Albatross. Cross-reference the B1 Sea-Cave Tide-Sluice Plate with the 2F Cartographer’s Globe.',
    direct:
      'The B1 Tide-Sluice Plate names Sector IV, and the 2F Cartographer’s Globe maps Sector IV to 240°. Climb through the 3F Skylight Hatch to the Roof and align the Great Meridian Telescope to 240°.',
  },
  {
    id: 'stage_astrolabe',
    requiresFlag: 'astrolabe_unlocked',
    conditionFlag: 'has_ledger',
    subtle:
      'The bronze armillary rings at the east end of the Roof Dome Walk have parted. Claim Vance’s hidden proof before the beacon sweeps past.',
    direct:
      'Time your crossing past the sweeping lighthouse beacon to the glowing Meridian Astrolabe Core on the east catwalk and retrieve the Meridian Astrolabe Ledger.',
  },
  {
    id: 'stage_escape',
    requiresFlag: 'has_ledger',
    subtle:
      'You hold the Syndicate’s signed manifest. Deploy the Roof Emergency Rope Chute for a swift descent to the Courtyard Gate, or cast off in the B1 Smuggler’s Skiff.',
    direct:
      'Use the Emergency Rope Chute at the southwest Roof corner to drop straight into the 1F Courtyard, then exit via the Courtyard Outer Gate — or drop through the Storm Drain Grate to B1 and escape in the Smuggler’s Skiff.',
  },
];
