// Beleg-Erkennung OHNE KI (Nutzerwunsch 14.12.2026: "ohne Schlüssel, GitHub, Appwrite und
// Kosten"): liest aus dem TEXT eines digitalen PDFs (siehe lib/pdfText.ts) per festen Regeln
// Datum, Betrag, Kostenfeld und Beschreibung. Läuft komplett auf dem Gerät.
//
// Abgestimmt auf echte Belege des Nutzers (DB-Fernverkehr-Rechnung, Hotelrechnung Deutsches
// Haus Bonn) und bewusst tolerant gegenüber fehlenden Zeichen: manche PDFs verlieren beim
// Text-Auslesen Bindestriche, Klammern oder Minuszeichen (Schriftart-Kodierung).
//
// Grundregeln (gleich wie bei der KI-Variante):
// - Bahn: Datum = Reisetag (Leistungsdatum der Hinfahrt), NICHT Kauf-/Rechnungsdatum.
// - Hotel: Gesamtbetrag am ANREISETAG (Nutzerentscheidung 14.12.2026).
// - Taxi/ÖPNV/Parken -> Sonstiges, Bahn/Flug/Bus/Mietwagen -> Transport.

import type { BelegVorschlag } from './types';

type Feld = BelegVorschlag['kostenfeld'];

const DATUM = /(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})(?!\d)/g;
const BETRAG = /(\d{1,3}(?:\.\d{3})*,\d{2})/;

function pad(n: number): string { return String(n).padStart(2, '0'); }

/** "14.12.26" / "14.12.2026" -> "2026-12-14" (null bei ungültigem Datum) */
export function datumAusDeutsch(d: string, m: string, y: string): string | null {
  const jahr = y.length === 2 ? 2000 + Number(y) : Number(y);
  const tag = Number(d), monat = Number(m);
  if (monat < 1 || monat > 12 || tag < 1 || tag > 31 || jahr < 2000 || jahr > 2100) return null;
  const dt = new Date(jahr, monat - 1, tag);
  if (dt.getMonth() !== monat - 1) return null;
  return `${jahr}-${pad(monat)}-${pad(tag)}`;
}

function alleDaten(s: string): string[] {
  const r: string[] = [];
  for (const m of s.matchAll(DATUM)) { const k = datumAusDeutsch(m[1], m[2], m[3]); if (k) r.push(k); }
  return r;
}

/** "1.234,56" -> 1234.56 */
export function betragAusDeutsch(s: string): number {
  return Number(s.replace(/\./g, '').replace(',', '.'));
}

