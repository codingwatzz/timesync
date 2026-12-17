import { useEffect, useState } from 'react';
import { AlertTriangle, FileText, Image as ImageIcon, Loader2, Sparkles, Share2 } from 'lucide-react';
import { BELEG_FELD_LABEL } from '../core/constants';
import { dateKey } from '../core/holidays';
import { fmtEUR, toNumber, sanitizeAmountInput } from '../core/formatters';
import { pruefeBelegDatei, istPdf, feldVorschlag, betragAddieren } from '../lib/belegZuordnen';
import type { BelegWerte } from '../lib/belegZuordnen';
import type { BelegVorschlag } from '../lib/belegErkennung';
import type { GeteilteDatei } from '../lib/geteilteBelege';
import type { BelegFeld, TagesEintrag } from '../core/types';

export interface ZuordnungsWerte extends BelegWerte {
  tag: string;
  feld: BelegFeld;
}

interface GeteilteBelegeDialogProps {
  dateien: GeteilteDatei[];
  /** KI-Erkennung (lib/belegErkennung.ts). Fehlt sie oder schlägt sie fehl, wird von Hand ausgefüllt. */
  erkennen?: (datei: File) => Promise<BelegVorschlag>;
  /** Lädt den bestehenden Tageseintrag, um den bisherigen Betrag anzuzeigen. */
  ladeEintrag?: (tag: string) => Promise<TagesEintrag | null>;
  /** Speichert EINEN Beleg. Wirft bei Fehler. */
  onZuordnen: (datei: GeteilteDatei, werte: ZuordnungsWerte) => Promise<void>;
  /** Verwirft EINEN Beleg. */
  onVerwerfen: (datei: GeteilteDatei) => Promise<void> | void;
  /** Alle Belege bearbeitet - `letzterTag` ist der Tag des zuletzt gespeicherten Belegs. */
  onFertig: (letzterTag: string | null) => void;
  /** Dialog schließen, offene Belege bleiben für später erhalten. */
  onSpaeter: () => void;
  heute?: Date;
}

const FELDER: BelegFeld[] = ['transport', 'hotel', 'bewirtung', 'sonstiges', ''];

