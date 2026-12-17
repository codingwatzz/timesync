import { describe, it, expect, beforeEach } from 'vitest';
import { belegZuTagSpeichern, pruefeBelegDatei, feldVorschlag, MAX_PDF_BYTES } from '../belegZuordnen';
import type { KVStore } from '../../store/types';
import type { BelegMeta, TagesEintrag } from '../../core/types';
import { leererEintrag } from '../export/__tests__/testFixtures';

function speicher(start: Record<string, string> = {}): KVStore & { daten: Map<string, string> } {
  const daten = new Map(Object.entries(start));
  return {
    daten,
    async get(key) { const v = daten.get(key); return v ? { key, value: v } : null; },
    async set(key, value) { daten.set(key, value); return { key, value }; },
    async delete(key) { daten.delete(key); return { key, deleted: true }; },
  };
}

const umwandeln = {
  pdf: async () => 'data:application/pdf;base64,AAA',
  foto: async () => 'data:application/pdf;base64,FOTO',
};

// localStorage für pendingReceiptLinks (Node-Umgebung)
beforeEach(() => {
  const m = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); }, clear: () => m.clear(), key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  } as Storage;
});

describe('belegZuTagSpeichern', () => {
  it('speichert ein PDF und hängt es an einen bestehenden Tageseintrag an', async () => {
    const vorher: TagesEintrag = leererEintrag({ start: '08:00', ende: '17:00', receiptIds: ['alt'] });
    const s = speicher({ 'entry:2026-12-10': JSON.stringify(vorher) });
    const pdf = new File(['%PDF'], 'DB_Ticket_Mannheim.pdf', { type: 'application/pdf' });
    const { rid, eintrag } = await belegZuTagSpeichern(s, '2026-12-10', pdf, 'transport', {}, umwandeln);

    const meta = JSON.parse(s.daten.get(`receipt:${rid}`)!) as BelegMeta;
    expect(meta).toMatchObject({ name: 'DB_Ticket_Mannheim.pdf', mime: 'application/pdf', date: '2026-12-10', feld: 'transport' });
    expect(eintrag.receiptIds).toEqual(['alt', rid]);
    expect(eintrag.start).toBe('08:00'); // übrige Daten bleiben unverändert
    expect(JSON.parse(s.daten.get('entry:2026-12-10')!).receiptIds).toEqual(['alt', rid]);
    expect(localStorage.length).toBe(0); // pendingReceiptLink-Vermerk wieder entfernt
  });

  it('merkt sich bei Hotelbelegen die Frühstückstage aus der Erkennung', async () => {
    const s = speicher();
    const hotel = await belegZuTagSpeichern(s, '2026-12-07', new File(['x'], 'Hotel.pdf', { type: 'application/pdf' }), 'hotel', { fruehstueckTage: ['2026-12-08'] }, umwandeln);
    expect((JSON.parse(s.daten.get(`receipt:${hotel.rid}`)!) as BelegMeta).fruehstueckTage).toEqual(['2026-12-08']);
    const bahn = await belegZuTagSpeichern(s, '2026-12-07', new File(['x'], 'DB.pdf', { type: 'application/pdf' }), 'transport', { fruehstueckTage: ['2026-12-08'] }, umwandeln);
    expect((JSON.parse(s.daten.get(`receipt:${bahn.rid}`)!) as BelegMeta).fruehstueckTage).toBeUndefined();
  });

  it('legt für einen noch leeren Tag einen Eintrag mit Standardwerten an', async () => {
    const s = speicher();
    const { eintrag } = await belegZuTagSpeichern(s, '2026-12-12', new File(['x'], 'Hotel.pdf', { type: 'application/pdf' }), 'hotel', {}, umwandeln);
    expect(eintrag.typ).toBe('W'); // Samstag -> Standard-Tagestyp bleibt
    expect(eintrag.receiptIds).toHaveLength(1);
  });

  it('setzt einen leeren Arbeitstag bei Reisebelegen auf "nicht Homeoffice", bestehende nie', async () => {
    const s = speicher({ 'entry:2026-12-09': JSON.stringify(leererEintrag({ ho: true })) });
    const neu = await belegZuTagSpeichern(s, '2026-12-10', new File(['x'], 'a.pdf', { type: 'application/pdf' }), 'transport', {}, umwandeln);
    expect(neu.eintrag.ho).toBe(false);
    const bestehend = await belegZuTagSpeichern(s, '2026-12-09', new File(['x'], 'b.pdf', { type: 'application/pdf' }), 'hotel', {}, umwandeln);
    expect(bestehend.eintrag.ho).toBe(true);
    const sonstiges = await belegZuTagSpeichern(s, '2026-12-11', new File(['x'], 'c.pdf', { type: 'application/pdf' }), 'sonstiges', {}, umwandeln);
    expect(sonstiges.eintrag.ho).toBe(true);
  });

  it('wandelt Fotos in ein PDF um und benennt sie entsprechend', async () => {
    const s = speicher();
    const { rid } = await belegZuTagSpeichern(s, '2026-12-10', new File(['x'], 'Quittung.jpg', { type: 'image/jpeg' }), 'bewirtung', {}, umwandeln);
    const meta = JSON.parse(s.daten.get(`receipt:${rid}`)!) as BelegMeta;
    expect(meta.name).toBe('Quittung.pdf');
    expect(meta.dataUrl).toContain('FOTO');
  });

  it('lässt den Vermerk stehen, wenn nur das Verknüpfen scheitert (Reparatur beim nächsten Start)', async () => {
    const s = speicher();
    const orig = s.set.bind(s);
    s.set = async (key, value) => { if (key.startsWith('entry:')) throw new Error('offline'); return orig(key, value); };
    await expect(belegZuTagSpeichern(s, '2026-12-10', new File(['x'], 'a.pdf', { type: 'application/pdf' }), '', {}, umwandeln)).rejects.toThrow('offline');
    expect(localStorage.length).toBe(1);
  });
});