function tageZwischen(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

/** Höchster Betrag, der direkt (nur durch Leerzeichen, €/EUR, Doppelpunkt getrennt) auf eines
 * der Stichworte folgt. Der höchste, weil z.B. "Gesamtbetrag 143,58 (netto) 9,66 153,24" auch
 * den Nettobetrag enthält - brutto ist immer der größte. */
function betragNachStichwort(text: string, stichworte: string[]): number | null {
  let best: number | null = null;
  for (const wort of stichworte) {
    const re = new RegExp(`${wort}[\\s:]*(?:EUR|€)?\\s*${BETRAG.source}(?:\\s*(?:EUR|€))?((?:\\s*(?:EUR|€)?\\s*\\d{1,3}(?:\\.\\d{3})*,\\d{2}\\s*(?:EUR|€)?){0,3})`, 'gi');
    for (const m of text.matchAll(re)) {
      const kandidaten = [m[1], ...(m[2]?.match(/\d{1,3}(?:\.\d{3})*,\d{2}/g) ?? [])].map(betragAusDeutsch);
      const max = Math.max(...kandidaten);
      if (best === null || max > best) best = max;
    }
    if (best !== null) return best; // erstes Stichwort mit Treffer gewinnt
  }
  return null;
}

function groessterEuroBetrag(text: string): number | null {
  const werte = [...text.matchAll(/(?:€\s*(\d{1,3}(?:\.\d{3})*,\d{2}))|(?:(\d{1,3}(?:\.\d{3})*,\d{2})\s*(?:€|EUR))/g)]
    .map((m) => betragAusDeutsch(m[1] ?? m[2]));
  return werte.length ? Math.max(...werte) : null;
}

function kurz(s: string, max = 60): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

function vorschlag(v: Partial<BelegVorschlag> & Pick<BelegVorschlag, 'belegart' | 'kostenfeld'>): BelegVorschlag {
  const sicherheit = v.sicherheit ?? (v.datum && v.betrag != null ? 'mittel' : 'niedrig');
  return {
    datum: null, datumBis: null, betrag: null, waehrung: 'EUR', beschreibung: '', naechte: null, hinweis: '',
    ...v, sicherheit, quelle: 'pdf',
  };
}

// ---------------------------------------------------------------------------------------
// Deutsche Bahn
// ---------------------------------------------------------------------------------------

/** Erkennt das DB Deutschlandticket (auch "Deutschland-Ticket", "D-Ticket") in Text oder Dateiname. */
export const DEUTSCHLANDTICKET = /Deutschland[\s_-]?ticket|(?<![a-z])D[\s_-]Ticket(?![a-z])/i;

/** Deutschlandticket-Rechnung: gehört immer an den 1. des Monats (Nutzerregel 18.12.2026),
 * Kostenfeld Sonstiges (Nahverkehr). Monat = Beginn des Leistungszeitraums, sonst erstes Datum. */
function deutschlandticket(text: string): BelegVorschlag {
  const lm = text.match(/(?:Leistungszeitraum|Leistungsdatum|Gültig(?:keit)?(?:\s*(?:ab|vom|von))?|Zeitraum)[^\d]{0,20}(\d{1,2})\.(\d{1,2})\.(\d{2,4})/i);
  const erstes = (lm && datumAusDeutsch(lm[1], lm[2], lm[3])) || alleDaten(text)[0] || null;
  const datum = erstes ? `${erstes.slice(0, 8)}01` : null;
  const betrag = betragNachStichwort(text, ['Gesamtbetrag', 'Rechnungsbetrag', 'Endbetrag', 'zu zahlen(?:der Betrag)?', 'Gesamtsumme', 'Summe\\s*\\(?\\s*brutto\\s*\\)?', 'Summe', 'Betrag']) ?? groessterEuroBetrag(text);
  return vorschlag({ belegart: 'deutschlandticket', kostenfeld: 'sonstiges', datum, betrag, beschreibung: 'Deutschlandticket' });
}

function istBahn(text: string): boolean {
  return /DB Fernverkehr|DB Regio|bahn\.de|Fahrkarte|Flexpreis|Sparpreis|BahnCard/i.test(text);
}

function bahn(text: string, zeilen: string[]): BelegVorschlag {
  // Rechnungszeilen beginnen mit dem Kaufdatum, das ZWEITE Datum ist das Leistungs- (= Reise-)datum.
  const reisetage: string[] = [];
  for (const z of zeilen) {
    if (/Zahlung|Rechnungsdatum|Erstattung/i.test(z)) continue;
    const daten = alleDaten(z);
    if (/^\s*\d{1,2}\.\d{1,2}\.\d{2,4}/.test(z) && daten.length >= 2) reisetage.push(daten[1]);
  }
  // Fahrkarten (nicht Rechnungen) nennen das Reisedatum oft mit "Fahrt am"/"Gültig ab"/"Hinfahrt"
  if (!reisetage.length) {
    const m = text.match(/(?:Hinfahrt|Fahrt am|Gültig(?:keit)? ab|Reisedatum)[^\d]{0,20}(\d{1,2})\.(\d{1,2})\.(\d{2,4})/i);
    const k = m && datumAusDeutsch(m[1], m[2], m[3]);
    if (k) reisetage.push(k);
  }
  reisetage.sort();
  const datum = reisetage[0] ?? alleDaten(text)[0] ?? null;
  const letzter = reisetage[reisetage.length - 1] ?? null;

  const betrag = betragNachStichwort(text, ['Summe\\s*\\(?\\s*brutto\\s*\\)?', 'Gesamtpreis', 'Gesamtbetrag', 'Summe']) ?? groessterEuroBetrag(text);

  const flach = text.replace(/\s+/g, ' ');
  const route = flach.match(/([A-ZÄÖÜ][A-Za-zÄÖÜäöüß.()\- ]{1,40}?)\s*(↔|→|<->|->)\s*([A-ZÄÖÜ][A-Za-zÄÖÜäöüß.()\- ]{1,40}?)\s*,/);
  const von = route?.[1].replace(/^(?:Reservierung|Fahrkarte|Flexpreis|Sparpreis|Super Sparpreis|Einfache Fahrt)\s+/i, '');
  const hinUndZurueck = /Hin-?\s*und\s*Rück/i.test(text) || route?.[2] === '↔' || route?.[2] === '<->';
  const beschreibung = route ? kurz(`Bahn ${von} ${hinUndZurueck ? '↔' : '→'} ${route[3]}`) : 'Bahnfahrt';

  let hinweis = '';
  if (hinUndZurueck && datum && letzter && letzter !== datum) {
    hinweis = `Hin- und Rückfahrt (${datum.slice(8)}.${datum.slice(5, 7)}. und ${letzter.slice(8)}.${letzter.slice(5, 7)}.) auf einer Rechnung – Gesamtbetrag am Tag der Hinfahrt.`;
  }
  return vorschlag({
    belegart: 'bahn', kostenfeld: 'transport', datum, datumBis: letzter !== datum ? letzter : null, betrag, beschreibung, hinweis,
    sicherheit: datum && betrag != null && reisetage.length ? 'hoch' : undefined,
  });
}

// ---------------------------------------------------------------------------------------
// Hotel
// ---------------------------------------------------------------------------------------

function istHotel(text: string): boolean {
  return /Übernachtung|Hotel|Beherbergung|Logis|Zimmer|Anreise|Check-?in/i.test(text);
}

function hotelName(text: string, zeilen: string[]): string | null {
  // nur innerhalb einer Zeile ([ \t] statt \s), sonst rutscht die nächste Zeile mit hinein
  const hotel = text.match(/\b(Hotel[ \t]+[A-ZÄÖÜ][\wÄÖÜäöüß&'.-]*(?:[ \t]+[A-ZÄÖÜ][\wÄÖÜäöüß&'.-]*){0,3})/);
  if (hotel) return hotel[1];
  // Sonst: letzte Firmenangabe im Dokument (steht meist in der Fußzeile des Ausstellers);
  // Banken/Sparkassen und Firmen aus dem Anschriftenfeld (Kunde) zählen nicht.
  let name: string | null = null;
  const firmenRe = /([A-ZÄÖÜ][\wÄÖÜäöüß&'.-]*(?:\s+[A-ZÄÖÜ][\wÄÖÜäöüß&'.-]*){0,4})\s+(?:GmbH\s*&\s*Co\.?\s*KG|GmbH|KG|AG|OHG|e\.\s?K\.|SE)\b/g;
  const ab = Math.floor(zeilen.length * 0.5);
  for (const z of zeilen.slice(ab)) {
    for (const m of z.matchAll(firmenRe)) if (!/bank|sparkasse|volksbank/i.test(m[1])) name = m[1];
  }
  return name;
}

