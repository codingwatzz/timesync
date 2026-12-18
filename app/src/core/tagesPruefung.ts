// Tagesprüfung: findet Tage, an denen etwas nicht zusammenzupassen scheint (Nutzerwunsch
// 17.12.2026). EINE Quelle der Wahrheit für
//  - die Monatsansicht (Wochentag + Datum gelb markiert, DayRow.tsx),
//  - die Tagesansicht (Liste "Bitte prüfen" mit Grund + "passt so", DetailSheet.tsx),
//  - die Export-Vorschau (Hinweis "X Tage zu prüfen", ExportView.tsx).
//
// Abgestimmte Regeln (Nutzer 17.12.2026):
//  - Widersprüche werden auch an zukünftigen Tagen gemeldet, FEHLENDES (Beleg, Beschreibung,
//    Reiseart ...) erst ab dem Tag selbst. Fehlende Arbeitszeit wie bisher erst ab dem Folgetag.
//  - "Mehr als 6 h ohne Pause" wird bewusst NICHT geprüft (macht der Nutzer oft).
//  - Mehr als 9 h Arbeit mit weniger als 30 min Pause (nicht 45 min) wird gemeldet.
//  - Am 1. jedes Monats muss die Rechnung für das DB Deutschlandticket hängen (Nutzerregel
//    18.12.2026, harter Hinweis, ab dem Tag selbst; unabhängig vom Tagestyp).
//    Ein Transport-Betrag, dessen Transport-Belege ALLE Deutschlandticket sind, gilt nicht als
//    Reise (keine Warnung Homeoffice/Urlaub/Krank/Beschreibung fehlt).
//  - Extern (Typ A, Homeoffice aus) ohne Zugticket und ohne km -> weicher Hinweis, ab dem Tag
//    selbst; nicht an 24h-/Abreisetagen (Nutzer 18.12.2026).
//  - Weiche Hinweise (bestaetigbar: true) lassen sich je Tag mit "passt so" abhaken
//    (TagesEintrag.geprueft) - der Tag ist dann nicht mehr gelb.
//
// Reine Logik ohne Store-/DOM-Zugriff - komplett unit-getestet (__tests__/tagesPruefung.test.ts).

import type { BelegMeta, Reiseart, TagesEintrag, Wochentyp } from './types';
import { arbeitszeitMinuten, belegFehltFuer, istVorOrtTag, schichtUnplausibel } from './entry';
import { BELEG_FELD_LABEL } from './constants';
import { toNumber } from './formatters';
import { DEUTSCHLANDTICKET } from './belegRegeln';

export interface PruefFund {
  /** Stabile Kennung je Regel (für "passt so", TagesEintrag.geprueft). */
  id: string;
  /** Kurzer, verständlicher Grund für die Tagesansicht. */
  text: string;
  /** true = weicher Hinweis, den der Nutzer mit "passt so" bestätigen kann. */
  bestaetigbar: boolean;
}

export interface PruefKontext {
  /** YYYY-MM-DD des geprüften Tages */
  key: string;
  /** undefined = für diesen Tag gibt es (noch) keinen gespeicherten Eintrag */
  entry: TagesEintrag | undefined;
  typ: Wochentyp;
  /** Vortag/Folgetag: Eintrag, null = kein Eintrag vorhanden, undefined = nicht bekannt
   * (z.B. Nachbarmonat nicht geladen) -> Regeln, die den Nachbarn brauchen, entfallen. */
  vortag?: TagesEintrag | null;
  folgetag?: TagesEintrag | null;
  /** Belege dieses Tages; undefined = (noch) nicht geladen -> Beleg-Regeln entfallen. */
  belege?: Pick<BelegMeta, 'id' | 'name' | 'feld' | 'deutschlandticket'>[];
  /** Laut einer Hotelrechnung war an diesem Tag Frühstück enthalten. */
  fruehstueckLautHotel?: boolean;
  heute?: Date;
}

const UEBERNACHTUNG_DANACH: Reiseart[] = ['Anreisetag', 'Abwesenheitstag (24h)'];
const UEBERNACHTUNG_DAVOR: Reiseart[] = ['Abreisetag', 'Abwesenheitstag (24h)'];

