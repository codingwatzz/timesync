// Mehrarbeit-Auswertung (Nutzerwunsch 14.12.2026): über einen frei wählbaren Zeitraum die
// tatsächliche Arbeitszeit (IST) der vertraglichen Soll-Zeit gegenüberstellen - gedacht als
// Grafik für ein Personalgespräch, die zeigt, wie viel MEHR als vertraglich vereinbart
// gearbeitet wurde.
//
// Reine Berechnung, 0 DOM-Abhängigkeit. Soll-Regel: 6:24 h je Arbeitstag (Typ 'A') UND je
// Gleitfrei-Tag (Typ 'G') - Gleitfrei ist laut Nutzer (14.12.2026) Abbau eigener Überstunden,
// muss die Mehrarbeit also um 6:24 h senken (Soll 6:24, Ist 0). Wochenende, Feiertag, Urlaub
// und Krank haben Soll 0.
// Regel steht zentral in core/arbeitszeit.ts::sollMinutenFuerTyp (gleich im Monats-Export).

import type { TagesEintrag } from './types';
import { dateKey } from './holidays';
import { emptyEntry, arbeitszeitMinuten, fehltArbeitszeit } from './entry';
import { SOLL_MINUTEN_PRO_ARBEITSTAG, sollMinutenFuerTyp } from './arbeitszeit';
import { pad } from './formatters';

export type ZeitraumPreset =
  | 'letzteWoche'
  | 'letzte4Wochen'
  | 'letzterMonat'
  | 'letzte3Monate'
  | 'letzte6Monate'
  | 'letzte12Monate'
  | 'diesesJahr'
  | 'eigener';

export const ZEITRAUM_PRESETS: { id: ZeitraumPreset; label: string }[] = [
  { id: 'letzteWoche', label: 'Letzte Woche' },
  { id: 'letzte4Wochen', label: 'Letzte 4 Wochen' },
  { id: 'letzterMonat', label: 'Letzter Monat' },
  { id: 'letzte3Monate', label: 'Letzte 3 Monate' },
  { id: 'letzte6Monate', label: 'Letzte 6 Monate' },
  { id: 'letzte12Monate', label: 'Letzte 12 Monate' },
  { id: 'diesesJahr', label: 'Dieses Jahr' },
  { id: 'eigener', label: 'Eigener Zeitraum' },
];

/** Soll einer vollen Arbeitswoche (5 × 6:24 h = 32 h). */
export const SOLL_MINUTEN_PRO_WOCHE = 5 * SOLL_MINUTEN_PRO_ARBEITSTAG;

/** Ab wie viel Prozent über Soll eine Woche als "über Soll" gezählt wird. */
export const UEBER_SOLL_SCHWELLE_PROZENT = 10;

export function deutlichUeberSoll(ist: number, soll: number): boolean {
  if (soll === 0) return ist > 0;
  return ist > soll * (1 + UEBER_SOLL_SCHWELLE_PROZENT / 100);
}

/** Obergrenze für einen (eigenen) Zeitraum - jeder Tag ist ein eigener Speicher-Abruf. Zwei
 * Jahre sind weit über dem, was in einem Gespräch sinnvoll gezeigt wird. */
export const MAX_ZEITRAUM_TAGE = 731;

const MONATE_KURZ = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const MONATE_LANG = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const WOCHENTAGE_KURZ = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

