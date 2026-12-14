import { describe, it, expect } from 'vitest';
import {
  berechneMehrarbeit, zeitraumFuerPreset, tageImZeitraum, gruppierungFuer, isoKalenderwoche,
  fmtStunden, fmtDezimal, MAX_ZEITRAUM_TAGE, deutlichUeberSoll, kwBereich,
} from '../mehrarbeit';
import { SOLL_MINUTEN_PRO_ARBEITSTAG } from '../arbeitszeit';
import { leererEintrag as eintrag } from '../../lib/export/__tests__/testFixtures';
import type { TagesEintrag } from '../types';

// Montag, 14.12.2026
const HEUTE = new Date(2026, 11, 14, 20, 30);

describe('zeitraumFuerPreset', () => {
  it('liefert nur abgeschlossene Wochen', () => {
    expect(zeitraumFuerPreset('letzteWoche', HEUTE)).toEqual({ von: '2026-12-07', bis: '2026-12-13' });
    expect(zeitraumFuerPreset('letzte4Wochen', HEUTE)).toEqual({ von: '2026-11-16', bis: '2026-12-13' });
  });

  it('nimmt mitten in der Woche ebenfalls die zuletzt abgeschlossene Woche', () => {
    const mittwoch = new Date(2026, 11, 16);
    expect(zeitraumFuerPreset('letzteWoche', mittwoch)).toEqual({ von: '2026-12-07', bis: '2026-12-13' });
  });

  it('bildet Monate auf ganze Kalenderwochen ab (Woche gehört zum Monat ihres Donnerstags)', () => {
    // November 2026: KW 45 (Mo 02.11.) bis KW 48 (So 29.11.)
    expect(zeitraumFuerPreset('letzterMonat', HEUTE)).toEqual({ von: '2026-11-02', bis: '2026-11-29' });
    // September beginnt mit der Woche ab Mo 31.08. (Donnerstag 03.09.)
    expect(zeitraumFuerPreset('letzte3Monate', HEUTE)).toEqual({ von: '2026-08-31', bis: '2026-11-29' });
    expect(zeitraumFuerPreset('letzte12Monate', HEUTE)).toEqual({ von: '2025-12-01', bis: '2026-11-29' });
    // Dezember 2026 endet mit der Woche bis So 03.01.2027 (Donnerstag 31.12.)
    expect(zeitraumFuerPreset('letzterMonat', new Date(2027, 0, 10))).toEqual({ von: '2026-11-30', bis: '2027-01-03' });
  });

  it('kappt eine noch nicht abgeschlossene letzte Monatswoche', () => {
    // Sa 02.05.2026: die Woche 27.04.-03.05. gehört zum April (Do 30.04.), ist aber nicht fertig
    expect(zeitraumFuerPreset('letzterMonat', new Date(2026, 4, 2))).toEqual({ von: '2026-03-30', bis: '2026-04-26' });
  });

  it('"Dieses Jahr" beginnt mit KW 1 und endet mit der letzten abgeschlossenen Woche', () => {
    expect(zeitraumFuerPreset('diesesJahr', HEUTE)).toEqual({ von: '2025-12-29', bis: '2026-12-13' });
    // Fr 01.01.2027: noch keine abgeschlossene Woche in 2027 -> Vorjahr
    expect(zeitraumFuerPreset('diesesJahr', new Date(2027, 0, 1))).toEqual({ von: '2025-12-29', bis: '2026-12-27' });
  });
});

