import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, ImageDown, Loader2 } from 'lucide-react';
import {
  ZEITRAUM_PRESETS, berechneMehrarbeit, zeitraumFuerPreset, fmtStunden, fmtDezimal, fmtDatum,
  MAX_ZEITRAUM_TAGE, SOLL_MINUTEN_PRO_WOCHE, parseKey, UEBER_SOLL_SCHWELLE_PROZENT, kwBereich,
} from '../core/mehrarbeit';
import type { ZeitraumPreset } from '../core/mehrarbeit';
import { SOLL_MINUTEN_PRO_ARBEITSTAG } from '../core/arbeitszeit';
import { dateKey } from '../core/holidays';
import { SPESEN_NAME_VOLL, SPESEN_NAME_DATEI } from '../core/constants';
import {
  balkenGeometrie, kumuliertGeometrie, buildMehrarbeitSvg, svgZuPng, GRAFIK_BREITE, GRAFIK_HOEHE,
} from '../lib/mehrarbeitGrafik';
import { triggerDownload } from '../lib/download';
import type { Rahmen } from '../lib/mehrarbeitGrafik';
import { useZeitraumEntries } from '../hooks/useZeitraumEntries';
import type { KVStore } from '../store/types';

interface MehrarbeitViewProps {
  store: KVStore | null;
  onBack: () => void;
  showToast: (msg: string) => void;
  /** Injizierbar für Tests (Standard: jetzt). */
  heute?: Date;
}

const WOCHENTAG_KURZ = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

const BALKEN_RAHMEN: Rahmen = { breite: 340, hoehe: 210, links: 34, rechts: 4, oben: 18, unten: 24 };
const KUMULIERT_RAHMEN: Rahmen = { breite: 340, hoehe: 180, links: 42, rechts: 10, oben: 22, unten: 24 };

