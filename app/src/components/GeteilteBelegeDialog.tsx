import { useState } from 'react';
import { AlertTriangle, FileText, Image as ImageIcon, Loader2, Share2 } from 'lucide-react';
import { BELEG_FELD_LABEL } from '../core/constants';
import { dateKey } from '../core/holidays';
import { pruefeBelegDatei, istPdf, feldVorschlag } from '../lib/belegZuordnen';
import type { GeteilteDatei } from '../lib/geteilteBelege';
import type { BelegFeld } from '../core/types';

interface GeteilteBelegeDialogProps {
  dateien: GeteilteDatei[];
  /** Speichert alle (gültigen) Dateien für Tag + Kostenfeld. Wirft bei Fehler. */
  onZuordnen: (tag: string, feld: BelegFeld) => Promise<void>;
  /** Dialog schließen, Dateien bleiben für später erhalten. */
  onSpaeter: () => void;
  /** Dateien endgültig verwerfen. */
  onVerwerfen: () => void;
  heute?: Date;
}

const FELDER: BelegFeld[] = ['transport', 'hotel', 'bewirtung', 'sonstiges', ''];

function groesse(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Erscheint, wenn per Android-"Teilen" Belege in die App gekommen sind (siehe
 * lib/geteilteBelege.ts): Tag und Kostenfeld wählen, dann wie ein normaler Beleg speichern. */
export function GeteilteBelegeDialog({ dateien, onZuordnen, onSpaeter, onVerwerfen, heute = new Date() }: GeteilteBelegeDialogProps) {
  const [tag, setTag] = useState(dateKey(heute.getFullYear(), heute.getMonth() + 1, heute.getDate()));
  const [feld, setFeld] = useState<BelegFeld>(() => feldVorschlag(dateien.map((d) => d.datei.name)));
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [verwerfenFragen, setVerwerfenFragen] = useState(false);

  const gueltig = dateien.filter((d) => !pruefeBelegDatei(d.datei));
  const n = dateien.length;

  async function handleZuordnen() {
    setBusy(true);
    setFehler(null);
    try {
      await onZuordnen(tag, feld);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  const labelCls = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-text-muted';
  const feldCls = 'w-full min-w-0 rounded-lg border border-border bg-surface px-3 py-2.5 text-[15px] text-text focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

  return (
    <div id="geteiltDialog" role="dialog" aria-modal="true" aria-labelledby="geteiltTitel" className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 p-5">
      <div className="w-full max-w-[400px] rounded-2xl bg-surface-2 p-5 shadow-[0_20px_60px_rgba(0,0,0,0.5)]">
        <div className="mb-3 flex items-center gap-2 text-primary-strong">
          <Share2 size={20} strokeWidth={2.25} />
          <h2 id="geteiltTitel" className="m-0 text-[15px] font-bold text-text">
            {n === 1 ? 'Geteilten Beleg zuordnen' : `${n} geteilte Belege zuordnen`}
          </h2>
        </div>

        <ul className="m-0 mb-3.5 flex list-none flex-col gap-1.5 p-0">
          {dateien.map((d) => {
            const problem = pruefeBelegDatei(d.datei);
            return (
              <li key={d.schluessel} className="flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm">
                {istPdf(d.datei)
                  ? <FileText size={16} className="flex-shrink-0 text-primary-strong" strokeWidth={2.25} />
                  : <ImageIcon size={16} className="flex-shrink-0 text-primary-strong" strokeWidth={2.25} />}
                <span className="min-w-0 flex-1 truncate text-text">{d.datei.name}</span>
                <span className="flex-shrink-0 font-mono text-[11px] text-text-faint">{groesse(d.datei.size)}</span>
                {problem && <span className="sr-only">{problem}</span>}
                {problem && <AlertTriangle size={15} className="flex-shrink-0 text-danger" strokeWidth={2.25} aria-hidden="true" />}
              </li>
            );
          })}
        </ul>
        {gueltig.length < n && (
          <div className="mb-3 rounded-lg border border-danger/50 bg-danger-soft px-3 py-2 text-xs font-semibold text-danger">
            {n - gueltig.length} Datei{n - gueltig.length !== 1 ? 'en' : ''} kann nicht übernommen werden
            ({dateien.map((d) => pruefeBelegDatei(d.datei)).filter(Boolean)[0]}).
          </div>
        )}

        <div className="mb-3 grid grid-cols-2 gap-2.5">
          <div className="min-w-0">
            <label htmlFor="geteiltTag" className={labelCls}>Tag</label>
            <input id="geteiltTag" type="date" value={tag} onChange={(e) => setTag(e.target.value)} className={`${feldCls} px-2.5`} />
          </div>
          <div className="min-w-0">
            <label htmlFor="geteiltFeld" className={labelCls}>Kostenfeld</label>
            <select id="geteiltFeld" value={feld} onChange={(e) => setFeld(e.target.value as BelegFeld)} className={feldCls}>
              {FELDER.map((f) => <option key={f} value={f}>{f ? BELEG_FELD_LABEL[f] : 'keines'}</option>)}
            </select>
          </div>
        </div>
        <p className="m-0 mb-4 text-xs leading-relaxed text-text-muted">
          Danach öffnet sich der Tag, damit du den Betrag eintragen kannst. Fotos werden wie
          gewohnt in ein platzsparendes PDF umgewandelt.
        </p>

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
            disabled={busy || !tag || gueltig.length === 0}
            className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2.5 text-sm font-bold text-text-on-accent transition-colors hover:bg-primary-strong focus-visible:ring-2 focus-visible:ring-text focus-visible:outline-none disabled:opacity-50"
            onClick={handleZuordnen}
          >
            {busy ? <><Loader2 size={15} className="animate-spin" /> Speichere…</> : 'Zuordnen'}
          </button>
        </div>
        <div className="mt-3 text-center">
          {verwerfenFragen ? (
            <span className="text-xs text-text-muted">
              Wirklich verwerfen?{' '}
              <button id="geteiltVerwerfenJaBtn" className="min-h-11 px-2 font-bold text-danger" onClick={onVerwerfen}>Ja, verwerfen</button>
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
