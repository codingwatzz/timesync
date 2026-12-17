import { describe, it, expect } from 'vitest';
import { fruehstueckTageErmitteln } from '../fruehstueck';

const HOTEL_TEXT = 'Hotel Am Markt Mannheim\nRechnung Nr. 4711\nAnreise: 07.12.2026\nAbreise: 09.12.2026\n2 Übernachtungen inkl. Frühstück 238,00 €\nZu zahlender Betrag 238,00 €';
const lesen = async () => HOTEL_TEXT;
const pdf = 'data:application/pdf;base64,JVBERg==';

describe('fruehstueckTageErmitteln', () => {
  it('nimmt gespeicherte Tage direkt (ohne PDF zu lesen)', async () => {
    expect(await fruehstueckTageErmitteln({ feld: 'hotel', fruehstueckTage: ['2026-12-08'], dataUrl: null, name: 'x' }, async () => { throw new Error('nicht lesen'); }))
      .toEqual(['2026-12-08']);
  });
  it('liest ältere Hotelbelege aus dem PDF-Text', async () => {
    expect(await fruehstueckTageErmitteln({ feld: 'hotel', dataUrl: pdf, name: 'Hotel.pdf' }, lesen)).toEqual(['2026-12-08', '2026-12-09']);
  });
  it('kein Hotelbeleg oder keine Datei -> null', async () => {
    expect(await fruehstueckTageErmitteln({ feld: 'transport', dataUrl: pdf, name: 'DB.pdf' }, lesen)).toBeNull();
    expect(await fruehstueckTageErmitteln({ feld: 'hotel', dataUrl: null, name: 'H.pdf' }, lesen)).toBeNull();
  });
  it('Lesefehler (z. B. Scan ohne Text) -> null statt Absturz', async () => {
    expect(await fruehstueckTageErmitteln({ feld: 'hotel', dataUrl: pdf, name: 'H.pdf' }, async () => { throw new Error('kaputt'); })).toBeNull();
  });
});
