import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  BookOpen,
  Briefcase,
  Cog,
  Eye,
  Ear,
  Feather,
  Fingerprint,
  KeyRound,
  Lightbulb,
  Lock,
  Mail,
  Radio,
  ScrollText,
  Shield,
  Stamp,
  X,
  Zap,
} from 'lucide-react';
import type { ClueDef, EnemyArchetype, GameState, InventoryItemDef } from '../types/game';
import { ENEMY_SPECS } from '../engine/constants';
import { getActiveMysteryHint } from '../engine/worldData';
import { allClues, floorCode, getClue, getItem } from './HUD';

export type NotebookTab = 'clues' | 'satchel' | 'dossier';

interface NotebookProps {
  state: GameState;
  onClose: () => void;
  initialTab?: NotebookTab;
  /** Unread count captured just before the notebook opened (the sim may clear it on open). */
  unreadAtOpen?: number;
}

const ITEM_ICON: Record<InventoryItemDef['icon'], ReactNode> = {
  key: <KeyRound size={20} />,
  gear: <Cog size={20} />,
  ledger: <BookOpen size={20} />,
  telegram: <Mail size={20} />,
};

const CATEGORY_LABEL: Record<ClueDef['category'], string> = {
  telegram: 'Telegram',
  inscription: 'Inscription',
  ledger: 'Ledger',
  blueprint: 'Blueprint',
  dossier: 'Dossier',
  astrolabe: 'Astrolabe',
};

/** Milestones are only named once achieved, so the notebook never becomes a GPS checklist. */
const CASE_MILESTONES: { flag: string; label: string }[] = [
  { flag: 'lift_powered', label: 'Steam hydraulics restored' },
  { flag: 'radio_sabotaged', label: 'Radio net severed' },
  { flag: 'safe_opened', label: 'Curator’s vault cracked' },
  { flag: 'belfry_hatch_open', label: 'The bell has struck' },
  { flag: 'astrolabe_unlocked', label: 'Azimuth aligned' },
  { flag: 'has_ledger', label: 'Vance’s ledger recovered' },
];

const COUNTERPLAY: Record<EnemyArchetype, ReactNode> = {
  watchman: (
    <>
      Slow voice relay and same-floor only. <strong>Toss a coin</strong> to pull him off his loop, then slip through the
      hedges behind his lantern.
    </>
  ),
  signal_officer: (
    <>
      Fastest relay in the house and the only one that crosses floors. <strong>Sabotage the Belfry telegraph</strong> to
      cut him off — or keep him from ever seeing you.
    </>
  ),
  clockwork_hound: (
    <>
      Narrow optics but hyper-acute ears. <strong>Crouch and avoid creaky planks</strong>; its chimes reach humans slowly,
      buying you a second to break line of sight.
    </>
  ),
  sentinel: (
    <>
      Widest arc-lamp, fastest suspicion. Orders allies to <strong>flank the nearest portal</strong>, so leave by a
      different route than the one you came in by.
    </>
  ),
};

const ARCHETYPE_ICON: Record<EnemyArchetype, ReactNode> = {
  watchman: <Lightbulb size={15} />,
  signal_officer: <Radio size={15} />,
  clockwork_hound: <Cog size={15} />,
  sentinel: <Shield size={15} />,
};

const CHANNEL_NAME: Record<string, string> = {
  voice: 'Voice & Whistle',
  radio: 'Shortwave Radio',
  acoustic_link: 'Harmonic Chime',
  command: 'Command Whistle',
};