/** "Ohne Frühstück", "exkl. Frühstück", "Frühstück nicht inklusive" ... = kein Frühstück. */
const KEIN_FRUEHSTUECK = /\b(ohne|exkl\.?|exklusive|zzgl\.?|zuzüglich|excl\.?|excluding|without|no)\s+(Frühstück|Breakfast)|(Frühstück|Breakfast)\s+(nicht|not)\b/i;

function tagPlus(key: string, tage: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d + tage);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

/**
 * An welchen Tagen war laut Hotelrechnung Frühstück enthalten? (Nutzerwunsch 17.12.2026:
 * Prüfung "Frühstück laut Rechnung, aber nicht als von der Firma bezahlt markiert".)
 * 1) Datum direkt in der Frühstückszeile (Rechnungen buchen das Frühstück meist auf den
 *    Morgen danach, z.B. "Frühstück 18.11.2026" bei Anreise 17.11.).
 * 2) Sonst: jeder Morgen nach einer Übernachtung (Anreise + 1 ... Anreise + Nächte).
 * "Ohne Frühstück"/"exkl. Frühstück" zählt nicht.
 */
export function fruehstueckTageAusHotel(zeilen: string[], anreise: string | null, naechte: number | null): string[] {
  const treffer = zeilen.filter((z) => /Frühstück|Breakfast/i.test(z) && !KEIN_FRUEHSTUECK.test(z));
  if (!treffer.length) return [];
  const tage = new Set<string>();
  for (const z of treffer) for (const d of alleDaten(z)) tage.add(d);
  if (!tage.size && anreise) {
    for (let i = 1; i <= Math.max(1, naechte ?? 1); i++) tage.add(tagPlus(anreise, i));
  }
  return [...tage].sort();
}

