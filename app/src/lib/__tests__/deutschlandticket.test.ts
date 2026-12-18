import { describe, it, expect } from 'vitest';
import { deutschlandticketErmitteln, mitDeutschlandticketInfo } from '../deutschlandticket';
import { belegAusText } from '../../core/belegRegeln';
import type { BelegMeta } from '../../core/types';

type M = Pick<BelegMeta, 'name' | 'dataUrl' | 'date' | 'deutschlandticket'>;

const DATA = 'data:application/pdf;base64,JVBERg==';
const lesen = (text: string) => async () => text;

describe('deutschlandticketErmitteln', () => {
  it('gespeicherter Merker gewinnt', async () => {
    expect(await deutschlandticketErmitteln({ name: 'x.pdf', deutschlandticket: false, dataUrl: DATA }, lesen('Deutschlandticket'))).toBe(false);
  });
  it('Dateiname', async () => {
    expect(await deutschlandticketErmitteln({ name: 'D-Ticket_Januar.pdf' })).toBe(true);
  });
  it('PDF-Text', async () => {
    expect(await deutschlandticketErmitteln({ name: 'Rechnung.pdf', dataUrl: DATA }, lesen('Rechnung Deutschland-Ticket Abo'))).toBe(true);
    expect(await deutschlandticketErmitteln({ name: 'Rechnung.pdf', dataUrl: DATA }, lesen('Hotel Bonn'))).toBe(false);
  });
  it('ohne Datei nicht ermittelbar, Lesefehler -> null', async () => {
    expect(await deutschlandticketErmitteln({ name: 'Rechnung.pdf' })).toBeNull();
    expect(await deutschlandticketErmitteln({ name: 'Rechnung.pdf', dataUrl: DATA }, async () => { throw new Error('scan'); })).toBeNull();
  });
});

describe('mitDeutschlandticketInfo', () => {
  it('nur Belege am Monatsersten werden ausgewertet', async () => {
    const r = await mitDeutschlandticketInfo<M>({ name: 'Rechnung.pdf', dataUrl: DATA, date: '2026-12-02' }, lesen('Deutschlandticket'));
    expect(r.deutschlandticket).toBeUndefined();
    const r1 = await mitDeutschlandticketInfo<M>({ name: 'Rechnung.pdf', dataUrl: DATA, date: '2026-12-01' }, lesen('Deutschlandticket'));
    expect(r1.deutschlandticket).toBe(true);
  });
});

describe('belegAusText – Deutschlandticket', () => {
  it('wird als Sonstiges am Monatsersten erkannt (auch bei DB-Regio-Rechnung)', () => {
    const text = 'DB Regio AG Rechnung Nr. 4711 Rechnungsdatum 28.11.2026 Deutschlandticket Abo '
      + 'Leistungszeitraum 01.12.2026 - 31.12.2026 Gesamtbetrag 58,00 EUR';
    const v = belegAusText(text, 'Rechnung.pdf');
    expect(v?.belegart).toBe('deutschlandticket');
    expect(v?.kostenfeld).toBe('sonstiges');
    expect(v?.datum).toBe('2026-12-01');
    expect(v?.betrag).toBe(58);
  });
});