export function NotebookModal({ state, onClose, initialTab = 'clues', unreadAtOpen = 0 }: NotebookProps) {
  const [tab, setTab] = useState<NotebookTab>(initialTab);
  const { player } = state;
  const clues = useMemo(() => allClues(), []);
  const discovered = player.discoveredClues.map((id) => getClue(id)).filter((c): c is ClueDef => !!c);

  // Clues that were unread when the notebook opened get a "NEW" tag for this viewing.
  const newIds = useRef<Set<string> | null>(null);
  if (newIds.current === null) {
    const n = Math.max(unreadAtOpen, player.unreadClues);
    newIds.current = new Set(n > 0 ? player.discoveredClues.slice(-n) : []);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '1') setTab('clues');
      else if (e.key === '2') setTab('satchel');
      else if (e.key === '3') setTab('dossier');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()} data-testid="notebook-modal">
      <div className="modal notebook" role="dialog" aria-label="Field Notebook">
        <div className="modal-header">
          <div>
            <div className="eyebrow">Case File No. 1926-M · Meridian House</div>
            <h2 className="modal-title">Field Investigator’s Notebook</h2>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Close notebook (Tab)">
            <X size={16} />
          </button>
        </div>
        <div className="tabs" role="tablist">
          <button className={`tab${tab === 'clues' ? ' active' : ''}`} onClick={() => setTab('clues')} role="tab" data-testid="tab-clues">
            <Fingerprint size={14} /> <span className="tab-long">Clues &amp; Evidence</span>
            <span className="tab-short">Clues</span>
            <span className="tab-count">
              {discovered.length}/{clues.length}
            </span>
          </button>
          <button className={`tab${tab === 'satchel' ? ' active' : ''}`} onClick={() => setTab('satchel')} role="tab" data-testid="tab-satchel">
            <Briefcase size={14} /> <span className="tab-long">Satchel &amp; Progress</span>
            <span className="tab-short">Satchel</span>
          </button>
          <button className={`tab${tab === 'dossier' ? ' active' : ''}`} onClick={() => setTab('dossier')} role="tab" data-testid="tab-dossier">
            <Shield size={14} /> <span className="tab-long">Security Dossier</span>
            <span className="tab-short">Dossier</span>
          </button>
        </div>
        <div className="modal-body">
          {tab === 'clues' && <CluesTab discovered={discovered} total={clues.length} newIds={newIds.current ?? new Set()} />}
          {tab === 'satchel' && <SatchelTab state={state} />}
          {tab === 'dossier' && <DossierTab state={state} />}
        </div>
      </div>
    </div>
  );
}

function CluesTab({ discovered, total, newIds }: { discovered: ClueDef[]; total: number; newIds: Set<string> }) {
  const remaining = Math.max(0, total - discovered.length);
  return (
    <>
      <div className="nb-summary">
        <div className="nb-count" data-testid="clue-count">
          <strong>{discovered.length}</strong> / {total} CLUES UNCOVERED
        </div>
        <div className="progress-dots">
          {Array.from({ length: total }, (_, i) => (
            <i key={i} className={i < discovered.length ? 'on' : ''} />
          ))}
        </div>
      </div>
      <div className="clue-grid">
        {[...discovered].reverse().map((c, i) => (
          <article key={c.id} className="clue-card" style={{ animationDelay: `${Math.min(i, 6) * 40}ms` }} data-clue={c.id}>
            {newIds.has(c.id) && <span className="clue-new">NEW</span>}
            <div className="clue-meta">
              <span className={`cat-badge cat-${c.category}`}>
                <ScrollText size={10} />
                {CATEGORY_LABEL[c.category] ?? c.category}
              </span>
              <span className="clue-floor">
                {c.locationLabel.startsWith(floorCode(c.floor)) ? c.locationLabel : `${floorCode(c.floor)} · ${c.locationLabel}`}
              </span>
            </div>
            <div className="clue-title">{c.title}</div>
            <blockquote className="clue-excerpt">“{c.excerpt}”</blockquote>
            <div className="clue-deduction">
              <Feather size={13} />
              <span>{c.deductionNote}</span>
            </div>
          </article>
        ))}
        {remaining > 0 && (
          <div className="clue-sealed">
            <Lock size={16} />
            {remaining} {remaining === 1 ? 'LEAD' : 'LEADS'} STILL HIDDEN IN THE HOUSE
          </div>
        )}
      </div>
    </>
  );
}

