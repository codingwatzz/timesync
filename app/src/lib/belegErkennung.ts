// KI-Belegerkennung (Nutzerwunsch 14.12.2026): schickt einen Beleg an die Appwrite Function
// "beleg-erkennung" (functions/beleg-erkennung), die Claude Datum, Art, Kostenfeld, Betrag und
// Beschreibung auslesen lässt. Das Ergebnis ist nur ein VORSCHLAG für den Zuordnungsdialog -
// gespeichert wird erst nach Bestätigung durch den Nutzer.
//
// Vor dem Senden wird die Datei verkleinert: Fotos auf max. 1800 px als JPEG, PDFs bei Bedarf
// auf die ersten 3 Seiten - das hält die Anfrage klein (Größenlimit der Function-Ausführung)
// und reicht für Bahntickets und Hotelrechnungen.

import { Client, Functions, ExecutionMethod } from 'appwrite';
import { APPWRITE_CONFIG, BELEG_ERKENNUNG_FUNCTION_ID } from '../appwriteConfig';
import type { BelegFeld } from '../core/types';
import { istPdf } from './belegZuordnen';

export interface BelegVorschlag {
  belegart: string;
  kostenfeld: Exclude<BelegFeld, ''>;
  /** YYYY-MM-DD oder null, wenn nicht erkennbar */
  datum: string | null;
  datumBis: string | null;
  betrag: number | null;
  waehrung: string;
  beschreibung: string;
  naechte: number | null;
  sicherheit: 'hoch' | 'mittel' | 'niedrig';
  hinweis: string;
}

export interface ErkennungsAnfrage {
  mime: string;
  daten: string; // base64
  dateiname: string;
  heute: string;
}

/** Führt die Function aus und liefert Statuscode + Antworttext. Injizierbar für Tests. */
export type Ausfuehrer = (body: string) => Promise<{ status: number; body: string }>;

const MAX_BASE64 = 5_500_000;
const MAX_BILD_PX = 1800;

let standardAusfuehrer: Ausfuehrer | null = null;
function appwriteAusfuehrer(): Ausfuehrer {
  if (!standardAusfuehrer) {
    const functions = new Functions(new Client().setEndpoint(APPWRITE_CONFIG.endpoint).setProject(APPWRITE_CONFIG.projectId));
    standardAusfuehrer = async (body) => {
      const ex = await functions.createExecution({
        functionId: BELEG_ERKENNUNG_FUNCTION_ID, body, async: false, xpath: '/', method: ExecutionMethod.POST,
        headers: { 'content-type': 'application/json' },
      });
      return { status: ex.responseStatusCode, body: ex.responseBody };
    };
  }
  return standardAusfuehrer;
}

function bytesZuBase64(bytes: Uint8Array): string {
  let s = '';
  const stueck = 0x8000;
  for (let i = 0; i < bytes.length; i += stueck) s += String.fromCharCode(...bytes.subarray(i, i + stueck));
  return btoa(s);
}

async function pdfVorbereiten(file: File): Promise<{ mime: string; daten: string }> {
  let bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    if (doc.getPageCount() > 3) {
      const kurz = await PDFDocument.create();
      const seiten = await kurz.copyPages(doc, [0, 1, 2]);
      seiten.forEach((p) => kurz.addPage(p));
      bytes = new Uint8Array(await kurz.save());
    }
  } catch {
    // PDF nicht lesbar/verschlüsselt -> unverändert senden, Claude versucht es trotzdem
  }
  return { mime: 'application/pdf', daten: bytesZuBase64(bytes) };
}

async function bildVorbereiten(file: File): Promise<{ mime: string; daten: string }> {
  let bild: ImageBitmap;
  try {
    bild = await createImageBitmap(file);
  } catch {
    throw new Error('Bildformat wird für die Erkennung nicht unterstützt');
  }
  const faktor = Math.min(1, MAX_BILD_PX / Math.max(bild.width, bild.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bild.width * faktor);
  canvas.height = Math.round(bild.height * faktor);
  canvas.getContext('2d')!.drawImage(bild, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((ok, fehler) => canvas.toBlob((b) => (b ? ok(b) : fehler(new Error('Bild konnte nicht verkleinert werden'))), 'image/jpeg', 0.85));
  return { mime: 'image/jpeg', daten: bytesZuBase64(new Uint8Array(await blob.arrayBuffer())) };
}

export async function anfrageVorbereiten(file: File, heute: Date): Promise<ErkennungsAnfrage> {
  const { mime, daten } = istPdf(file) ? await pdfVorbereiten(file) : await bildVorbereiten(file);
  if (daten.length > MAX_BASE64) throw new Error('Datei zu groß für die automatische Erkennung');
  const pad = (n: number) => String(n).padStart(2, '0');
  return { mime, daten, dateiname: file.name, heute: `${heute.getFullYear()}-${pad(heute.getMonth() + 1)}-${pad(heute.getDate())}` };
}

/** Wertet die Antwort der Function aus; wirft mit verständlicher Meldung bei Fehlern. */
export function antwortAuswerten(antwort: { status: number; body: string }): BelegVorschlag {
  let json: { ok?: boolean; fehler?: string; ergebnis?: BelegVorschlag } = {};
  try {
    json = JSON.parse(antwort.body || '{}');
  } catch {
    // unten als allgemeiner Fehler behandelt
  }
  if (json.ok && json.ergebnis) return json.ergebnis;
  if (json.fehler) throw new Error(json.fehler);
  if (antwort.status === 404) throw new Error('Belegerkennung ist noch nicht eingerichtet');
  throw new Error(`Belegerkennung fehlgeschlagen (${antwort.status || 'keine Antwort'})`);
}

export async function belegErkennen(file: File, heute: Date = new Date(), ausfuehrer?: Ausfuehrer): Promise<BelegVorschlag> {
  const anfrage = await anfrageVorbereiten(file, heute);
  let antwort: { status: number; body: string };
  try {
    antwort = await (ausfuehrer ?? appwriteAusfuehrer())(JSON.stringify(anfrage));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/could not be found|not found/i.test(msg)) throw new Error('Belegerkennung ist noch nicht eingerichtet');
    throw new Error(`Belegerkennung nicht erreichbar (${msg})`);
  }
  return antwortAuswerten(antwort);
}