describe('tageImZeitraum / gruppierungFuer / isoKalenderwoche', () => {
  it('zählt inklusive beider Enden, leer bei vertauschten Daten', () => {
    expect(tageImZeitraum('2026-02-27', '2026-03-02')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
    expect(tageImZeitraum('2026-03-02', '2026-03-01')).toEqual([]);
  });

  it('begrenzt sehr lange Zeiträume', () => {
    expect(tageImZeitraum('2020-01-01', '2026-12-31')).toHaveLength(MAX_ZEITRAUM_TAGE);
  });

  it('wählt die Balken-Einteilung nach Länge', () => {
    expect(gruppierungFuer(7)).toBe('tag');
    expect(gruppierungFuer(91)).toBe('woche');
    expect(gruppierungFuer(365)).toBe('monat');
  });

  it('rechnet ISO-Kalenderwochen korrekt, auch an Jahresgrenzen', () => {
    expect(isoKalenderwoche(new Date(2026, 11, 14))).toEqual({ jahr: 2026, kw: 51 });
    expect(isoKalenderwoche(new Date(2026, 0, 1))).toEqual({ jahr: 2026, kw: 1 });
    expect(isoKalenderwoche(new Date(2027, 0, 1))).toEqual({ jahr: 2026, kw: 53 });
    expect(isoKalenderwoche(new Date(2025, 11, 29))).toEqual({ jahr: 2026, kw: 1 });
  });
});

describe('berechneMehrarbeit', () => {
  // KW 50/2026: Mo 07.12. - So 13.12.
  function woche(zeiten: Partial<TagesEintrag>[]): Record<string, TagesEintrag> {
    const r: Record<string, TagesEintrag> = {};
    zeiten.forEach((z, i) => { r[`2026-12-${String(7 + i).padStart(2, '0')}`] = eintrag(z); });
    return r;
  }

  it('summiert Ist und Soll und berechnet die Mehrarbeit', () => {
    // 5 Arbeitstage à 8 h = 40 h Ist, Soll 5 × 6:24 = 32 h -> 8 h Mehrarbeit
    const acht = { typ: 'A' as const, start: '08:00', ende: '16:00', pause: '' };
    const entries = woche([acht, acht, acht, acht, acht, { typ: 'W' }, { typ: 'W' }]);
    const a = berechneMehrarbeit('2026-12-07', '2026-12-13', entries);
    expect(a.gesamtIst).toBe(40 * 60);
    expect(a.gesamtSoll).toBe(5 * SOLL_MINUTEN_PRO_ARBEITSTAG);
    expect(a.mehrarbeit).toBe(8 * 60);
    expect(a.prozent).toBeCloseTo(25);
    expect(a.zusaetzlicheArbeitstage).toBeCloseTo(480 / 384);
    expect(a.mehrProArbeitswoche).toBeCloseTo(480);
    expect(a.periodenGewertet).toBe(5); // Sa+So ohne Arbeit zählen nicht mit
    expect(a.periodenOhneSoll).toBe(2);
    expect(a.arbeitstage).toBe(5);
    expect(a.tageOhneZeit).toEqual([]);
    expect(a.gruppierung).toBe('tag');
    expect(a.perioden).toHaveLength(7);
  });

  it('zählt Arbeit am Wochenende voll als Mehrarbeit und Urlaub ohne Soll', () => {
    const entries = woche([
      { typ: 'U' }, { typ: 'U' }, { typ: 'U' }, { typ: 'U' }, { typ: 'U' },
      { typ: 'W', start: '10:00', ende: '12:00', pause: '' }, { typ: 'W' },
    ]);
    const a = berechneMehrarbeit('2026-12-07', '2026-12-13', entries);
    expect(a.gesamtSoll).toBe(0);
    expect(a.mehrarbeit).toBe(120);
    expect(a.prozent).toBe(0); // kein Soll -> keine Prozentangabe
  });

  it('rechnet Gleitfrei als Überstundenabbau (Soll 6:24, Ist 0)', () => {
    const acht = { typ: 'A' as const, start: '08:00', ende: '16:00', pause: '' };
    const entries = woche([acht, acht, acht, acht, { typ: 'G' }]);
    const a = berechneMehrarbeit('2026-12-07', '2026-12-13', entries);
    expect(a.gesamtSoll).toBe(5 * SOLL_MINUTEN_PRO_ARBEITSTAG);
    expect(a.mehrarbeit).toBe(4 * 480 - 5 * SOLL_MINUTEN_PRO_ARBEITSTAG); // +6:24 statt +12:48
    expect(a.gleittage).toBe(1);
    expect(a.perioden[4].gleittage).toBe(1);
    expect(a.tageOhneZeit).toEqual([]); // Gleittag ohne Zeit ist kein vergessener Tag
  });

  it('meldet Arbeitstage ohne erfasste Zeit (auch ganz fehlende Einträge)', () => {
    const entries = woche([{ typ: 'A', start: '08:00', ende: '17:00', pause: '30' }]);
    const a = berechneMehrarbeit('2026-12-07', '2026-12-13', entries);
    // Di-Fr ohne Eintrag -> Standard-Tagestyp A ohne Zeit
    expect(a.tageOhneZeit).toEqual(['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']);
    expect(a.gesamtSoll).toBe(5 * SOLL_MINUTEN_PRO_ARBEITSTAG);
  });

  it('gruppiert nach Kalenderwoche mit laufender Summe', () => {
    const entries: Record<string, TagesEintrag> = {
      '2026-11-30': eintrag({ start: '08:00', ende: '18:00', pause: '' }), // KW 49, +3:36
      '2026-12-07': eintrag({ start: '08:00', ende: '14:00', pause: '' }), // KW 50, -0:24
    };
    const a = berechneMehrarbeit('2026-11-30', '2026-12-13', entries, 'woche');
    expect(a.perioden.map((p) => p.label)).toEqual(['KW 49', 'KW 50']);
    // ohne Einträge zählen die übrigen Werktage mit 0 h, das Soll aber voll
    expect(a.perioden[0].soll).toBe(5 * SOLL_MINUTEN_PRO_ARBEITSTAG);
    expect(a.perioden[0].ist).toBe(600);
    expect(a.perioden[1].kumuliert).toBe(a.perioden[0].mehr + a.perioden[1].mehr);
    expect(a.perioden[1].langLabel).toBe('07.12. – 13.12.2026');
  });

  it('lässt komplette Urlaubswochen bei "X von Y" und im Ø pro Arbeitswoche weg', () => {
    const acht = { start: '08:00', ende: '16:00', pause: '' };
    const entries: Record<string, TagesEintrag> = {};
    // KW 49: 5 × 8 h (+8 h), KW 50: komplett Urlaub
    ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].forEach((k) => { entries[k] = eintrag(acht); });
    ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].forEach((k) => { entries[k] = eintrag({ typ: 'U' }); });
    const a = berechneMehrarbeit('2026-11-30', '2026-12-13', entries, 'woche');
    expect(a.perioden).toHaveLength(2);
    expect(a.periodenUeberSoll).toBe(1);
    expect(a.periodenGewertet).toBe(1);
    expect(a.periodenOhneSoll).toBe(1);
    // nicht 4 h (8 h verteilt auf 2 Kalenderwochen), sondern 8 h je Arbeitswoche
    expect(a.mehrProArbeitswoche).toBe(480);
  });

  it('rechnet den Ø pro Arbeitswoche anteilig bei einzelnen Urlaubstagen', () => {
    // 3 Tage Urlaub, 2 Tage à 8 h: Soll 12:48, Mehr 3:12 -> je 32 h Soll: 8 h
    const entries: Record<string, TagesEintrag> = {
      '2026-12-07': eintrag({ start: '08:00', ende: '16:00', pause: '' }),
      '2026-12-08': eintrag({ start: '08:00', ende: '16:00', pause: '' }),
      '2026-12-09': eintrag({ typ: 'U' }), '2026-12-10': eintrag({ typ: 'U' }), '2026-12-11': eintrag({ typ: 'U' }),
    };
    const a = berechneMehrarbeit('2026-12-07', '2026-12-13', entries, 'woche');
    expect(a.mehrarbeit).toBe(192);
    expect(a.mehrProArbeitswoche).toBeCloseTo(480);
  });

  it('gruppiert lange Zeiträume nach Monat', () => {
    const a = berechneMehrarbeit('2026-01-01', '2026-12-31', {});
    expect(a.gruppierung).toBe('monat');
    expect(a.perioden).toHaveLength(12);
    expect(a.perioden[0].label).toBe('Jan 26');
  });

  it('liefert für einen leeren Zeitraum nur Nullen', () => {
    const a = berechneMehrarbeit('2026-12-10', '2026-12-01', {});
    expect(a.perioden).toEqual([]);
    expect(a.mehrarbeit).toBe(0);
    expect(a.mehrProArbeitswoche).toBe(0);
  });
});