/** Minuten seit Mitternacht für "HH:MM", sonst null. */
function minuten(hhmm: string): number | null {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

function tagVergleich(key: string, heute: Date): -1 | 0 | 1 {
  const [y, m, d] = key.split('-').map(Number);
  const a = y * 10000 + m * 100 + d;
  const b = heute.getFullYear() * 10000 + (heute.getMonth() + 1) * 100 + heute.getDate();
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Hat der Nachbartag eine (nicht nur interne) Reiseart? */
function reiseartVon(e: TagesEintrag | null | undefined): Reiseart {
  return e?.reiseart && e.reiseart !== 'Abwesenheitstag (<8h)' ? e.reiseart : '';
}

/**
 * Alle Prüf-Funde eines Tages - unabhängig davon, ob sie schon mit "passt so" bestätigt wurden
 * (siehe offeneFunde()).
 */
export function pruefeTag(k: PruefKontext): PruefFund[] {
  const heute = k.heute ?? new Date();
  const zeit = tagVergleich(k.key, heute);
  const vergangen = zeit < 0;
  const abHeute = zeit <= 0; // Fehlendes erst ab dem Tag selbst melden
  const e = k.entry;
  const funde: PruefFund[] = [];
  const add = (id: string, text: string, bestaetigbar = false) => funde.push({ id, text, bestaetigbar });

  // --- Arbeitszeit -------------------------------------------------------------------
  if (k.typ === 'A' && vergangen && (!e || arbeitszeitMinuten(e) === 0)) {
    add('arbeitszeit-fehlt', 'Keine Arbeitszeit erfasst.');
  }
  // --- Deutschlandticket: jeden Monat am 1. -------------------------------------------
  if (abHeute && k.key.endsWith('-01') && k.belege
    && !k.belege.some((b) => b.deutschlandticket || DEUTSCHLANDTICKET.test(b.name))) {
    add('deutschlandticket-fehlt', 'Rechnung für das DB Deutschlandticket fehlt (gehört jeden Monat an den 1.).');
  }
  if (!e) return funde;

  const ae = reiseartVon(e);
  const vorOrt = istVorOrtTag(e);
  const arbeitMin = arbeitszeitMinuten(e);
  // Deutschlandticket (Monatsabo) zählt auch im Homeoffice nicht als Reise - auch wenn es
  // (ältere Belegerkennung) unter Transport statt Sonstiges eingetragen ist (Nutzer 18.12.2026).
  const transportBelege = (k.belege ?? []).filter((b) => b.feld === 'transport');
  const transportNurDTicket = transportBelege.length > 0
    && transportBelege.every((b) => b.deutschlandticket || DEUTSCHLANDTICKET.test(b.name));
  const transportReise = toNumber(e.transport) > 0 && !transportNurDTicket;

  if (schichtUnplausibel(e.start, e.ende, e.pause) || schichtUnplausibel(e.start2, e.ende2, e.pause2)) {
    add('schicht-unplausibel', 'Ende liegt vor Start (oder die Pause ist zu lang) – diese Zeit zählt als 0 Std.');
  }
  const ende1 = minuten(e.ende), start2 = minuten(e.start2);
  if (ende1 !== null && start2 !== null && minuten(e.start) !== null && start2 < ende1) {
    add('schichten-ueberlappen', 'Die 2. Schicht beginnt, bevor die 1. Schicht endet.');
  }
  if (arbeitMin > 10 * 60) {
    add('ueber-10h', 'Mehr als 10 Std. Arbeitszeit.', true);
  }
  if (arbeitMin > 9 * 60) {
    // Pause gesamt = eingetragene Pausen + Lücke zwischen den beiden Schichten
    let pause = toNumber(e.pause) + toNumber(e.pause2);
    if (ende1 !== null && start2 !== null && start2 > ende1) pause += start2 - ende1;
    if (pause < 30) add('pause-9h', 'Mehr als 9 Std. Arbeit, aber weniger als 30 Min. Pause.', true);
  }
  if ((k.typ === 'U' || k.typ === 'K' || k.typ === 'G' || k.typ === 'F') && arbeitMin > 0) {
    add('arbeit-an-freiem-tag', 'Arbeitszeit an einem freien Tag (Urlaub/Krank/Gleitfrei/Feiertag).', true);
  }
  if ((k.typ === 'U' || k.typ === 'K')
    && (toNumber(e.km) > 0 || transportReise || toNumber(e.hotel) > 0 || toNumber(e.bewirtung) > 0 || ae)) {
    add('reise-an-freiem-tag', 'Reisekosten oder Reiseart an einem Urlaubs-/Kranktag.', true);
  }

  // --- Homeoffice / extern / Reiseart ------------------------------------------------
  if (k.typ === 'A' && e.ho
    && (toNumber(e.km) > 0 || transportReise || toNumber(e.hotel) > 0 || toNumber(e.bewirtung) > 0 || e.reiseart)) {
    add('reise-im-homeoffice', 'Homeoffice ist an, aber Fahrt-/Reisedaten sind eingetragen (im Homeoffice ausgeblendet, gehen aber in die Spesenabrechnung).');
  }
  // Extern ohne Zugticket und ohne Kilometer (Nutzer 18.12.2026, weich: z.B. mitgefahren).
  // Mitten in einer Reise (24h) und am Abreisetag nicht - die Fahrkarte hängt meist am Anreisetag.
  // Ein reines Deutschlandticket zählt nicht als Fahrt zum Termin (transportReise).
  if (abHeute && k.typ === 'A' && !e.ho && !(toNumber(e.km) > 0) && !transportReise
    && ae !== 'Abwesenheitstag (24h)' && ae !== 'Abreisetag') {
    add('extern-ohne-fahrt', 'Externer Termin, aber weder Zugticket (Transport) noch Kilometer eingetragen.', true);
  }
  if (abHeute && vorOrt && !e.reiseart) {
    add('reiseart-fehlt', 'Extern unterwegs, aber keine Art des Reisetages gewählt.');
  }
  // Abfolge der Reisetage: nach Anreise/24h muss 24h oder Abreise folgen ...
  if (UEBERNACHTUNG_DANACH.includes(ae) && k.folgetag !== undefined) {
    const folge = reiseartVon(k.folgetag);
    const folgeKey = folgeTagKey(k.key);
    const folgeNochOffen = !folge && tagVergleich(folgeKey, heute) > 0; // Zukunft, noch nicht ausgefüllt
    if (!folgeNochOffen && !UEBERNACHTUNG_DAVOR.includes(folge)) {
      add('reise-folgetag', `Nach „${ae}“ sollte ein Abwesenheitstag (24h) oder Abreisetag folgen.`, true);
    }
  }
  // ... und vor Abreise/24h muss Anreise oder 24h liegen.
  if (UEBERNACHTUNG_DAVOR.includes(ae) && k.vortag !== undefined) {
    if (!UEBERNACHTUNG_DANACH.includes(reiseartVon(k.vortag))) {
      add('reise-vortag', `Vor „${ae}“ sollte ein Anreisetag oder Abwesenheitstag (24h) liegen.`, true);
    }
  }
  if (toNumber(e.hotel) > 0 && ae && ae !== 'Anreisetag') {
    add('hotel-nicht-anreise', 'Hotelkosten werden normalerweise komplett am Anreisetag eingetragen.', true);
  }
  if (abHeute && ae === 'Anreisetag' && !(toNumber(e.hotel) > 0)) {
    add('anreise-ohne-hotel', 'Anreisetag ohne Hotelkosten (z. B. von der Firma direkt bezahlt?).', true);
  }

  // --- Mahlzeiten ----------------------------------------------------------------------
  if (k.fruehstueckLautHotel && !e.fr) {
    add('fruehstueck-hotel', 'Laut Hotelrechnung war Frühstück enthalten, aber „Frühstück durch Firma bezahlt“ ist nicht ausgewählt.', true);
  }
  if (toNumber(e.bewirtung) > 0 && ae && !e.mi && !e.ab) {
    add('bewirtung-mahlzeit', 'Bewirtung eingetragen, aber weder Mittag- noch Abendessen als „durch Firma bezahlt“ markiert.', true);
  }
  if ((e.fr || e.mi || e.ab) && !ae) {
    add('mahlzeit-ohne-reiseart', 'Mahlzeiten markiert, aber ohne Reiseart haben sie keine Wirkung.', true);
  }

  // --- Beschreibung ------------------------------------------------------------------
  const brauchtAnlass = (k.typ === 'A' && !e.ho) || Boolean(ae)
    || toNumber(e.km) > 0 || transportReise || toNumber(e.hotel) > 0 || toNumber(e.bewirtung) > 0;
  if (abHeute && brauchtAnlass && !e.beschreibung.trim()) {
    add('beschreibung-fehlt', 'Beschreibung fehlt (Anlass/Ort für den Tag außerhalb des Homeoffice).');
  }

  // --- Belege --------------------------------------------------------------------------
  if (k.belege) {
    const fehlend = belegFehltFuer(e, k.belege);
    if (abHeute && fehlend.length) {
      add('beleg-fehlt', `Kein Beleg zugeordnet für: ${fehlend.map((f) => BELEG_FELD_LABEL[f]).join(', ')}.`);
    }
    const ohneFeld = k.belege.filter((b) => !b.feld);
    if (ohneFeld.length) {
      add('beleg-ohne-feld', `Beleg ohne Kostenfeld: ${ohneFeld.map((b) => b.name).join(', ')}.`);
    }
    const ohneBetrag = Array.from(new Set(k.belege.map((b) => b.feld).filter((f): f is NonNullable<typeof f> => Boolean(f))))
      .filter((f) => f && !(toNumber(e[f]) > 0));
    if (ohneBetrag.length) {
      add('beleg-ohne-betrag', `Beleg zugeordnet, aber kein Betrag eingetragen: ${ohneBetrag.map((f) => BELEG_FELD_LABEL[f]).join(', ')}.`);
    }
    const namen = k.belege.map((b) => b.name);
    const doppelt = namen.filter((n, i) => namen.indexOf(n) !== i);
    if (doppelt.length) {
      add('beleg-doppelt', `Beleg scheint doppelt angehängt: ${Array.from(new Set(doppelt)).join(', ')}.`, true);
    }
  }

  return funde;
}

/** Funde, die NICHT per "passt so" bestätigt wurden - nur diese machen den Tag gelb. */
export function offeneFunde(funde: PruefFund[], entry: TagesEintrag | undefined): PruefFund[] {
  const ok = new Set(entry?.geprueft ?? []);
  return funde.filter((f) => !(f.bestaetigbar && ok.has(f.id)));
}

export function folgeTagKey(key: string, delta = 1): string {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

/** Alle Tage (YYYY-MM-DD), die laut Hotelrechnungen Frühstück hatten. */
export function fruehstueckTageAusBelegen(belege: Iterable<Pick<BelegMeta, 'fruehstueckTage'>>): Set<string> {
  const tage = new Set<string>();
  for (const b of belege) {
    for (const t of b.fruehstueckTage ?? []) tage.add(t);
  }
  return tage;
}

/** Was die Monatsansicht/App über die geladenen Tage weiß - Grundlage für pruefeGeladenenTag(). */
export interface GeladeneDaten {
  entries: Record<string, TagesEintrag>;
  /** Tage, deren Stand bekannt ist (geladener Monat + Nachbartage). Fehlt ein Tag hier, gilt
   * er als "unbekannt" und Regeln, die ihn brauchen, entfallen. */
  geladeneTage: Set<string>;
  /** Beleg-Metadaten nach ID; undefined = (noch) nicht geladen. */
  belegMetas?: Record<string, Pick<BelegMeta, 'id' | 'name' | 'feld' | 'deutschlandticket'>>;
  fruehstueckTage: Set<string>;
  heute?: Date;
}

function eintragOderNull(d: GeladeneDaten, key: string): TagesEintrag | null | undefined {
  if (!d.geladeneTage.has(key)) return undefined;
  return d.entries[key] ?? null;
}

/** Belege eines Tages - undefined, solange nicht ALLE seine Belege geladen sind (sonst würde
 * z.B. ein frisch hochgeladener Beleg fälschlich als "fehlt" gemeldet). */
export function belegeDesTages(
  entry: TagesEintrag | undefined,
  belegMetas: GeladeneDaten['belegMetas'],
): Pick<BelegMeta, 'id' | 'name' | 'feld' | 'deutschlandticket'>[] | undefined {
  if (!belegMetas) return undefined;
  const ids = entry?.receiptIds ?? [];
  const list = ids.map((id) => belegMetas[id]);
  return list.every(Boolean) ? list : undefined;
}

/** Offene (nicht per "passt so" bestätigte) Funde eines Tages aus den geladenen Daten.
 * `entry`/`belege` können überschrieben werden (Tagesansicht: aktueller Formularstand). */
export function pruefeGeladenenTag(
  key: string,
  typ: Wochentyp,
  d: GeladeneDaten,
  ueberschreiben: { entry?: TagesEintrag; belege?: Pick<BelegMeta, 'id' | 'name' | 'feld' | 'deutschlandticket'>[] } = {},
): PruefFund[] {
  const entry = ueberschreiben.entry ?? d.entries[key];
  return pruefeTag({
    key, typ, entry,
    vortag: eintragOderNull(d, folgeTagKey(key, -1)),
    folgetag: eintragOderNull(d, folgeTagKey(key, 1)),
    belege: 'belege' in ueberschreiben ? ueberschreiben.belege : belegeDesTages(entry, d.belegMetas),
    fruehstueckLautHotel: d.fruehstueckTage.has(key),
    heute: d.heute,
  });
}
