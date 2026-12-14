import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { belegAusText, datumAusDeutsch, betragAusDeutsch } from '../belegRegeln';

// Anonymisierte Texte echter Belege des Nutzers (so wie pdf.js sie ausliest - inkl. eines
// Private-Use-Zeichens U+E088 statt Bindestrich in der Hotelrechnung).
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

describe('belegAusText – echte Belege', () => {
  it('DB-Rechnung Hin- und Rückfahrt: Reisetag statt Kauf-/Rechnungsdatum, Bruttosumme, Strecke', () => {
    const v = belegAusText(fixture('beleg-db-rechnung.txt'), 'DB_Rechnung.pdf')!;
    expect(v).toMatchObject({
      belegart: 'bahn', kostenfeld: 'transport', datum: '2026-12-14', datumBis: '2026-12-16',
      betrag: 54.7, beschreibung: 'Bahn Mainz Hbf ↔ Bonn Hbf', sicherheit: 'hoch', quelle: 'pdf',
    });
    expect(v.hinweis).toMatch(/Hin- und Rückfahrt/);
  });

  it('Hotelrechnung: Anreisetag, Nächte, Gesamtbetrag brutto, Hotelname aus der Fußzeile', () => {
    const v = belegAusText(fixture('beleg-hotelrechnung.txt'), 'Rechnung.pdf')!;
    expect(v).toMatchObject({
      belegart: 'hotel', kostenfeld: 'hotel', datum: '2026-11-17', datumBis: '2026-11-18', naechte: 1,
      betrag: 153.24, beschreibung: 'Deutsches Haus Bonn, 1 Nacht', sicherheit: 'hoch',
    });
    expect(v.hinweis).toMatch(/Frühstück/);
  });
});

describe('belegAusText – weitere Fälle', () => {
  it('Hotel mit "Anreise/Abreise" und mehreren Nächten', () => {
    const v = belegAusText(`Hotel Am Markt Mannheim\nRechnung Nr. 4711\nAnreise: 07.12.2026\nAbreise: 10.12.2026\n3 Übernachtungen Einzelzimmer 3 x 119,00 € 357,00 €\nZu zahlender Betrag 357,00 €\nRechnungsdatum 10.12.2026`)!;
    expect(v).toMatchObject({ datum: '2026-12-07', datumBis: '2026-12-10', naechte: 3, betrag: 357, beschreibung: 'Hotel Am Markt Mannheim, 3 Nächte' });
  });

  it('einfache Bahnfahrt aus einer Fahrkarte', () => {
    const v = belegAusText(`Ihre Fahrkarte\nSuper Sparpreis\nHinfahrt am 03.12.2026\nMannheim Hbf → Berlin Hbf, 2. Klasse\nGesamtpreis 29,99 €\nbahn.de`)!;
    expect(v).toMatchObject({ belegart: 'bahn', datum: '2026-12-03', betrag: 29.99, beschreibung: 'Bahn Mannheim Hbf → Berlin Hbf' });
    expect(v.hinweis).toBe('');
  });

  it('Taxi-Quittung -> Sonstiges', () => {
    const v = belegAusText(`Taxi Zentrale Bonn\nQuittung\nDatum: 14.12.2026\nFahrpreis 23,50 EUR\nGesamtbetrag 23,50 EUR\nMwSt 7% enthalten`)!;
    expect(v).toMatchObject({ belegart: 'taxi', kostenfeld: 'sonstiges', datum: '2026-12-14', betrag: 23.5 });
  });

  it('Restaurant -> Bewirtung, Summe mit Tausenderpunkt', () => {
    const v = belegAusText(`Restaurant Zum Löwen\nBewirtungsbeleg\n05.12.2026 19:42\n4 x Menü 1.020,00\nSumme 1.234,50 €\nEC-Karte`)!;
    expect(v).toMatchObject({ kostenfeld: 'bewirtung', datum: '2026-12-05', betrag: 1234.5 });
  });

  it('liefert null bei (fast) leerem Text, z.B. eingescanntem PDF', () => {
    expect(belegAusText('  \n 1 / 1 \n')).toBeNull();
  });
});

describe('Hilfsfunktionen', () => {
  it('wandelt deutsche Datums- und Betragsangaben um', () => {
    expect(datumAusDeutsch('14', '12', '26')).toBe('2026-12-14');
    expect(datumAusDeutsch('31', '02', '2026')).toBeNull();
    expect(betragAusDeutsch('1.234,56')).toBe(1234.56);
  });
});