describe('Wochen mehr als 10 % über Soll', () => {
  it('zählt nur Wochen mit mehr als 10 % über Soll', () => {
    const entries: Record<string, TagesEintrag> = {};
    const setze = (montag: string[], ende: string) => montag.forEach((k) => { entries[k] = eintrag({ start: '08:00', ende, pause: '' }); });
    // KW 48: 5 × 7:00 = 35:00 (+9,4 %) -> zählt NICHT
    setze(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27'], '15:00');
    // KW 49: 5 × 7:15 = 36:15 (+13,3 %) -> zählt
    setze(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'], '15:15');
    // KW 50: komplett Urlaub, aber Samstag 2 h gearbeitet -> zählt (Soll 0, Arbeit > 0)
    ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].forEach((k) => { entries[k] = eintrag({ typ: 'U' }); });
    entries['2026-12-12'] = eintrag({ typ: 'W', start: '10:00', ende: '12:00', pause: '' });
    const a = berechneMehrarbeit('2026-11-23', '2026-12-13', entries, 'woche');
    expect(a.periodenUeberSoll).toBe(2);
    expect(a.periodenGewertet).toBe(3);
  });

  it('wertet genau 10 % noch nicht als darüber', () => {
    expect(deutlichUeberSoll(1920 * 1.1, 1920)).toBe(false);
    expect(deutlichUeberSoll(1920 * 1.1 + 1, 1920)).toBe(true);
  });
});

describe('Homeoffice / extern', () => {
  it('zählt Homeoffice nur mit erfasster Zeit, extern auch ohne', () => {
    const zeit = { start: '08:00', ende: '16:00', pause: '' };
    const entries: Record<string, TagesEintrag> = {
      '2026-11-30': eintrag({ ...zeit, ho: true }),
      '2026-12-01': eintrag({ ...zeit, ho: true }),
      '2026-12-02': eintrag({ ...zeit, ho: false }),
      '2026-12-03': eintrag({ ho: false }),           // extern ohne Zeit (z.B. Reisetag)
      '2026-12-04': eintrag({ ho: true }),            // vergessen -> weder noch
      '2026-12-05': eintrag({ typ: 'W', ...zeit, ho: false }), // Samstag unterwegs
      '2026-12-07': eintrag({ typ: 'U', ho: true }),  // Urlaub -> zählt nicht
    };
    const a = berechneMehrarbeit('2026-11-30', '2026-12-13', entries, 'woche');
    expect(a.hoTage).toBe(2);
    expect(a.externTage).toBe(3);
    expect(a.perioden[0]).toMatchObject({ hoTage: 2, externTage: 3 });
    expect(a.perioden[1]).toMatchObject({ hoTage: 0, externTage: 0 });
    // Mo 30.11. gehört zur Woche mit Do 03.12. -> Dezember
    expect(a.arbeitsortProMonat).toEqual([
      { label: 'Dezember 2026', hoTage: 2, externTage: 3, tage: 5 },
    ]);
  });
});

describe('kwBereich', () => {
  it('nennt die Kalenderwochen des Zeitraums', () => {
    expect(kwBereich('2026-08-31', '2026-11-29')).toBe('KW 36–48');
    expect(kwBereich('2026-12-07', '2026-12-13')).toBe('KW 50');
    expect(kwBereich('2025-12-01', '2026-11-29')).toBe('KW 49/2025 – KW 48/2026');
  });
});

describe('Formatierung', () => {
  it('formatiert Stunden mit Vorzeichen', () => {
    expect(fmtStunden(3150, true)).toBe('+52:30');
    expect(fmtStunden(-195, true)).toBe('−3:15');
    expect(fmtStunden(0, true)).toBe('0:00');
    expect(fmtStunden(26554)).toBe('442:34');
  });

  it('formatiert Dezimalzahlen deutsch', () => {
    expect(fmtDezimal(13.44)).toBe('13,4');
  });
});
