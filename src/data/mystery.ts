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
      'Arthur Vance, chief horologist of Meridian House, vanished before midnight. Search the estate to uncover what he concealed.',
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
      'Speaks of a dry rose and an iron-toothed passage descending to a subterranean sea-cave.',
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
      'Establishes the three-dial vault sequence: Sun, then Moon, then Comet.',
  },
  {
    id: 'guardhouse_memo',
    title: 'Syndicate Watch Memo',
    locationLabel: '1F · South Foyer Guard Alcove',
    floor: 1,
    category: 'dossier',
    excerpt:
      'Signal Officers remain linked across adjacent floors through the Belfry Telegraph Relay. Should the west-wall relay breaker trip, cross-floor radio dies immediately. Watchmen carry only whistles.',
    deductionNote:
      'Signal Officers relay alerts across floors via the telegraph hub; Watchmen can only shout or whistle to nearby guards.',
  },
  {
    id: 'caretaker_log',
    title: 'Caretaker’s Boiler Log',
    locationLabel: 'B1 · Boiler Room Bench',
    floor: 0,
    category: 'ledger',
    excerpt:
      'Main steam pressure bled off for the night — both the freight lift and the roof dome shutter hydraulics run off the east steam valve. Mind the hiss; it wakes the brass hounds. Spare service key hangs by the east sluice.',
    deductionNote:
      'Pressurizing the boiler steam line restores both the freight lift and the observatory dome hydraulics, though the valve echoes loudly.',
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
      'Records the wreck bearing of the S.S. Albatross as Sector IV of the Brass Rose.',
  },
  {
    id: 'portrait_trio',
    title: 'The Celestial Portrait Trio',
    locationLabel: '2F · Velvet Gallery North Wall',
    floor: 2,
    category: 'inscription',
    excerpt:
      'Three gilded oils hang along the north gallery: LUNA III — COMET IX — SOL VII.',
    deductionNote:
      'Each gilded canvas pairs a celestial emblem with a Roman numeral — not necessarily hung in vault order.',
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
      'Converts the five sectors of the Brass Compass Rose into compass degrees.',
  },
  {
    id: 'burned_blueprint',
    title: 'Half-Burned Belfry Blueprint',
    locationLabel: '2F · Inside Curator’s Brass Safe',
    floor: 2,
    category: 'blueprint',
    excerpt:
      'Seat the Master Escapement Gear in the Belfry Clockwork to unbolt the Skylight Hatch up to the Glass Dome Roof. Beware the midnight chime — it rings across the belfry. Margin note: dome hydraulics share the cellar steam main.',
    deductionNote:
      'The escapement gear drives the belfry bolt linkage to the dome hatch, while the observatory dome itself draws hydraulic pressure from the cellar steam main.',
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
      'Irrefutable proof of the Harbor Syndicate’s beacon sabotage. Escape Meridian House with the ledger.',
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
      'Stamped "CONSERVATORY & DUMBWAITER". Unlocks a quiet service bypass between the lower levels.',
    icon: 'key',
  },
  escapement_gear: {
    id: 'escapement_gear',
    name: 'Master Escapement Gear',
    description:
      'Precision-milled bronze escapement wheel recovered from Vance’s Cryptex Safe.',
    icon: 'gear',
  },
  meridian_ledger: {
    id: 'meridian_ledger',
    name: 'Meridian Astrolabe Ledger',
    description:
      'Waterproof oilskin ledger hidden inside the Astrolabe Core, proving the Harbor Syndicate deliberately darkened the lighthouse to wreck the S.S. Albatross.',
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
      'Match Vance’s Vault Rule (Sun, Moon, Comet) from the 1F Foyer Ledger against the scrambled Roman numerals on the 2F Portrait Trio (SOL VII, LUNA III, COMET IX) — enter 7-3-9 into the 2F Brass Safe.',
  },
  {
    id: 'stage_belfry',
    requiresFlag: 'safe_opened',
    conditionFlag: 'belfry_hatch_open',
    subtle:
      'With the Escapement Gear secured, ascend to the 3F Clockwork Belfry. Consider silencing the Telegraph Relay before waking the giant clockwork.',
    direct:
      'Take the 2F southwest Spiral Stairway (or powered Freight Lift) to 3F. Optionally flip the west-wall Telegraph Relay Breaker to cut cross-floor radio, then install the Escapement Gear in the central Master Clockwork to unbolt the Roof Skylight Hatch.',
  },
  {
    id: 'stage_steam',
    requiresFlag: 'belfry_hatch_open',
    conditionFlag: 'lift_powered',
    subtle:
      'The observatory dome hydraulics draw pressure from the cellar steam main. Search the courtyard fountain for a way down into the B1 cistern.',
    direct:
      'Drop through the Storm Drain Grate beside the 1F Courtyard Fountain into B1, then open the Brass Steam Valve in the east Boiler Room to pressurize the Freight Lift and Roof Telescope hydraulics.',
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
      'The bronze armillary rings at the east end of the Roof Dome Walk have parted. Claim Vance’s hidden proof between sweeps of the beacon.',
    direct:
      'Time your crossing past the sweeping lighthouse beacon to the glowing Meridian Astrolabe Core on the east catwalk and retrieve the Meridian Astrolabe Ledger.',
  },
  {
    id: 'stage_escape',
    requiresFlag: 'has_ledger',
    subtle:
      'You hold the Syndicate’s signed manifest. Deploy the Roof Emergency Rope Chute for a swift descent to the Courtyard Gate, or cast off in the B1 Smuggler’s Skiff.',
    direct:
      'Use the Emergency Rope Chute at the southwest Roof corner to drop straight into the 1F Courtyard, then exit via the Outer Courtyard Gate — or drop through the Storm Drain Grate to B1 and escape in the Smuggler’s Skiff.',
  },
];
