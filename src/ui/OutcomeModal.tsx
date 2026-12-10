import { useEffect } from 'react';
import { Clock, Fingerprint, Lightbulb, MapPin, Newspaper, Radio, RefreshCw, RotateCcw, ShieldAlert } from 'lucide-react';
import type { GameState, RunStats } from '../types/game';
import { ENEMY_SPECS } from '../engine/constants';
import { allClues, floorCode, floorName, formatClock } from './HUD';

interface OutcomeProps {
  state: GameState;
  onRetry: () => void;
  onRestart: () => void;
}

export function OutcomeModal(props: OutcomeProps) {
  if (props.state.phase === 'caught') return <CaughtScreen {...props} />;
  if (props.state.phase === 'victory') return <VictoryScreen {...props} />;
  return null;
}

/* ================================================================== */
/* Caught                                                              */
/* ================================================================== */

function CaughtScreen({ state, onRetry, onRestart }: OutcomeProps) {
  const r = state.captureReport;
  const spec = r ? ENEMY_SPECS[r.catcherArchetype] : undefined;
  const totalClues = r?.totalClues ?? allClues().length;
  const found = r?.cluesFound ?? state.player.discoveredClues.length;
  const elapsed = r?.elapsedSec ?? state.stats.elapsedSec;
  const floor = r?.floor ?? state.player.floor;

  return (
    <div className="modal-backdrop outcome-backdrop" data-testid="caught-modal">
      <div className="modal caught-card" role="alertdialog" aria-label="You were caught">
        <div className="caught-header">
          <div className="caught-stamp">CASE FILE · COMPROMISED</div>
          <h2 className="caught-title">
            <span>COMPROMISED</span> — YOU WERE CAUGHT
          </h2>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="report-grid">
            <div className="report-field">
              <div className="report-label">Apprehended by</div>
              <div className="report-value" data-testid="catcher-name">
                {r?.catcherName ?? 'Unknown guard'}
                {spec && (
                  <span className="archetype-badge" style={{ color: spec.accentColor }}>
                    {spec.displayName}
                  </span>
                )}
              </div>
            </div>
            <div className="report-field">
              <div className="report-label">
                <MapPin size={9} style={{ verticalAlign: '-1px' }} /> Location
              </div>
              <div className="report-value">
                {floorCode(floor)} · {floorName(floor)}
              </div>
            </div>
            <div className="report-field wide">
              <div className="report-label">
                <ShieldAlert size={9} style={{ verticalAlign: '-1px' }} /> What gave you away
              </div>
              <div className="report-value" data-testid="trigger-reason">
                {r?.triggerReason ?? 'A guard saw you in the open.'}
              </div>
            </div>
          </div>

          {r?.coordinatedBy && (
            <div className="coord-alert" data-testid="coordination">
              <Radio size={15} />
              <span>
                <strong>Coordinated capture.</strong> {r.coordinatedBy} relayed your position before {r.catcherName} closed
                in. Break line of sight — or cut the radio — before the alert lands.
              </span>
            </div>
          )}

          {r?.tacticalTip && (
            <div className="tip-box">
              <Lightbulb size={15} />
              <span>{r.tacticalTip}</span>
            </div>
          )}

          <div className="report-grid">
            <div className="report-field">
              <div className="report-label">
                <Clock size={9} style={{ verticalAlign: '-1px' }} /> Time elapsed
              </div>
              <div className="report-value mono">{formatClock(elapsed)}</div>
            </div>
            <div className="report-field">
              <div className="report-label">
                <Fingerprint size={9} style={{ verticalAlign: '-1px' }} /> Clues found
              </div>
              <div className="report-value mono">
                {found} / {totalClues}
              </div>
            </div>
          </div>
        </div>
        <div className="outcome-actions">
          <button className="btn-brass btn-crimson" onClick={onRetry} autoFocus data-testid="retry-btn">
            <RotateCcw size={16} /> RETRY FLOOR CHECKPOINT <kbd>Enter</kbd>
          </button>
          <button className="btn-ghost" onClick={onRestart} data-testid="restart-btn">
            <RefreshCw size={14} /> Restart full mission <kbd>R</kbd>
          </button>
        </div>
      </div>
    </div>
  );
}

/* ================================================================== */
/* Victory                                                             */
/* ================================================================== */

