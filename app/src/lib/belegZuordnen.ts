// Beleg (PDF oder Foto) einem Tag zuordnen, OHNE geöffnetes DetailSheet - für Belege, die per
// Android-"Teilen" aus einer anderen App (Acrobat, DB Navigator, Gmail, Dateien ...) in die App
// kommen (Nutzerwunsch 14.12.2026, siehe lib/geteilteBelege.ts).
//
// Gleicher Ablauf und gleiche Absicherung wie handlePdfUpload/handlePhotoUpload im
// DetailSheet: erst Beleg speichern, dann Tageseintrag um die receiptId ergänzen, dazwischen
// ein pendingReceiptLinks-Vermerk, damit eine Unterbrechung keine Karteileiche hinterlässt.
// (Bewusst eigene Funktion statt das 738-Zeilen-DetailSheet umzubauen - dessen Aufteilung ist
// als eigene Aufgabe vorgemerkt, siehe PROJEKT_UEBERSICHT.md.)

import type { BelegFeld, BelegMeta, TagesEintrag } from '../core/types';
import type { KVStore } from '../store/types';
import { emptyEntry } from '../core/entry';
import { loadEntry, saveEntry, saveReceipt } from '../hooks/entryStorage';
import { markPendingReceiptLink, clearPendingReceiptLink } from './pendingReceiptLinks';
import { fileToDataURL, photoToPdf } from './pdf';
import { fmtEUR, toNumber } from '../core/formatters';
import { deutschlandticketErmitteln } from './deutschlandticket';

/** Gleiche Grenze wie beim PDF-Upload im DetailSheet. */
export const MAX_PDF_BYTES = 4.5 * 1024 * 1024;

export function istPdf(file: Pick<File, 'type' | 'name'>): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
}

export function istBild(file: Pick<File, 'type'>): boolean {
  return file.type.startsWith('image/');
}

/** Liefert eine Fehlermeldung, wenn die Datei nicht angenommen werden kann, sonst null. */
export function pruefeBelegDatei(file: Pick<File, 'type' | 'name' | 'size'>): string | null {
  if (istPdf(file)) return file.size > MAX_PDF_BYTES ? 'PDF zu groß (max. ca. 4,5 MB)' : null;
  if (istBild(file)) return null; // wird wie ein Belegfoto verkleinert und in ein PDF umgewandelt
  return 'Nur PDF-Dateien und Fotos werden unterstützt';
}

/** Vorschlag fürs Kostenfeld anhand des Dateinamens (DB-Ticket -> Transport usw.) - nur ein
 * Vorschlag, der Nutzer kann ihn im Dialog jederzeit ändern. */
export function feldVorschlag(namen: string[]): BelegFeld {
  const n = namen.join(' ').toLowerCase();
  if (/hotel|übernachtung|uebernachtung|booking|accor|ibis|motel|nh-/.test(n)) return 'hotel';
  if (/bahn|\bdb\b|ticket|fahrkarte|zug|flug|lufthansa|eurowings|taxi|uber|flixbus|ice\b|rail/.test(n)) return 'transport';
  if (/restaurant|bewirtung|essen|gastro/.test(n)) return 'bewirtung';
  return 'transport';
}

export interface BelegZuordnenErgebnis {
  rid: string;
  /** Der gespeicherte Tageseintrag inkl. neuer receiptId. */
  eintrag: TagesEintrag;
}

/** Optional mit dem Beleg zu übernehmende Werte (z.B. aus der KI-Erkennung, vom Nutzer bestätigt). */
export interface BelegWerte {
  /** Wird zum bisherigen Betrag des Kostenfelds ADDIERT (mehrere Tickets am selben Tag). */
  betrag?: number | null;
  /** Wird nur gesetzt, wenn der Tag noch keine Beschreibung hat - nie überschrieben. */
  beschreibung?: string;
  /** Nur Hotel: Frühstückstage laut Rechnung (aus der Erkennung) - für die Tagesprüfung. */
  fruehstueckTage?: string[];
}

/** Neuer Betrag eines Kostenfelds, wenn `betrag` hinzukommt (als Formular-String "62,40"). */
export function betragAddieren(bisher: string, betrag: number): string {
  return fmtEUR(toNumber(bisher) + betrag);
}

export async function belegZuTagSpeichern(
  store: KVStore, dateKey: string, file: File, feld: BelegFeld,
  werte: BelegWerte = {},
  /** Injizierbar für Tests (Foto -> PDF braucht Canvas). */
  umwandeln: { pdf: (f: File) => Promise<string>; foto: (f: File) => Promise<string> } = { pdf: fileToDataURL, foto: photoToPdf },
): Promise<BelegZuordnenErgebnis> {
  const fehler = pruefeBelegDatei(file);
  if (fehler) throw new Error(fehler);

  const pdf = istPdf(file);
  const dataUrl = pdf ? await umwandeln.pdf(file) : await umwandeln.foto(file);
  const name = pdf ? file.name : `${file.name.replace(/\.[^.]+$/, '') || 'Foto'}.pdf`;
  const rid = 'r' + Date.now() + Math.random().toString(36).slice(2, 7);
  const meta: BelegMeta = { id: rid, name, mime: 'application/pdf', dataUrl, createdAt: Date.now(), date: dateKey, feld };
  if (feld === 'hotel' && werte.fruehstueckTage) meta.fruehstueckTage = werte.fruehstueckTage;
  // Monatserster: Deutschlandticket-Rechnung gleich mit merken (Tagesprüfung).
  if (dateKey.endsWith('-01') && pdf) {
    const dt = await deutschlandticketErmitteln(meta);
    if (dt !== null) meta.deutschlandticket = dt;
  }

  markPendingReceiptLink(dateKey, rid);
  try {
    await saveReceipt(store, rid, meta);
  } catch (e) {
    clearPendingReceiptLink(dateKey, rid);
    throw e;
  }

  const [y, m, d] = dateKey.split('-').map(Number);
  const gespeichert = await loadEntry(store, dateKey);
  let vorher = gespeichert ?? emptyEntry(y, m, d);
  // Ein Reisebeleg (Transport/Hotel/Bewirtung) für einen noch LEEREN Arbeitstag heißt fast
  // immer "unterwegs" - emptyEntry() belegt aber Homeoffice vor, und im Homeoffice blendet
  // die Tagesansicht die Kostenfelder aus. Bestehende Einträge werden nie verändert.
  if (!gespeichert && vorher.typ === 'A' && (feld === 'transport' || feld === 'hotel' || feld === 'bewirtung')) {
    vorher = { ...vorher, ho: false };
  }
  const eintrag: TagesEintrag = { ...vorher, receiptIds: [...vorher.receiptIds, rid] };
  if (feld && werte.betrag && werte.betrag > 0) eintrag[feld] = betragAddieren(vorher[feld], werte.betrag);
  if (werte.beschreibung?.trim() && !vorher.beschreibung.trim()) eintrag.beschreibung = werte.beschreibung.trim();
  // Schlägt das fehl, bleibt der Vermerk stehen und repairPendingReceiptLinks holt die
  // Verknüpfung beim nächsten Start nach (Beleg selbst ist bereits sicher gespeichert).
  await saveEntry(store, dateKey, eintrag);
  clearPendingReceiptLink(dateKey, rid);
  return { rid, eintrag };
}