function SatchelTab({ state }: { state: GameState }) {
  const { player } = state;
  const items = player.inventory.map((id) => ({ id, def: getItem(id) }));
  const [hintLevel, setHintLevel] = useState(0);
  const hint = useMemo(() => {
    try {
      return getActiveMysteryHint(player.flags);
    } catch {
      return null;
    }
  }, [player.flags]);

  // A fresh stage collapses the hint again so the next puzzle starts unspoiled.
  const hintId = hint?.id;
  useEffect(() => setHintLevel(0), [hintId]);

  const achieved = CASE_MILESTONES.filter((m) => player.flags[m.flag]);
  const sealed = CASE_MILESTONES.length - achieved.length;

  return (
    <>
      <h3 className="section-title">
        <Briefcase size={15} /> Satchel
      </h3>
      {items.length === 0 ? (
        <div className="empty-note" style={{ marginBottom: 22 }}>
          Your satchel holds only lock picks and a pencil stub. Search the house for anything Vance left behind.
        </div>
      ) : (
        <div className="satchel-grid">
          {items.map(({ id, def }) => (
            <div className="item-card" key={id} data-item={id}>
              <div className="item-icon">{def ? ITEM_ICON[def.icon] : <KeyRound size={20} />}</div>
              <div>
                <div className="item-name">{def?.name ?? id}</div>
                <div className="item-desc">{def?.description ?? 'An item of interest.'}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      <h3 className="section-title">
        <Stamp size={15} /> Case Progress · {achieved.length}/{CASE_MILESTONES.length}
      </h3>
      <div className="case-stamps">
        {achieved.map((m) => (
          <span className="case-stamp" key={m.flag}>
            <Stamp size={11} /> {m.label}
          </span>
        ))}
        {Array.from({ length: sealed }, (_, i) => (
          <span className="case-stamp sealed" key={`s${i}`}>
            <Lock size={11} /> Sealed lead
          </span>
        ))}
      </div>

      <h3 className="section-title">
        <Lightbulb size={15} /> Optional Field Deduction
      </h3>
      <p className="hint-intro">
        Puzzle purists can leave this sealed. Each press reveals one more step — a subtle nudge first, then a direct lead.
      </p>
      <div className="hint-box" data-testid="hint-box">
        <button className="hint-toggle" onClick={() => setHintLevel((l) => (l >= 2 ? 0 : l + 1))} data-testid="hint-toggle">
          <span className="hint-toggle-label">
            <Eye size={14} />
            {hintLevel === 0 ? 'Reveal a subtle nudge' : hintLevel === 1 ? 'Reveal the direct lead' : 'Seal the hint again'}
          </span>
          <span className="hint-level">{hintLevel}/2</span>
        </button>
        {hintLevel > 0 && (
          <div className="hint-content">
            <div className="hint-tier">
              <div className="hint-tier-label">Subtle nudge</div>
              <div className="hint-tier-text">{hint?.subtle ?? 'Re-read your clues: the house rewards patience.'}</div>
            </div>
            {hintLevel > 1 && (
              <div className="hint-tier direct">
                <div className="hint-tier-label">Direct lead</div>
                <div className="hint-tier-text">{hint?.direct ?? 'Retrace your steps through every floor you have mapped.'}</div>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function DossierTab({ state }: { state: GameState }) {
  const specs = Object.values(ENEMY_SPECS);
  const maxFill = Math.max(...specs.map((s) => s.suspicionFillPerSec));
  const maxRange = Math.max(...specs.map((s) => s.visionRange));
  const maxHear = Math.max(...specs.map((s) => s.hearingMultiplier));
  const sabotaged = !!state.player.flags.radio_sabotaged;
  const sighted = new Set(state.enemies.map((e) => e.archetype));

  return (
    <>
      <div className="nb-summary">
        <div className="nb-count">HARBOR SYNDICATE · 4 UNIT ARCHETYPES</div>
        <span className={`sabotage-chip ${sabotaged ? 'cut' : 'live'}`} data-testid="radio-status">
          {sabotaged ? <Zap size={11} /> : <Radio size={11} />}
          {sabotaged ? 'RADIO NET SEVERED' : 'RADIO NET LIVE'}
        </span>
      </div>
      <div className="dossier-grid">
        {specs.map((s) => {
          const timeToCatch = 100 / s.suspicionFillPerSec;
          const radioDown = s.archetype === 'signal_officer' && sabotaged;
          return (
            <div className="unit-card" key={s.archetype} style={{ ['--accent' as string]: s.accentColor }} data-unit={s.archetype}>
              <div className="unit-head">
                <span className="unit-glyph">{ARCHETYPE_ICON[s.archetype]}</span>
                <div>
                  <div className="unit-name">{s.displayName}</div>
                  <div className="unit-channel">{CHANNEL_NAME[s.commsChannel] ?? s.commsChannel}</div>
                </div>
              </div>
              <div className="unit-role">{s.roleSummary}</div>
              <div>
                <div className="stat-row">
                  <span>DETECTION</span>
                  <span className="stat-bar">
                    <i style={{ width: `${(s.suspicionFillPerSec / maxFill) * 100}%` }} />
                  </span>
                  <b>{timeToCatch.toFixed(1)}s</b>
                </div>
                <div className="stat-row">
                  <span>SIGHT</span>
                  <span className="stat-bar">
                    <i style={{ width: `${(s.visionRange / maxRange) * 100}%` }} />
                  </span>
                  <b>{s.visionRange.toFixed(1)}m</b>
                </div>
                <div className="stat-row">
                  <span>
                    <Ear size={9} style={{ verticalAlign: '-1px' }} /> HEARING
                  </span>
                  <span className="stat-bar">
                    <i style={{ width: `${(s.hearingMultiplier / maxHear) * 100}%` }} />
                  </span>
                  <b>×{s.hearingMultiplier.toFixed(2)}</b>
                </div>
              </div>
              <div className="formula">
                delay = <em>{s.commsBaseDelaySec.toFixed(2)}s</em> + <em>{s.commsDelayPerMeterSec.toFixed(3)}s</em>·d
                <br />
                range <em>{s.commsRange}m</em> · same-type ×<em>{s.sameTypeSpeedBonus.toFixed(2)}</em>
                <br />
                {s.canRelayCrossFloor ? (
                  radioDown ? (
                    <span style={{ color: 'var(--emerald)' }}>cross-floor relay: SEVERED</span>
                  ) : (
                    <span style={{ color: 'var(--aether)' }}>cross-floor relay: +0.55s/hop</span>
                  )
                ) : (
                  <span>same floor only</span>
                )}
                {s.archetype === 'clockwork_hound' && (
                  <>
                    <br />
                    to humans: <em>+1.35s</em>
                  </>
                )}
              </div>
              <div className="counterplay">{COUNTERPLAY[s.archetype]}</div>
              {s.archetype === 'signal_officer' && (
                <span className={`sabotage-chip ${sabotaged ? 'cut' : 'live'}`}>
                  {sabotaged ? 'TELEGRAPH SABOTAGED ✓' : 'TELEGRAPH HUB ONLINE'}
                </span>
              )}
              {!sighted.has(s.archetype) && <span className="drum-glyph">NOT DEPLOYED</span>}
            </div>
          );
        })}
      </div>
      <p className="dossier-note">
        <strong style={{ color: 'var(--brass-bright)' }}>Reading the formula.</strong> When a guard becomes alarmed, it
        relays your position to allies in range after <code>base + perMeter × distance</code> seconds. Same-type pairs
        talk faster (×bonus); crossing floors adds a relay hop. Break line of sight before the pulse lands and the
        receiver searches an empty corridor.
      </p>
    </>
  );
}