export function computeStealthGrade(stats: RunStats, cluesFound: number, totalClues: number) {
  let score = 100;
  score -= stats.alarmsTriggered * 16;
  score -= Math.min(20, stats.curiousTriggered * 2);
  score -= Math.min(12, stats.commsRelaysCompleted * 3);
  if (stats.radioSabotaged) score += 8;
  score -= Math.max(0, totalClues - cluesFound) * 4;
  score -= Math.min(18, Math.max(0, stats.elapsedSec - 540) / 25);
  score = Math.max(0, Math.min(110, score));
  const grade = score >= 92 ? 'S' : score >= 76 ? 'A' : score >= 58 ? 'B' : 'C';
  const title =
    grade === 'S'
      ? 'A Phantom in the Clockwork'
      : grade === 'A'
        ? 'Clean Infiltration'
        : grade === 'B'
          ? 'Ledger Secured, Feathers Ruffled'
          : 'Escaped by a Whisker';
  return { grade, title, score: Math.round(score) };
}

function VictoryScreen({ state, onRestart }: OutcomeProps) {
  const s = state.stats;
  const total = allClues().length;
  const found = state.player.discoveredClues.length;
  const g = computeStealthGrade(s, found, total);

  const rows: [string, string][] = [
    ['Time in the house', formatClock(s.elapsedSec)],
    ['Clues uncovered', `${found} / ${total}`],
    ['Alarms raised', String(s.alarmsTriggered)],
    ['Suspicions stirred', String(s.curiousTriggered)],
    ['Guard relays completed', String(s.commsRelaysCompleted)],
    ['Radio net sabotaged', s.radioSabotaged ? 'YES' : 'NO'],
    ['Portal peeks', String(s.peeksUsed)],
    ['Aether lens uses', String(s.aetherUses)],
    ['Coins tossed', String(s.coinsTossed)],
  ];

  useEffect(() => {
    const btn = document.querySelector<HTMLButtonElement>('[data-testid="play-again-btn"]');
    btn?.focus({ preventScroll: true });
  }, []);

  return (
    <div className="modal-backdrop outcome-backdrop victory" data-testid="victory-modal">
      <article className="gazette" role="dialog" aria-label="Victory">
        <header className="gz-masthead">
          <div className="gz-meta">
            <span>Vol. XLI · No. 1926</span>
            <span>Late City Edition</span>
            <span>Five Cents</span>
          </div>
          <h1 className="gz-name">THE MERIDIAN GAZETTE</h1>
          <div className="gz-tag">“All the News the Harbor Dares Not Print”</div>
        </header>
        <h2 className="gz-headline">Harbor Syndicate Exposed!</h2>
        <p className="gz-deck">Vance’s hidden ledger surfaces at dawn — names, payments and a clocktower full of secrets.</p>
        <div className="gz-columns">
          <div className="gz-story">
            <p>
              Before the bell of Meridian House could strike one, an unnamed operative slipped through the moonlit
              courtyard, past the clockwork hounds of the cistern and the signal men of the belfry, and climbed to the
              observatory dome where the late Mr. Vance had hidden his final account.
            </p>
            <p>
              The ledger, recovered from the heart of the Meridian Astrolabe, names every officer of the Harbor
              Syndicate. {s.radioSabotaged ? 'Witnesses report the house’s telegraph net fell silent mid-patrol. ' : ''}
              {s.alarmsTriggered === 0
                ? 'Not a single alarm was raised.'
                : `The watch raised ${s.alarmsTriggered} alarm${s.alarmsTriggered === 1 ? '' : 's'}, to no avail.`}{' '}
              The operative was last seen casting off into the fog.
            </p>
          </div>
          <div>
            <div className="gz-grade-box">
              <div className={`gz-grade ${g.grade}`} data-testid="stealth-grade">
                {g.grade}
              </div>
              <div>
                <div className="gz-grade-label">Stealth grade · {g.score} pts</div>
                <div className="gz-grade-title">{g.title}</div>
              </div>
            </div>
            <table className="gz-stats">
              <tbody>
                {rows.map(([k, v]) => (
                  <tr key={k}>
                    <td>{k}</td>
                    <td>{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="gz-actions">
          <button className="btn-brass" onClick={onRestart} data-testid="play-again-btn">
            <Newspaper size={16} /> PLAY AGAIN <kbd>Enter</kbd>
          </button>
        </div>
      </article>
    </div>
  );
}