function hotel(text: string, zeilen: string[]): BelegVorschlag {
  let anreise: string | null = null, abreise: string | null = null;
  // 1) ausdrücklich "Anreise ... Abreise ..."
  const an = text.match(/Anreise(?:datum)?[^\d]{0,15}(\d{1,2})\.(\d{1,2})\.(\d{2,4})/i);
  const ab = text.match(/Abreise(?:datum)?[^\d]{0,15}(\d{1,2})\.(\d{1,2})\.(\d{2,4})/i);
  if (an) anreise = datumAusDeutsch(an[1], an[2], an[3]);
  if (ab) abreise = datumAusDeutsch(ab[1], ab[2], ab[3]);
  // 2) Zeitraum "17.11.2026 - 18.11.2026" (Trennzeichen kann beim Auslesen verloren gehen)
  if (!anreise) {
    for (const m of text.matchAll(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})\s*(?:[-–—]|bis)?\s*(\d{1,2})\.(\d{1,2})\.(\d{2,4})/g)) {
      const a = datumAusDeutsch(m[1], m[2], m[3]), b = datumAusDeutsch(m[4], m[5], m[6]);
      if (a && b && b > a && tageZwischen(a, b) <= 60) { anreise = a; abreise = b; break; }
    }
  }
  // 3) Notlösung: frühestes Datum in einer Übernachtungs-Zeile
  if (!anreise) {
    const z = zeilen.find((x) => /Übernachtung|Logis|Zimmer/i.test(x) && alleDaten(x).length);
    if (z) anreise = alleDaten(z).sort()[0];
  }
  const naechte = anreise && abreise ? tageZwischen(anreise, abreise) : null;

  const betrag = betragNachStichwort(text, ['Gesamtbetrag', 'Rechnungsbetrag', 'Endbetrag', 'zu zahlen(?:der Betrag)?', 'Gesamtsumme', 'Total', 'Summe']) ?? groessterEuroBetrag(text);

  const name = hotelName(text, zeilen);
  const naechteText = naechte ? `${naechte} ${naechte === 1 ? 'Nacht' : 'Nächte'}` : '';
  const beschreibung = kurz([name ?? 'Hotel', naechteText].filter(Boolean).join(', '));
  const fruehstueckTage = fruehstueckTageAusHotel(zeilen, anreise, naechte);
  const hinweis = fruehstueckTage.length
    ? 'Frühstück ist in der Rechnung enthalten – ggf. „Frühstück von Firma bezahlt“ beim Folgetag setzen.'
    : '';

  return vorschlag({
    belegart: 'hotel', kostenfeld: 'hotel', datum: anreise, datumBis: abreise, betrag, naechte, beschreibung, hinweis, fruehstueckTage,
    sicherheit: anreise && abreise && betrag != null ? 'hoch' : undefined,
  });
}

// ---------------------------------------------------------------------------------------
// Alle anderen Belege (Taxi, Parken, Restaurant, Flug, ...)
// ---------------------------------------------------------------------------------------