function groesse(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function fmtTag(key: string): string {
  const [y, m, d] = key.split('-');
  return `${d}.${m}.${y}`;
}

type Erkennung =
  | { status: 'laeuft' }
  | { status: 'fertig'; vorschlag: BelegVorschlag }
  | { status: 'fehler'; meldung: string }
  | { status: 'aus' };

/**
 * Zuordnungsdialog für Belege, die per Android-"Teilen" oder über "Beleg hinzufügen" kommen:
 * liest jeden Beleg per KI aus (Datum, Kostenfeld, Betrag, Beschreibung) und zeigt das als
 * Vorschlag. Der Nutzer prüft und bestätigt mit "OK, übernehmen" - erst dann wird gespeichert.
 * Mehrere Belege werden nacheinander abgearbeitet.
 */
export function GeteilteBelegeDialog(props: GeteilteBelegeDialogProps) {
  const { dateien, onFertig } = props;
  const [index, setIndex] = useState(0);
  const [letzterTag, setLetzterTag] = useState<string | null>(null);
  const aktuell = dateien[index];
  if (!aktuell) return null;

  function weiter(gespeicherterTag: string | null) {
    const naechsterLetzter = gespeicherterTag ?? letzterTag;
    if (gespeicherterTag) setLetzterTag(gespeicherterTag);
    if (index + 1 >= dateien.length) onFertig(naechsterLetzter);
    else setIndex(index + 1);
  }

  // key: jeder Beleg bekommt einen eigenen Schritt mit frischem Zustand
  return <BelegSchritt key={aktuell.schluessel} {...props} aktuell={aktuell} index={index} weiter={weiter} />;
}

interface BelegSchrittProps extends GeteilteBelegeDialogProps {
  aktuell: GeteilteDatei;
  index: number;
  weiter: (gespeicherterTag: string | null) => void;
}

function BelegSchritt({
  dateien, erkennen, ladeEintrag, onZuordnen, onVerwerfen, onSpaeter, heute = new Date(), aktuell, index, weiter,
}: BelegSchrittProps) {
  const heuteKey = dateKey(heute.getFullYear(), heute.getMonth() + 1, heute.getDate());
  const problem = pruefeBelegDatei(aktuell.datei);
  const [tag, setTag] = useState(heuteKey);
  const [feld, setFeld] = useState<BelegFeld>(() => feldVorschlag([aktuell.datei.name]));
  const [betrag, setBetrag] = useState('');
  const [beschreibung, setBeschreibung] = useState('');
  const [erkennung, setErkennung] = useState<Erkennung>({ status: erkennen && !problem ? 'laeuft' : 'aus' });
  const [bestehend, setBestehend] = useState<{ tag: string; eintrag: TagesEintrag | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [verwerfenFragen, setVerwerfenFragen] = useState(false);

  // KI-Erkennung einmal pro Beleg starten.
  useEffect(() => {
    if (!erkennen || pruefeBelegDatei(aktuell.datei)) return;
    let abgebrochen = false;
    erkennen(aktuell.datei)
      .then((v) => {
        if (abgebrochen) return;
        setErkennung({ status: 'fertig', vorschlag: v });
        if (v.datum) setTag(v.datum);
        setFeld(v.kostenfeld);
        // Fremdwährung NICHT als Euro-Betrag vorbelegen
        if (v.betrag != null && v.waehrung === 'EUR') setBetrag(fmtEUR(v.betrag));
        if (v.beschreibung) setBeschreibung(v.beschreibung);
      })
      .catch((e) => { if (!abgebrochen) setErkennung({ status: 'fehler', meldung: e instanceof Error ? e.message : String(e) }); });
    return () => { abgebrochen = true; };
  }, [aktuell, erkennen]);

  // Bisherigen Stand des gewählten Tages laden (für "bisher … → danach …").
  useEffect(() => {
    if (!ladeEintrag || !tag) return;
    let abgebrochen = false;
    ladeEintrag(tag).then((e) => { if (!abgebrochen) setBestehend({ tag, eintrag: e }); }).catch(() => {});
    return () => { abgebrochen = true; };
  }, [tag, ladeEintrag]);
  const bestehenderEintrag = bestehend && bestehend.tag === tag ? bestehend.eintrag : null;



  const betragZahl = toNumber(betrag);
  async function handleUebernehmen() {
    setBusy(true);
    setFehler(null);
    try {
      const fruehstueckTage = erkennung.status === 'fertig' ? erkennung.vorschlag.fruehstueckTage : undefined;
      await onZuordnen(aktuell, { tag, feld, betrag: feld && betragZahl > 0 ? betragZahl : null, beschreibung, fruehstueckTage });
      setBusy(false);
      weiter(tag);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  async function handleVerwerfen() {
    await onVerwerfen(aktuell);
    weiter(null);
  }

  const v = erkennung.status === 'fertig' ? erkennung.vorschlag : null;
  const bisher = bestehenderEintrag && feld ? toNumber(bestehenderEintrag[feld]) : 0;
  const labelCls = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-text-muted';
  const feldCls = 'w-full min-w-0 rounded-lg border border-border bg-surface px-3 py-2.5 text-[15px] text-text focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-60';
  const laeuft = erkennung.status === 'laeuft';

  return (
    <div id="geteiltDialog" role="dialog" aria-modal="true" aria-labelledby="geteiltTitel" className="fixed inset-0 z-[120] flex items-end justify-center bg-black/70 p-3 min-[420px]:items-center min-[420px]:p-5">
      <div className="max-h-[94vh] w-full max-w-[420px] overflow-y-auto rounded-2xl bg-surface-2 p-5 shadow-[0_20px_60px_rgba(0,0,0,0.5)]">
        <div className="mb-3 flex items-center gap-2 text-primary-strong">
          <Share2 size={20} strokeWidth={2.25} />
          <h2 id="geteiltTitel" className="m-0 flex-1 text-[15px] font-bold text-text">Beleg zuordnen</h2>
          {dateien.length > 1 && <span className="font-mono text-xs text-text-muted">{index + 1} von {dateien.length}</span>}
        </div>

        <div className="mb-3 flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm">
          {istPdf(aktuell.datei)
            ? <FileText size={16} className="flex-shrink-0 text-primary-strong" strokeWidth={2.25} />
            : <ImageIcon size={16} className="flex-shrink-0 text-primary-strong" strokeWidth={2.25} />}
          <span className="min-w-0 flex-1 truncate text-text">{aktuell.datei.name}</span>
          <span className="flex-shrink-0 font-mono text-[11px] text-text-faint">{groesse(aktuell.datei.size)}</span>
        </div>

        {problem && (
          <div className="mb-3 flex items-center gap-1.5 rounded-lg border border-danger/50 bg-danger-soft px-3 py-2 text-xs font-semibold text-danger">
            <AlertTriangle size={14} className="flex-shrink-0" strokeWidth={2.25} /> {problem}
          </div>
        )}

        {laeuft && (
          <div id="erkennungLaeuft" className="mb-3 flex items-center gap-2 rounded-lg bg-primary-soft px-3 py-2.5 text-[13px] text-primary-strong" aria-live="polite">
            <Loader2 size={15} className="animate-spin" /> Beleg wird ausgelesen…
          </div>
        )}
        {erkennung.status === 'fehler' && (
          <div id="erkennungFehler" className="mb-3 rounded-lg border border-border bg-surface px-3 py-2 text-xs leading-relaxed text-text-muted">
            Automatische Erkennung nicht möglich: {erkennung.meldung}. Bitte von Hand ausfüllen.
          </div>
        )}
        {v && (
          <div id="erkennungVorschlag" className={`mb-3 rounded-lg border px-3 py-2.5 text-xs leading-relaxed ${v.sicherheit === 'niedrig' ? 'border-warning/50 bg-warning-soft text-text' : 'border-primary/40 bg-primary-soft text-text'}`}>
            <div className="flex items-center gap-1.5 font-bold text-primary-strong">
              <Sparkles size={14} strokeWidth={2.25} /> {v.quelle === 'pdf' ? 'Aus dem PDF ausgelesen' : 'KI-Vorschlag'} – bitte prüfen
              <span className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-semibold ${v.sicherheit === 'hoch' ? 'bg-success-soft text-success' : v.sicherheit === 'mittel' ? 'bg-surface text-text-muted' : 'bg-warning-soft text-warning'}`}>
                Sicherheit {v.sicherheit}
              </span>
            </div>
            {v.belegart === 'hotel' && v.datum && v.datumBis && (
              <div className="mt-1">Hotel {fmtTag(v.datum)} – {fmtTag(v.datumBis)}{v.naechte ? ` (${v.naechte} ${v.naechte === 1 ? 'Nacht' : 'Nächte'})` : ''}: Gesamtbetrag am Anreisetag.</div>
            )}
            {v.waehrung !== 'EUR' && v.betrag != null && (
              <div className="mt-1 font-semibold text-warning">Betrag in {v.waehrung} ({v.betrag.toFixed(2).replace('.', ',')}) – bitte in Euro eintragen.</div>
            )}
            {!v.datum && <div className="mt-1 font-semibold text-warning">Datum nicht erkennbar – bitte wählen.</div>}
            {v.hinweis && <div className="mt-1 text-text-muted">{v.hinweis}</div>}
          </div>
        )}

        <div className="mb-3 grid grid-cols-2 gap-2.5">
          <div className="min-w-0">
            <label htmlFor="geteiltTag" className={labelCls}>Tag</label>
            <input id="geteiltTag" type="date" value={tag} disabled={laeuft} onChange={(e) => setTag(e.target.value)} className={`${feldCls} px-2.5`} />
          </div>
          <div className="min-w-0">
            <label htmlFor="geteiltFeld" className={labelCls}>Kostenfeld</label>
            <select id="geteiltFeld" value={feld} disabled={laeuft} onChange={(e) => setFeld(e.target.value as BelegFeld)} className={feldCls}>
              {FELDER.map((f) => <option key={f} value={f}>{f ? BELEG_FELD_LABEL[f] : 'keines'}</option>)}
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor="geteiltBetrag" className={labelCls}>Betrag €</label>
            <input
              id="geteiltBetrag" type="text" inputMode="decimal" placeholder="0,00" value={betrag} disabled={laeuft || !feld}
              onChange={(e) => setBetrag(sanitizeAmountInput(e.target.value))} className={`${feldCls} font-mono`}
            />
          </div>
          <div className="min-w-0 self-end pb-1 text-[11.5px] leading-snug text-text-muted" id="geteiltBisher">
            {feld && bisher > 0 && (
              <>Bisher {fmtEUR(bisher)} €<br />danach <strong className="text-text">{betragAddieren(String(bisher), betragZahl)} €</strong></>
            )}
          </div>
          <div className="col-span-2 min-w-0">
            <label htmlFor="geteiltBeschreibung" className={labelCls}>Beschreibung</label>
            <input
              id="geteiltBeschreibung" type="text" value={beschreibung} disabled={laeuft} maxLength={120}
              onChange={(e) => setBeschreibung(e.target.value)} className={feldCls} placeholder="z. B. ICE Mannheim → Berlin"
            />
            {bestehenderEintrag?.beschreibung?.trim() && (
              <div className="mt-1 text-[11px] text-text-faint">Der Tag hat schon eine Beschreibung – sie bleibt unverändert.</div>
            )}
          </div>
        </div>

        {fehler && (
          <div role="alert" className="mb-3 rounded-lg border border-danger/50 bg-danger-soft px-3 py-2 text-xs font-semibold text-danger">
            Speichern fehlgeschlagen: {fehler}
          </div>
        )}

        <div className="flex gap-2.5">
          <button
            id="geteiltSpaeterBtn"
            disabled={busy}
            className="min-h-11 flex-1 rounded-lg border border-border bg-surface px-3 py-2.5 text-sm font-bold text-text transition-colors hover:border-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none disabled:opacity-50"
            onClick={onSpaeter}
          >
            Später
          </button>
          <button
            id="geteiltZuordnenBtn"
            disabled={busy || laeuft || !tag || !!problem}
            className="flex min-h-11 flex-[1.4] items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2.5 text-sm font-bold text-text-on-accent transition-colors hover:bg-primary-strong focus-visible:ring-2 focus-visible:ring-text focus-visible:outline-none disabled:opacity-50"
            onClick={handleUebernehmen}
          >
            {busy ? <><Loader2 size={15} className="animate-spin" /> Speichere…</> : 'OK, übernehmen'}
          </button>
        </div>
        <div className="mt-2 text-center">
          {verwerfenFragen ? (
            <span className="text-xs text-text-muted">
              Diesen Beleg wirklich verwerfen?{' '}
              <button id="geteiltVerwerfenJaBtn" className="min-h-11 px-2 font-bold text-danger" onClick={handleVerwerfen}>Ja, verwerfen</button>
              <button className="min-h-11 px-2 font-semibold text-text-muted" onClick={() => setVerwerfenFragen(false)}>Nein</button>
            </span>
          ) : (
            <button id="geteiltVerwerfenBtn" disabled={busy} className="min-h-11 px-2 text-xs font-semibold text-text-muted underline-offset-2 hover:underline" onClick={() => setVerwerfenFragen(true)}>
              Nicht speichern, verwerfen
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