function keyVon(d: Date): string {
  return dateKey(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

export function parseKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** "2026-09-01" -> "01.09.2026" */
export function fmtDatum(key: string): string {
  const [y, m, d] = key.split('-');
  return `${d}.${m}.${y}`;
}

function montag(d: Date): Date {
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  r.setDate(r.getDate() - ((r.getDay() + 6) % 7));
  return r;
}

/** ISO-8601-Kalenderwoche (Woche mit dem ersten Donnerstag des Jahres = KW 1). */
export function isoKalenderwoche(d: Date): { jahr: number; kw: number } {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const tagNr = (t.getUTCDay() + 6) % 7; // Mo=0
  t.setUTCDate(t.getUTCDate() - tagNr + 3); // Donnerstag dieser Woche
  const jahr = t.getUTCFullYear();
  const ersterDo = new Date(Date.UTC(jahr, 0, 4));
  const kw = 1 + Math.round(((t.getTime() - ersterDo.getTime()) / 86400000 - 3 + ((ersterDo.getUTCDay() + 6) % 7)) / 7);
  return { jahr, kw };
}

/**
 * Liefert den Zeitraum (von/bis als dateKey, jeweils inklusive) für eine Schnellwahl.
 * Grundsatz: nur ganze, ABGESCHLOSSENE Kalenderwochen (Mo-So). Monate werden nach der
 * Donnerstag-Regel auf Wochen abgebildet (siehe donnerstagDerWoche), "Dieses Jahr" beginnt
 * am Montag der KW 1.
 * Für 'eigener' liefert die Funktion den Standard-Vorschlag (= letzte 3 Monate), den die
 * Datumsfelder dann vorbelegen.
 */
/** Monatszuordnung einer Woche nach ISO-Regel: die Woche gehört zu dem Monat, in dem ihr
 * Donnerstag liegt. So beginnen und enden Monatszeiträume immer an Wochengrenzen
 * (Nutzerwunsch 14.12.2026), ohne angebrochene Wochen am Rand. */
export function donnerstagDerWoche(d: Date): Date {
  const r = montag(d);
  r.setDate(r.getDate() + 3);
  return r;
}

/** Montag der ersten / Sonntag der letzten Woche, deren Donnerstag im Monat liegt. */
function wochenDesMonats(jahr: number, monat0: number): { von: Date; bis: Date } {
  const erster = new Date(jahr, monat0, 1);
  const ersterDo = new Date(jahr, monat0, 1 + ((4 - erster.getDay() + 7) % 7));
  const letzter = new Date(jahr, monat0 + 1, 0);
  const letzterDo = new Date(jahr, monat0 + 1, -((letzter.getDay() - 4 + 7) % 7));
  const von = new Date(ersterDo); von.setDate(von.getDate() - 3);
  const bis = new Date(letzterDo); bis.setDate(bis.getDate() + 3);
  return { von, bis };
}

export function zeitraumFuerPreset(preset: ZeitraumPreset, heute: Date = new Date()): { von: string; bis: string } {
  const h = new Date(heute.getFullYear(), heute.getMonth(), heute.getDate());
  const dieseWocheMo = montag(h);
  const letzterSo = new Date(dieseWocheMo); letzterSo.setDate(letzterSo.getDate() - 1);
  // Nur ganze, abgeschlossene Kalenderwochen: Ende höchstens der letzte vergangene Sonntag.
  const bisSpaetestens = (d: Date) => keyVon(d > letzterSo ? letzterSo : d);
  const monateZurueck = (n: number) => {
    const start = new Date(h.getFullYear(), h.getMonth() - n, 1);
    const ende = new Date(h.getFullYear(), h.getMonth() - 1, 1);
    return {
      von: keyVon(wochenDesMonats(start.getFullYear(), start.getMonth()).von),
      bis: bisSpaetestens(wochenDesMonats(ende.getFullYear(), ende.getMonth()).bis),
    };
  };
  switch (preset) {
    case 'letzteWoche': {
      const mo = new Date(dieseWocheMo); mo.setDate(mo.getDate() - 7);
      return { von: keyVon(mo), bis: keyVon(letzterSo) };
    }
    case 'letzte4Wochen': {
      const mo = new Date(dieseWocheMo); mo.setDate(mo.getDate() - 28);
      return { von: keyVon(mo), bis: keyVon(letzterSo) };
    }
    case 'letzterMonat': return monateZurueck(1);
    case 'letzte3Monate': return monateZurueck(3);
    case 'letzte6Monate': return monateZurueck(6);
    case 'letzte12Monate': return monateZurueck(12);
    case 'diesesJahr': {
      // Ab Montag der KW 1 bis zur letzten abgeschlossenen Woche. Gibt es im neuen Jahr noch
      // keine abgeschlossene Woche, dann das ganze Vorjahr.
      let von = wochenDesMonats(h.getFullYear(), 0).von;
      if (von > letzterSo) von = wochenDesMonats(h.getFullYear() - 1, 0).von;
      return { von: keyVon(von), bis: keyVon(letzterSo) };
    }
    case 'eigener':
    default:
      return monateZurueck(3);
  }
}

/** Alle dateKeys von..bis (inklusive), höchstens MAX_ZEITRAUM_TAGE. Leer, wenn bis < von. */
export function tageImZeitraum(von: string, bis: string): string[] {
  const keys: string[] = [];
  if (!von || !bis || bis < von) return keys;
  const d = parseKey(von);
  for (let i = 0; i < MAX_ZEITRAUM_TAGE; i++) {
    const k = keyVon(d);
    if (k > bis) break;
    keys.push(k);
    d.setDate(d.getDate() + 1);
  }
  return keys;
}

export type Gruppierung = 'tag' | 'woche' | 'monat';

/** Automatische Balken-Einteilung: wenige Tage -> je Tag, bis ~6 Monate -> je Kalenderwoche,
 * darüber -> je Monat (sonst würden die Balken zu schmal, um im Gespräch lesbar zu sein). */
export function gruppierungFuer(anzahlTage: number): Gruppierung {
  if (anzahlTage <= 14) return 'tag';
  if (anzahlTage <= 190) return 'woche';
  return 'monat';
}

export interface MehrarbeitPeriode {
  /** Kurzlabel unter dem Balken, z.B. "KW 50", "Mo 07.12.", "Sep 26". */
  label: string;
  /** Ausführliche Beschreibung, z.B. "07.12. – 13.12.2026". */
  langLabel: string;
  ist: number;   // Minuten
  soll: number;  // Minuten
  mehr: number;  // ist - soll, Minuten (kann negativ sein)
  /** Aufsummierte Mehrarbeit bis einschließlich dieser Periode. */
  kumuliert: number;
  /** Tage im Homeoffice bzw. extern/vor Ort (siehe arbeitsortDesTages). */
  hoTage: number;
  externTage: number;
  /** Gleitfrei-Tage in dieser Periode (werden am Balken gekennzeichnet, damit eine Woche mit
   * Überstundenabbau nicht wie eine "schwache" Woche aussieht). */
  gleittage: number;
}

export interface ArbeitsortMonat {
  label: string;
  hoTage: number;
  externTage: number;
  /** hoTage + externTage */
  tage: number;
}

/**
 * Arbeitsort eines Tages für die Homeoffice-/Extern-Statistik (Nutzerwunsch 14.12.2026):
 * - 'extern': Arbeitstag (Typ A) mit ho=false - wie der "Vor Ort"-Zähler der Monatsansicht.
 *   Zählt auch ohne erfasste Zeit (ho=false ist eine bewusste Eingabe), außerdem jeder andere
 *   Tag (z.B. Wochenende) mit Arbeitszeit und ho=false (Reise).
 * - 'ho': Tag mit erfasster Arbeitszeit und ho=true. OHNE erfasste Zeit zählt ein Tag NICHT
 *   als Homeoffice, weil emptyEntry() ho=true für jeden Tag vorbelegt - ein vergessener Tag
 *   würde die Homeoffice-Quote sonst künstlich erhöhen.
 * - null: kein Arbeitstag (Urlaub, Krank, frei, Wochenende ohne Arbeit, nicht erfasst).
 */
export function arbeitsortDesTages(e: TagesEintrag, ist: number): 'ho' | 'extern' | null {
  if (!e.ho && (e.typ === 'A' || ist > 0)) return 'extern';
  if (e.ho && ist > 0) return 'ho';
  return null;
}

export interface MehrarbeitAuswertung {
  von: string;
  bis: string;
  gruppierung: Gruppierung;
  perioden: MehrarbeitPeriode[];
  gesamtIst: number;
  gesamtSoll: number;
  /** gesamtIst - gesamtSoll */
  mehrarbeit: number;
  /** Mehrarbeit in % des Solls (0, wenn kein Soll im Zeitraum). */
  prozent: number;
  /** Mehrarbeit umgerechnet in vertragliche Arbeitstage à 6:24 h. */
  zusaetzlicheArbeitstage: number;
  /** Ø Mehrarbeit je voller Arbeitswoche (= je 5 × 6:24 h = 32 h Soll). Bezogen auf das Soll
   * statt auf Kalenderwochen, damit Urlaubs-/Krank-/Feiertage und angebrochene Wochen am Rand
   * des Zeitraums den Durchschnitt nicht verwässern (Nutzer-Rückfrage 14.12.2026). */
  mehrProArbeitswoche: number;
  arbeitstage: number;
  /** Perioden, in denen das Ist MEHR ALS 10 % über dem Soll lag (Nutzerwunsch 14.12.2026:
   * knapp über Soll soll nicht als "über Soll" zählen). Perioden ohne Soll, aber mit Arbeit
   * (z.B. im Urlaub gearbeitet), zählen mit - dort ist jede Stunde Mehrarbeit. */
  periodenUeberSoll: number;
  /** Perioden, die für "X von Y über Soll" zählen: alle außer solchen ohne Soll UND ohne
   * Arbeit (komplett Urlaub/krank/frei bzw. Wochenende) - die würden Y sonst künstlich
   * erhöhen. */
  periodenGewertet: number;
  /** Anzahl der dabei ausgelassenen Perioden (Soll 0, Ist 0). */
  periodenOhneSoll: number;
  /** Arbeitstage (Typ A) ohne jede erfasste Arbeitszeit - zählen mit 0 h und drücken damit
   * die Mehrarbeit. Wird in der Ansicht als Hinweis gezeigt, damit nichts Vergessenes die
   * Zahl im Gespräch kleiner macht als sie ist. */
  tageOhneZeit: string[];
  anzahlTage: number;
  hoTage: number;
  externTage: number;
  /** Homeoffice-/Extern-Tage je Monat (Wochen nach Donnerstag-Regel zugeordnet, unabhängig
   * von der Balken-Einteilung). */
  arbeitsortProMonat: ArbeitsortMonat[];
  /** Anzahl Gleitfrei-Tage (Überstundenabbau) im Zeitraum. */
  gleittage: number;
}

export function berechneMehrarbeit(
  von: string, bis: string, entries: Record<string, TagesEintrag>,
  gruppierung?: Gruppierung,
): MehrarbeitAuswertung {
  const keys = tageImZeitraum(von, bis);
  const gr = gruppierung ?? gruppierungFuer(keys.length);
  const perioden: MehrarbeitPeriode[] = [];
  const tageOhneZeit: string[] = [];
  let gesamtIst = 0, gesamtSoll = 0, arbeitstage = 0, kumuliert = 0;

  let aktuellerSchluessel: string | null = null;
  let akt: { label: string; ersterKey: string; letzterKey: string; ist: number; soll: number; ho: number; ext: number; gt: number } | null = null;
  let hoTage = 0, externTage = 0, gleittage = 0;
  const arbeitsortProMonat: ArbeitsortMonat[] = [];
  let monatSchluessel: string | null = null;

  const abschliessen = () => {
    if (!akt) return;
    const mehr = akt.ist - akt.soll;
    kumuliert += mehr;
    const a = parseKey(akt.ersterKey), b = parseKey(akt.letzterKey);
    let langLabel: string;
    if (gr === 'tag') {
      langLabel = `${WOCHENTAGE_KURZ[a.getDay()]} ${fmtDatum(akt.ersterKey)}`;
    } else {
      langLabel = `${pad(a.getDate())}.${pad(a.getMonth() + 1)}. – ${pad(b.getDate())}.${pad(b.getMonth() + 1)}.${b.getFullYear()}`;
    }
    perioden.push({ label: akt.label, langLabel, ist: akt.ist, soll: akt.soll, mehr, kumuliert, hoTage: akt.ho, externTage: akt.ext, gleittage: akt.gt });
  };

  for (const key of keys) {
    const d = parseKey(key);
    const gespeichert = entries[key];
    const e = gespeichert ?? emptyEntry(d.getFullYear(), d.getMonth() + 1, d.getDate());
    const ist = arbeitszeitMinuten(e);
    const soll = sollMinutenFuerTyp(e.typ);
    if (e.typ === 'G') gleittage++;
    if (e.typ === 'A') arbeitstage++;
    if (fehltArbeitszeit(gespeichert, e.typ)) tageOhneZeit.push(key);

    let schluessel: string, label: string;
    if (gr === 'tag') {
      schluessel = key;
      label = `${WOCHENTAGE_KURZ[d.getDay()]} ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.`;
    } else if (gr === 'woche') {
      const { jahr, kw } = isoKalenderwoche(d);
      schluessel = `${jahr}-W${kw}`;
      label = `KW ${kw}`;
    } else {
      const doM = donnerstagDerWoche(d);
      schluessel = `${doM.getFullYear()}-${doM.getMonth()}`;
      label = `${MONATE_KURZ[doM.getMonth()]} ${String(doM.getFullYear()).slice(2)}`;
    }
    if (schluessel !== aktuellerSchluessel) {
      abschliessen();
      aktuellerSchluessel = schluessel;
      akt = { label, ersterKey: key, letzterKey: key, ist: 0, soll: 0, ho: 0, ext: 0, gt: 0 };
    }
    const doO = donnerstagDerWoche(d);
    const mk = `${doO.getFullYear()}-${doO.getMonth()}`;
    if (mk !== monatSchluessel) {
      monatSchluessel = mk;
      arbeitsortProMonat.push({ label: `${MONATE_LANG[doO.getMonth()]} ${doO.getFullYear()}`, hoTage: 0, externTage: 0, tage: 0 });
    }
    const ort = arbeitsortDesTages(e, ist);
    const monat = arbeitsortProMonat[arbeitsortProMonat.length - 1];
    if (ort === 'ho') { akt!.ho++; hoTage++; monat.hoTage++; monat.tage++; }
    if (ort === 'extern') { akt!.ext++; externTage++; monat.externTage++; monat.tage++; }
    if (e.typ === 'G') akt!.gt++;
    akt!.ist += ist;
    akt!.soll += soll;
    akt!.letzterKey = key;
    gesamtIst += ist;
    gesamtSoll += soll;
  }
  abschliessen();

  const mehrarbeit = gesamtIst - gesamtSoll;
  const ohneSoll = perioden.filter((p) => p.soll === 0 && p.ist === 0).length;
  return {
    von, bis, gruppierung: gr, perioden,
    gesamtIst, gesamtSoll, mehrarbeit,
    prozent: gesamtSoll > 0 ? (mehrarbeit / gesamtSoll) * 100 : 0,
    zusaetzlicheArbeitstage: mehrarbeit / SOLL_MINUTEN_PRO_ARBEITSTAG,
    mehrProArbeitswoche: gesamtSoll > 0 ? mehrarbeit / (gesamtSoll / SOLL_MINUTEN_PRO_WOCHE) : 0,
    arbeitstage,
    periodenUeberSoll: perioden.filter((p) => deutlichUeberSoll(p.ist, p.soll)).length,
    periodenGewertet: perioden.length - ohneSoll,
    periodenOhneSoll: ohneSoll,
    tageOhneZeit,
    anzahlTage: keys.length,
    hoTage, externTage, arbeitsortProMonat, gleittage,
  };
}

/** Kalenderwochen-Bereich, z.B. "KW 36–48" bzw. über den Jahreswechsel "KW 49/2025 – KW 48/2026". */
export function kwBereich(von: string, bis: string): string {
  if (!von || !bis || bis < von) return '';
  const a = isoKalenderwoche(parseKey(von)), b = isoKalenderwoche(parseKey(bis));
  if (a.jahr === b.jahr && a.kw === b.kw) return `KW ${a.kw}`;
  if (a.jahr === b.jahr) return `KW ${a.kw}–${b.kw}`;
  return `KW ${a.kw}/${a.jahr} – KW ${b.kw}/${b.jahr}`;
}

/** Minuten -> "52:30" bzw. mit Vorzeichen "+52:30" / "−3:15" (echtes Minuszeichen). Stunden
 * ohne führende Null, da Summen über Monate dreistellig werden. */
export function fmtStunden(min: number, mitVorzeichen = false): string {
  const r = Math.round(min);
  const s = r < 0 ? '−' : mitVorzeichen && r > 0 ? '+' : '';
  const a = Math.abs(r);
  return `${s}${Math.floor(a / 60)}:${pad(a % 60)}`;
}

/** Zahl im deutschen Format mit fester Nachkommastelle, z.B. 13.4 -> "13,4". */
export function fmtDezimal(n: number, stellen = 1): string {
  return n.toLocaleString('de-DE', { minimumFractionDigits: stellen, maximumFractionDigits: stellen });
}