describe('Betrag und Beschreibung übernehmen', () => {
  it('addiert den Betrag zum bisherigen Kostenfeld und setzt die Beschreibung nur bei leerem Tag', async () => {
    const s = speicher({ 'entry:2026-12-10': JSON.stringify(leererEintrag({ transport: '12.40', beschreibung: '' })) });
    const a = await belegZuTagSpeichern(s, '2026-12-10', new File(['x'], 'DB.pdf', { type: 'application/pdf' }), 'transport', { betrag: 50, beschreibung: 'ICE Mannheim → Berlin' }, umwandeln);
    expect(a.eintrag.transport).toBe('62,40');
    expect(a.eintrag.beschreibung).toBe('ICE Mannheim → Berlin');
    const b = await belegZuTagSpeichern(s, '2026-12-10', new File(['x'], 'DB2.pdf', { type: 'application/pdf' }), 'transport', { betrag: 7.6, beschreibung: 'Rückfahrt' }, umwandeln);
    expect(b.eintrag.transport).toBe('70,00');
    expect(b.eintrag.beschreibung).toBe('ICE Mannheim → Berlin'); // nicht überschrieben
  });

  it('übernimmt keinen Betrag ohne Kostenfeld', async () => {
    const s = speicher();
    const a = await belegZuTagSpeichern(s, '2026-12-10', new File(['x'], 'a.pdf', { type: 'application/pdf' }), '', { betrag: 20 }, umwandeln);
    expect(a.eintrag.sonstiges).toBe('');
  });
});

describe('pruefeBelegDatei / feldVorschlag', () => {
  it('lehnt zu große PDFs und fremde Dateitypen ab', () => {
    expect(pruefeBelegDatei({ name: 'a.pdf', type: 'application/pdf', size: MAX_PDF_BYTES + 1 })).toMatch(/zu groß/);
    expect(pruefeBelegDatei({ name: 'a.docx', type: 'application/msword', size: 10 })).toMatch(/Nur PDF/);
    expect(pruefeBelegDatei({ name: 'a.pdf', type: '', size: 10 })).toBeNull();
    expect(pruefeBelegDatei({ name: 'IMG_1.heic', type: 'image/heic', size: 10_000_000 })).toBeNull();
  });

  it('schlägt das Kostenfeld anhand des Dateinamens vor', () => {
    expect(feldVorschlag(['DB_Ticket_8E7K2.pdf'])).toBe('transport');
    expect(feldVorschlag(['Rechnung_Hotel_Mannheim.pdf'])).toBe('hotel');
    expect(feldVorschlag(['Restaurant_Beleg.jpg'])).toBe('bewirtung');
  });
});
