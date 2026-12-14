import { describe, it, expect } from 'vitest';
import { antwortAuswerten, belegErkennen } from '../belegErkennung';

const ERGEBNIS = {
  belegart: 'bahn', kostenfeld: 'transport', datum: '2026-12-10', datumBis: null, betrag: 59.9, waehrung: 'EUR',
  beschreibung: 'ICE Mannheim → Berlin', naechte: null, sicherheit: 'hoch', hinweis: '',
};

describe('antwortAuswerten', () => {
  it('liefert das Ergebnis bei Erfolg', () => {
    expect(antwortAuswerten({ status: 200, body: JSON.stringify({ ok: true, ergebnis: ERGEBNIS }) }).betrag).toBe(59.9);
  });
  it('gibt die Fehlermeldung der Funktion weiter', () => {
    expect(() => antwortAuswerten({ status: 503, body: JSON.stringify({ ok: false, fehler: 'Belegerkennung ist noch nicht eingerichtet (API-Schlüssel fehlt)' }) }))
      .toThrow(/nicht eingerichtet/);
  });
  it('meldet eine fehlende Funktion verständlich', () => {
    expect(() => antwortAuswerten({ status: 404, body: '' })).toThrow('Belegerkennung ist noch nicht eingerichtet');
  });
});

describe('belegErkennen ohne KI (Standard)', () => {
  it('liest digitale PDFs per Regeln aus, ohne die KI zu fragen', async () => {
    const pdf = new File(['%PDF'], 'DB.pdf', { type: 'application/pdf' });
    let kiGefragt = false;
    const v = await belegErkennen(pdf, new Date(2026, 11, 14), {
      pdfText: async () => 'DB Fernverkehr AG\nRechnungsdatum: 14.12.2026\n11.12.26 Fahrkarte Flexpreis 43,70 € 14.12.26\nFlexpreis, Mainz Hbf → Bonn Hbf, 2. Klasse\nSumme (brutto) 43,70 €',
      ausfuehrer: async () => { kiGefragt = true; return { status: 500, body: '' }; },
    });
    expect(v).toMatchObject({ quelle: 'pdf', datum: '2026-12-14', betrag: 43.7 });
    expect(kiGefragt).toBe(false);
  });

  it('meldet eingescannte PDFs und Fotos verständlich', async () => {
    await expect(belegErkennen(new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' }), new Date(), { pdfText: async () => '' }))
      .rejects.toThrow(/kein auswertbarer Text/);
    await expect(belegErkennen(new File(['x'], 'foto.jpg', { type: 'image/jpeg' }), new Date()))
      .rejects.toThrow(/Fotos werden ohne KI/);
  });
});

describe('belegErkennen mit KI', () => {
  it('schickt ein PDF base64-kodiert mit Dateiname und heutigem Datum', async () => {
    let gesendet: Record<string, string> = {};
    const pdf = new File(['%PDF-1.4 kein echtes pdf'], 'DB_Ticket.pdf', { type: 'application/pdf' });
    const v = await belegErkennen(pdf, new Date(2026, 11, 14), { ki: true, pdfText: async () => '', ausfuehrer: async (body) => {
      gesendet = JSON.parse(body);
      return { status: 200, body: JSON.stringify({ ok: true, ergebnis: ERGEBNIS }) };
    } });
    expect(v.quelle).toBe('ki');
    expect(v.datum).toBe('2026-12-10');
    expect(gesendet.mime).toBe('application/pdf');
    expect(gesendet.dateiname).toBe('DB_Ticket.pdf');
    expect(gesendet.heute).toBe('2026-12-14');
    expect(atob(gesendet.daten)).toContain('%PDF-1.4');
  });

  it('übersetzt eine nicht vorhandene Funktion in einen verständlichen Hinweis', async () => {
    const pdf = new File(['%PDF'], 'a.pdf', { type: 'application/pdf' });
    await expect(belegErkennen(pdf, new Date(), { ki: true, pdfText: async () => '', ausfuehrer: async () => { throw new Error('Function with the requested ID could not be found.'); } }))
      .rejects.toThrow('Belegerkennung ist noch nicht eingerichtet');
  });
});