function keyVon(d: Date): string {
  return dateKey(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/** Mehrarbeit-Auswertung (Nutzerwunsch 14.12.2026): Ist-Arbeitszeit gegenüber dem
 * vertraglichen Soll über einen frei wählbaren Zeitraum - als Grafik für ein Personalgespräch,
 * inkl. Download als 16:9-PNG. Berechnung: core/mehrarbeit.ts, Diagramm-Geometrie und PNG:
 * lib/mehrarbeitGrafik.ts. */
export function MehrarbeitView({ store, onBack, showToast, heute = new Date() }: MehrarbeitViewProps) {
  const [preset, setPreset] = useState<ZeitraumPreset>('letzte3Monate');
  const vorschlag = zeitraumFuerPreset('eigener', heute);
  const [eigenVon, setEigenVon] = useState(vorschlag.von);
  const [eigenBis, setEigenBis] = useState(vorschlag.bis);
  const [erstelltBild, setErstelltBild] = useState(false);
  const [bildTrotzdem, setBildTrotzdem] = useState(false);

  const gestern = new Date(heute.getFullYear(), heute.getMonth(), heute.getDate() - 1);
  const gesternKey = keyVon(gestern);
  const { von, bis } = preset === 'eigener'
    ? { von: eigenVon, bis: eigenBis > gesternKey ? gesternKey : eigenBis }
    : zeitraumFuerPreset(preset, heute);
  const ungueltig = !von || !bis || bis < von;

  const { entries, loading, fortschritt, error } = useZeitraumEntries(store, ungueltig ? '' : von, ungueltig ? '' : bis);
  const a = useMemo(() => berechneMehrarbeit(von, bis, entries), [von, bis, entries]);

  const g1 = balkenGeometrie(a.perioden, BALKEN_RAHMEN);
  const g2 = kumuliertGeometrie(a.perioden, KUMULIERT_RAHMEN);
  const einheit = a.gruppierung === 'tag' ? 'Tag' : a.gruppierung === 'woche' ? 'Woche' : 'Monat';
  const einheitPlural = a.gruppierung === 'tag' ? 'Tage' : a.gruppierung === 'woche' ? 'Wochen' : 'Monate';
  const einheitDativ = a.gruppierung === 'tag' ? 'Tagen' : a.gruppierung === 'woche' ? 'Wochen' : 'Monaten';
  // Tages-Labels ("Mo 07.12.") sind für 7 Balken auf Handybreite zu lang -> "Mo 07".
  const kurzLabel = (l: string) => (a.gruppierung === 'tag' ? l.slice(0, 5) : l);
  const zeigeWerte = !loading && !error && !ungueltig;
  const ortTage = a.hoTage + a.externTage;
  const pctTage = (n: number, von: number) => `${fmtDezimal(von > 0 ? (n / von) * 100 : 0, 0)} %`;
  const ortProzent = (n: number) => pctTage(n, ortTage);
  const maxOrtTage = Math.max(1, ...a.perioden.map((p) => p.hoTage + p.externTage));
  const positiv = a.mehrarbeit >= 0;

  async function handleBild() {
    setErstelltBild(true);
    setBildTrotzdem(false);
    try {
      const svg = buildMehrarbeitSvg(a, { name: SPESEN_NAME_VOLL, erstellt: heute });
      const png = await svgZuPng(svg, GRAFIK_BREITE, GRAFIK_HOEHE);
      triggerDownload(png, `Mehrarbeit_${a.von}_bis_${a.bis}_${SPESEN_NAME_DATEI}.png`);
      showToast('Grafik heruntergeladen');
    } catch (e) {
      showToast(`Fehler: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setErstelltBild(false);
    }
  }

  const chipCls = (aktiv: boolean) =>
    `min-h-9 rounded-full border px-3 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none ${
      aktiv ? 'border-primary bg-primary text-text-on-accent' : 'border-border bg-surface text-text-muted hover:text-text'
    }`;
  const kachelCls = 'rounded-xl border border-border bg-surface px-3 py-2.5';
  const kachelLabel = 'text-[10px] uppercase tracking-wide text-text-muted';
  const kachelWert = 'mt-0.5 font-mono text-[17px] font-bold text-text';

  return (
    <div id="mehrarbeitView" className="px-4 pb-10 pt-4">
      <button
        id="mehrarbeitBackBtn"
        className="mb-1.5 flex min-h-11 items-center gap-1 text-sm font-semibold text-primary transition-colors hover:text-primary-strong"
        onClick={onBack}
      >
        <ArrowLeft size={15} strokeWidth={2.25} /> Zurück
      </button>
      <h2 className="m-0 text-[18px] font-bold text-text">Mehrarbeit</h2>
      <p className="mt-1 mb-0 text-xs leading-relaxed text-text-muted">
        Tatsächliche Arbeitszeit im Vergleich zum Soll ({fmtStunden(SOLL_MINUTEN_PRO_ARBEITSTAG)} h je Arbeitstag).
        Gleitfrei zählt als Überstundenabbau, Urlaub, Krank und Feiertage haben kein Soll.
      </p>

      <div className="mt-3.5 flex flex-wrap gap-2" role="group" aria-label="Zeitraum">
        {ZEITRAUM_PRESETS.map((p) => (
          <button
            key={p.id}
            data-preset={p.id}
            aria-pressed={preset === p.id}
            className={chipCls(preset === p.id)}
            onClick={() => { setPreset(p.id); setBildTrotzdem(false); }}
          >
            {p.label}
          </button>
        ))}
      </div>

      {preset === 'eigener' && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-[11px] text-text-muted">
            Von
            <input
              id="mehrarbeitVon" type="date" value={eigenVon} max={gesternKey}
              onChange={(e) => { setEigenVon(e.target.value); setBildTrotzdem(false); }}
              className="h-10 rounded-lg border border-border bg-surface-2 px-2.5 font-mono text-sm text-text"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-text-muted">
            Bis
            <input
              id="mehrarbeitBis" type="date" value={eigenBis} max={gesternKey}
              onChange={(e) => { setEigenBis(e.target.value); setBildTrotzdem(false); }}
              className="h-10 rounded-lg border border-border bg-surface-2 px-2.5 font-mono text-sm text-text"
            />
          </label>
        </div>
      )}

      <div id="mehrarbeitZeitraum" className="mt-3 font-mono text-xs text-text-muted">
        {ungueltig
          ? 'Bitte einen gültigen Zeitraum wählen („Bis“ nach „Von“, spätestens gestern).'
          : `${kwBereich(von, bis)} · ${fmtDatum(von)} – ${fmtDatum(bis)} · ${a.perioden.length} ${a.perioden.length === 1 ? einheit : einheitPlural}`
            + (a.periodenOhneSoll > 0 && !loading ? `, davon ${a.periodenOhneSoll} ohne Soll (${a.gruppierung === 'tag' ? 'Wochenende/frei' : 'Urlaub/krank/frei'})` : '')
            + (a.anzahlTage >= MAX_ZEITRAUM_TAGE ? ' (auf 2 Jahre begrenzt)' : '')}
      </div>

      {error && (
        <div className="mt-3 rounded-lg border border-danger/40 bg-danger-soft px-3 py-2.5 text-xs font-semibold text-danger">
          Laden fehlgeschlagen: {error}
        </div>
      )}

      {loading && (
        <div className="mt-6 flex items-center justify-center gap-2 text-sm text-text-muted" aria-live="polite">
          <Loader2 size={16} className="animate-spin" /> Lade Arbeitszeiten… {Math.round(fortschritt * 100)} %
        </div>
      )}

      {zeigeWerte && (
        <>
          {a.tageOhneZeit.length > 0 && (
            <div
              id="mehrarbeitOhneZeitWarn"
              role="alert"
              className="mt-3.5 rounded-xl border-2 border-danger bg-danger-soft px-3.5 py-3 text-danger"
            >
              <div className="flex items-center gap-2 text-[15px] font-bold">
                <AlertTriangle size={20} className="flex-shrink-0" strokeWidth={2.5} />
                {a.tageOhneZeit.length} Arbeitstag{a.tageOhneZeit.length !== 1 ? 'e' : ''} mit 0 Stunden
              </div>
              <p className="m-0 mt-1.5 text-[12.5px] leading-relaxed text-text">
                {a.tageOhneZeit.length !== 1 ? 'Diese Tage sind' : 'Dieser Tag ist'} als Arbeitstag markiert, aber ohne Arbeitszeit.
                Das senkt die Mehrarbeit um je {fmtStunden(SOLL_MINUTEN_PRO_ARBEITSTAG)} h
                (zusammen {fmtStunden(a.tageOhneZeit.length * SOLL_MINUTEN_PRO_ARBEITSTAG)} h). Vor dem Zeigen bitte
                Zeit nachtragen oder als Urlaub, Krank, Gleitfrei o. Ä. markieren.
              </p>
              <ul className="m-0 mt-2 flex list-none flex-wrap gap-1.5 p-0">
                {a.tageOhneZeit.map((k) => (
                  <li key={k} className="rounded-md bg-danger px-2 py-0.5 font-mono text-[12px] font-semibold text-text-on-accent">
                    {WOCHENTAG_KURZ[parseKey(k).getDay()]} {fmtDatum(k)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <section className="mt-3.5 rounded-2xl border border-border bg-surface px-4 py-4">
            <div className={kachelLabel}>Mehrarbeit im Zeitraum</div>
            <div
              id="mehrarbeitSumme"
              className={`mt-1 font-mono text-[40px] font-bold leading-none ${positiv ? 'text-warning' : 'text-text'}`}
            >
              {fmtStunden(a.mehrarbeit, true)}<span className="text-[18px] font-medium text-text-muted"> h</span>
            </div>
            <div className="mt-2 text-[13px] leading-relaxed text-text-muted">
              {a.gesamtSoll > 0 && (
                <><span className="font-semibold text-text">{a.prozent >= 0 ? '+' : '−'}{fmtDezimal(Math.abs(a.prozent))} %</span> gegenüber dem Soll · </>
              )}
              entspricht <span className="font-semibold text-text">{fmtDezimal(a.zusaetzlicheArbeitstage)}</span> zusätzlichen Arbeitstagen
            </div>
            {a.gleittage > 0 && (
              <div id="mehrarbeitGleittage" className="mt-1 text-[12px] text-text-faint">
                bereits abgezogen: {a.gleittage} Gleittag{a.gleittage !== 1 ? 'e' : ''} (−{fmtStunden(a.gleittage * SOLL_MINUTEN_PRO_ARBEITSTAG)} h)
              </div>
            )}
          </section>

          <section className="mt-2 grid grid-cols-2 gap-2">
            <div className={kachelCls}>
              <div className={kachelLabel}>Ist gesamt</div>
              <div className={kachelWert}>{fmtStunden(a.gesamtIst)} h</div>
            </div>
            <div className={kachelCls}>
              <div className={kachelLabel}>Soll gesamt</div>
              <div className={kachelWert}>{fmtStunden(a.gesamtSoll)} h</div>
            </div>
            <div className={kachelCls}>
              <div className={kachelLabel}>Ø je Arbeitswoche</div>
              <div className={kachelWert}>{fmtStunden(a.mehrProArbeitswoche, true)} h</div>
              <div className="mt-0.5 text-[10.5px] text-text-faint">je {fmtStunden(SOLL_MINUTEN_PRO_WOCHE)} h Soll</div>
            </div>
            <div className={kachelCls}>
              <div className={kachelLabel}>&gt; {UEBER_SOLL_SCHWELLE_PROZENT} % über Soll</div>
              <div className={kachelWert}>
                {a.periodenUeberSoll} <span className="text-[12px] font-normal text-text-muted">von {a.periodenGewertet} {einheitDativ}</span>
              </div>
              {a.periodenOhneSoll > 0 && (
                <div id="mehrarbeitOhneSollHinweis" className="mt-0.5 text-[10.5px] text-text-faint">
                  {a.periodenOhneSoll} ohne Soll nicht gezählt
                </div>
              )}
            </div>
          </section>


          <section className="mt-3.5 rounded-2xl border border-border bg-surface px-3 pb-2.5 pt-3.5">
            <h3 className="m-0 mb-2 px-1 text-sm font-semibold text-text">Ist und Soll je {einheit}</h3>
            <svg role="img" aria-label={`Balkendiagramm: Ist-Arbeitszeit je ${einheit} mit Soll-Marke`} width="100%" viewBox={`0 0 ${BALKEN_RAHMEN.breite} ${BALKEN_RAHMEN.hoehe}`} className="block">
              {g1.striche.map((s) => (
                <g key={s.wert}>
                  <line x1={BALKEN_RAHMEN.links} x2={BALKEN_RAHMEN.breite} y1={s.y} y2={s.y} className="stroke-border" strokeWidth={1} />
                  <text x={BALKEN_RAHMEN.links - 5} y={s.y + 3.5} textAnchor="end" fontSize={9.5} className="fill-text-faint font-mono">{s.label}</text>
                </g>
              ))}
              {g1.balken.map((b, i) => (
                <g key={i}>
                  {b.ueberSoll ? (
                    <>
                      <rect x={b.x} y={b.sollY} width={b.w} height={b.basis - b.sollY} className="fill-primary" />
                      <rect x={b.x} y={b.istY} width={b.w} height={b.sollY - b.istY} className="fill-warning" />
                    </>
                  ) : (
                    <>
                      <rect x={b.x} y={b.istY} width={b.w} height={b.basis - b.istY} className="fill-primary" />
                      {b.sollY < b.istY && (
                        <rect x={b.x + 0.75} y={b.sollY} width={Math.max(0, b.w - 1.5)} height={b.istY - b.sollY} fill="none" className="stroke-text-faint" strokeWidth={1.25} strokeDasharray="3 2" />
                      )}
                    </>
                  )}
                  {b.periode.gleittage > 0 && (
                    <text x={b.cx} y={b.basis - 4} textAnchor="middle" fontSize={8} fontWeight={700} className={b.basis - b.istY > 14 ? 'fill-text-on-accent' : 'fill-text-faint'}>G</text>
                  )}
                  {b.periode.soll === 0 && b.periode.ist === 0 && a.gruppierung !== 'tag' && (
                    <text x={b.cx} y={b.basis - 6} textAnchor="middle" fontSize={8} fontStyle="italic" className="fill-text-faint">frei</text>
                  )}
                  <line x1={b.x - 2} x2={b.x + b.w + 2} y1={b.sollY} y2={b.sollY} className="stroke-text" strokeWidth={2} strokeLinecap="round" />
                  {i % g1.labelJedes === 0 && (
                    <text x={b.cx} y={BALKEN_RAHMEN.hoehe - 8} textAnchor="middle" fontSize={a.perioden.length > 8 ? 8.5 : 10} className="fill-text-muted">{kurzLabel(b.label)}</text>
                  )}
                </g>
              ))}
            </svg>
            <div className="mt-1.5 flex flex-wrap gap-x-3.5 gap-y-1 px-1 text-[11px] text-text-muted">
              <span className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-sm bg-primary" />bis Soll</span>
              <span className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-sm bg-warning" />Mehrarbeit</span>
              <span className="flex items-center gap-1.5"><span className="inline-block h-[3px] w-3.5 rounded-sm bg-text" />Soll</span>
              {a.gleittage > 0 && <span className="flex items-center gap-1.5"><span className="font-bold text-text">G</span>= enthält Gleittag (Überstundenabbau)</span>}
            </div>
          </section>

          <section className="mt-3 rounded-2xl border border-border bg-surface px-3 pb-2.5 pt-3.5">
            <h3 className="m-0 mb-2 px-1 text-sm font-semibold text-text">Mehrarbeit aufsummiert</h3>
            <svg role="img" aria-label="Liniendiagramm: aufsummierte Mehrarbeit" width="100%" viewBox={`0 0 ${KUMULIERT_RAHMEN.breite} ${KUMULIERT_RAHMEN.hoehe}`} className="block">
              {g2.striche.map((s) => (
                <g key={s.wert}>
                  <line x1={KUMULIERT_RAHMEN.links} x2={KUMULIERT_RAHMEN.breite - KUMULIERT_RAHMEN.rechts} y1={s.y} y2={s.y} className={s.wert === 0 ? 'stroke-text-faint' : 'stroke-border'} strokeWidth={1} />
                  <text x={KUMULIERT_RAHMEN.links - 5} y={s.y + 3.5} textAnchor="end" fontSize={9.5} className="fill-text-faint font-mono">{s.label}</text>
                </g>
              ))}
              {g2.flaeche && <path d={g2.flaeche} className="fill-warning" fillOpacity={0.16} />}
              {g2.linie && <path d={g2.linie} fill="none" className="stroke-warning" strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />}
              {g2.punkte.map((p, i) => (
                <g key={i}>
                  {g2.punkte.length <= 26 && <circle cx={p.x} cy={p.y} r={2.75} className="fill-warning" />}
                  {i % g2.labelJedes === 0 && (
                    <text x={p.x} y={KUMULIERT_RAHMEN.hoehe - 8} textAnchor="middle" fontSize={a.perioden.length > 8 ? 8.5 : 10} className="fill-text-muted">{kurzLabel(p.label)}</text>
                  )}
                </g>
              ))}
            </svg>
          </section>

          <section id="arbeitsortSection" className="mt-3 rounded-2xl border border-border bg-surface px-4 pb-3 pt-3.5">
            <h3 className="m-0 text-sm font-semibold text-text">Homeoffice &amp; extern</h3>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-surface-2 px-3 py-2.5">
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-text-muted">
                  <span className="inline-block size-2.5 rounded-sm bg-primary" />Homeoffice
                </div>
                <div id="hoTageGesamt" className="mt-0.5 font-mono text-[17px] font-bold text-text">
                  {a.hoTage} <span className="text-[12px] font-normal text-text-muted">Tage</span>
                </div>
                <div className="text-[12px] text-text-muted">{ortProzent(a.hoTage)} der Arbeitstage</div>
              </div>
              <div className="rounded-xl bg-surface-2 px-3 py-2.5">
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-text-muted">
                  <span className="inline-block size-2.5 rounded-sm bg-info" />Extern / vor Ort
                </div>
                <div id="externTageGesamt" className="mt-0.5 font-mono text-[17px] font-bold text-text">
                  {a.externTage} <span className="text-[12px] font-normal text-text-muted">Tage</span>
                </div>
                <div className="text-[12px] text-text-muted">{ortProzent(a.externTage)} der Arbeitstage</div>
              </div>
            </div>

            {a.gruppierung !== 'tag' && a.perioden.length > 1 && (
              <div className="mt-3.5 flex flex-col gap-1.5">
                <div className="text-[11px] text-text-muted">Tage je {einheit}</div>
                {a.perioden.map((p, i) => {
                  const summe = p.hoTage + p.externTage;
                  return (
                    <div key={i} className="flex items-center gap-2 text-[11.5px]">
                      <span className="w-12 flex-shrink-0 text-text-muted">{p.label}</span>
                      <span className="flex h-3.5 flex-1 overflow-hidden rounded bg-surface-2" aria-hidden="true">
                        <span className="h-full bg-primary" style={{ width: `${(p.hoTage / maxOrtTage) * 100}%` }} />
                        <span className="h-full bg-info" style={{ width: `${(p.externTage / maxOrtTage) * 100}%` }} />
                      </span>
                      <span className="w-[74px] flex-shrink-0 text-right font-mono text-text">
                        {summe === 0 ? <span className="text-text-faint">–</span> : <>{p.hoTage} <span className="text-text-faint">/</span> {p.externTage}</>}
                      </span>
                    </div>
                  );
                })}
                <div className="text-right text-[10.5px] text-text-faint">Homeoffice / extern</div>
              </div>
            )}

            <div className="mt-3.5 overflow-hidden rounded-xl border border-border">
              <div className="grid grid-cols-[1.6fr_1fr_1fr] border-b border-border bg-surface-2 px-3 py-2 text-[10px] uppercase tracking-wide text-text-muted">
                <span>Monat</span><span className="text-right">Homeoffice</span><span className="text-right">Extern</span>
              </div>
              {a.arbeitsortProMonat.map((m) => (
                <div key={m.label} className="grid grid-cols-[1.6fr_1fr_1fr] items-baseline border-b border-surface-2 px-3 py-2 text-[12.5px] last:border-b-0">
                  <span className="text-text">{m.label}</span>
                  <span className="text-right font-mono text-text">
                    {m.tage ? `${pctTage(m.hoTage, m.tage)}` : '–'}
                    <span className="block text-[10.5px] text-text-faint">{m.hoTage} Tage</span>
                  </span>
                  <span className="text-right font-mono text-text">
                    {m.tage ? `${pctTage(m.externTage, m.tage)}` : '–'}
                    <span className="block text-[10.5px] text-text-faint">{m.externTage} Tage</span>
                  </span>
                </div>
              ))}
            </div>
            <p className="m-0 mt-2 text-[10.5px] leading-relaxed text-text-faint">
              Gezählt werden Tage mit erfasster Arbeitszeit (Homeoffice) bzw. Arbeitstage mit „nicht
              Homeoffice“ (extern). Urlaub, Krank und freie Tage zählen nicht mit.
            </p>
          </section>

          <button
            id="mehrarbeitBildBtn"
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-primary py-3.5 text-[15px] font-bold text-text-on-accent transition-colors hover:bg-primary-strong disabled:opacity-60"
            onClick={() => {
              // Bei Arbeitstagen mit 0 h erst nach ausdrücklicher Bestätigung (zweites Tippen).
              if (a.tageOhneZeit.length > 0 && !bildTrotzdem) { setBildTrotzdem(true); return; }
              void handleBild();
            }}
            disabled={erstelltBild || a.perioden.length === 0}
          >
            {erstelltBild
              ? <><Loader2 size={16} className="animate-spin" strokeWidth={2.25} /> Wird erstellt…</>
              : <><ImageDown size={16} strokeWidth={2.25} /> Als Bild speichern (PNG, 16:9)</>}
          </button>
          {bildTrotzdem && a.tageOhneZeit.length > 0 && !erstelltBild && (
            <div id="mehrarbeitBildBestaetigen" className="mt-2 rounded-lg border-2 border-danger bg-danger-soft px-3 py-2.5 text-[12.5px] leading-relaxed text-text">
              <strong className="text-danger">Noch {a.tageOhneZeit.length} Arbeitstag{a.tageOhneZeit.length !== 1 ? 'e' : ''} mit 0 Stunden</strong> (siehe oben).
              Erneut tippen, um das Bild trotzdem zu speichern.
            </div>
          )}

          <section className="mt-4 overflow-hidden rounded-2xl border border-border bg-surface">
            <div className="grid grid-cols-[1.5fr_1fr_1fr_1fr] border-b border-border px-3.5 py-2.5 text-[10px] uppercase tracking-wide text-text-muted">
              <span>{einheit}</span><span className="text-right">Ist</span><span className="text-right">Soll</span><span className="text-right">Mehr</span>
            </div>
            {a.perioden.slice().reverse().map((p, i) => (
              <div key={i} className="grid grid-cols-[1.5fr_1fr_1fr_1fr] items-center border-b border-surface-2 px-3.5 py-2 font-mono text-[12.5px] last:border-b-0">
                <span className="font-sans">
                  <span className="font-semibold text-text">{p.label}</span>
                  {a.gruppierung !== 'tag' && <span className="block text-[10.5px] text-text-faint">{p.langLabel}</span>}
                  {p.soll === 0 && p.ist === 0 && a.gruppierung !== 'tag' && <span className="block text-[10.5px] text-text-faint">ohne Soll – nicht gezählt</span>}
                  {p.gleittage > 0 && <span className="block text-[10.5px] text-text-faint">{a.gruppierung === 'tag' ? 'Gleittag' : `inkl. ${p.gleittage} Gleittag${p.gleittage !== 1 ? 'e' : ''}`}</span>}
                </span>
                <span className="text-right text-text">{fmtStunden(p.ist)}</span>
                <span className="text-right text-text-muted">{fmtStunden(p.soll)}</span>
                <span className={`text-right font-semibold ${p.mehr > 0 ? 'text-warning' : 'text-text-muted'}`}>{fmtStunden(p.mehr, true)}</span>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