function allgemein(text: string, dateiname: string): BelegVorschlag {
  const t = `${text} ${dateiname}`;
  let belegart = 'sonstiges', kostenfeld: Feld = 'sonstiges', beschreibung = '';
  if (/Lufthansa|Eurowings|Ryanair|Condor|Flug|Boarding/i.test(t)) { belegart = 'flug'; kostenfeld = 'transport'; beschreibung = 'Flug'; }
  else if (/FlixBus|Fernbus/i.test(t)) { belegart = 'fernbus'; kostenfeld = 'transport'; beschreibung = 'Fernbus'; }
  else if (/Sixt|Europcar|Hertz|Avis|Mietwagen/i.test(t)) { belegart = 'mietwagen'; kostenfeld = 'transport'; beschreibung = 'Mietwagen'; }
  else if (/Tankstelle|Aral|Shell|Esso|Diesel|Super E10|Kraftstoff/i.test(t)) { belegart = 'tanken'; kostenfeld = 'transport'; beschreibung = 'Tanken'; }
  else if (/Taxi|Uber|FREE NOW/i.test(t)) { belegart = 'taxi'; beschreibung = 'Taxi'; }
  else if (/Park(haus|platz|gebühr|en)|APCOA|Contipark/i.test(t)) { belegart = 'parken'; beschreibung = 'Parken'; }
  else if (/Deutschlandticket|Verkehrsverbund|ÖPNV|Nahverkehr|RMV|VRN|MVV|VRS/i.test(t)) { belegart = 'oepnv'; beschreibung = 'Nahverkehr'; }
  else if (/Restaurant|Gaststätte|Bewirtung|Speisen|Getränke|Café|Bistro/i.test(t)) { belegart = 'bewirtung'; kostenfeld = 'bewirtung'; beschreibung = 'Bewirtung'; }

  const lm = text.match(/(?:Leistungsdatum|Leistungszeitraum|Reisedatum|Datum der Leistung)[^\d]{0,15}(\d{1,2})\.(\d{1,2})\.(\d{2,4})/i);
  const rm = text.match(/(?:Rechnungsdatum|Belegdatum|Datum)[^\d]{0,15}(\d{1,2})\.(\d{1,2})\.(\d{2,4})/i);
  const datum = (lm && datumAusDeutsch(lm[1], lm[2], lm[3])) || (rm && datumAusDeutsch(rm[1], rm[2], rm[3])) || alleDaten(text)[0] || null;
  const betrag = betragNachStichwort(text, ['Gesamtbetrag', 'Rechnungsbetrag', 'Endbetrag', 'zu zahlen(?:der Betrag)?', 'Gesamtsumme', 'Summe\\s*\\(?\\s*brutto\\s*\\)?', 'Total', 'Summe', 'Betrag']) ?? groessterEuroBetrag(text);
  return vorschlag({ belegart, kostenfeld, datum, betrag, beschreibung });
}

/**
 * Wertet den Text eines PDF-Belegs aus. Liefert null, wenn kaum Text vorhanden ist (z.B.
 * eingescanntes Bild-PDF) - dann bleibt nur Handeingabe oder die optionale KI.
 */
export function belegAusText(text: string, dateiname = ''): BelegVorschlag | null {
  // Geschütztes Leerzeichen und Zeichen aus dem "Private Use"-Bereich (z.B. U+E088 statt
  // Bindestrich in der echten Hotelrechnung - schriftartabhängige Kodierung) als Leerzeichen.
  const sauber = text.replace(/[\u00a0\uE000-\uF8FF]/g, ' ');
  if (sauber.replace(/\s/g, '').length < 40) return null;
  const zeilen = sauber.split('\n').map((z) => z.trim()).filter(Boolean);
  if (DEUTSCHLANDTICKET.test(sauber)) return deutschlandticket(sauber);
  if (istBahn(sauber)) return bahn(sauber, zeilen);
  if (istHotel(sauber) && !/Restaurant|Gaststätte/i.test(sauber.slice(0, 300))) return hotel(sauber, zeilen);
  return allgemein(sauber, dateiname);
}
