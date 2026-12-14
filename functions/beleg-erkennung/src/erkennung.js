// Reine Logik der Belegerkennung (ohne Netzwerk) - separat, damit sie getestet werden kann.

const ERLAUBTE_TYPEN = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif'];
/** base64-Länge ~ 4/3 der Dateigröße; die App schickt höchstens ca. 4 MB. */
const MAX_BASE64_ZEICHEN = 6_000_000;

export function pruefeAnfrage(body) {
  if (!body || typeof body !== 'object') throw new Error('Ungültige Anfrage');
  const { mime, daten, dateiname, heute } = body;
  if (!ERLAUBTE_TYPEN.includes(mime)) throw new Error(`Dateityp nicht unterstützt: ${mime}`);
  if (typeof daten !== 'string' || daten.length < 16) throw new Error('Keine Datei übermittelt');
  if (daten.length > MAX_BASE64_ZEICHEN) throw new Error('Datei zu groß für die Erkennung');
  if (!/^[A-Za-z0-9+/=\s]+$/.test(daten.slice(0, 2000))) throw new Error('Datei ist nicht base64-kodiert');
  return {
    mime,
    daten: daten.replace(/\s/g, ''),
    dateiname: typeof dateiname === 'string' ? dateiname.slice(0, 200) : '',
    heute: typeof heute === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(heute) ? heute : new Date().toISOString().slice(0, 10),
  };
}

export const BELEG_WERKZEUG = {
  name: 'beleg_daten',
  description: 'Gibt die aus dem Beleg ausgelesenen Daten strukturiert zurück.',
  input_schema: {
    type: 'object',
    properties: {
      belegart: {
        type: 'string',
        enum: ['bahn', 'flug', 'fernbus', 'hotel', 'taxi', 'oepnv', 'mietwagen', 'tanken', 'parken', 'bewirtung', 'sonstiges'],
      },
      kostenfeld: {
        type: 'string',
        enum: ['transport', 'hotel', 'bewirtung', 'sonstiges'],
        description: 'transport = Bahn, Flug, Fernbus, Mietwagen, Tanken; hotel = Übernachtung; bewirtung = Restaurant/Verpflegung; sonstiges = Taxi, ÖPNV, Parken und alles andere.',
      },
      datum: {
        type: 'string',
        description: 'Maßgebliches Datum im Format YYYY-MM-DD. Bahn/Flug/Bus: Tag der (Hin-)Fahrt bzw. des Abflugs, NICHT das Kauf- oder Rechnungsdatum. Hotel: Anreisetag (Check-in). Sonst: Leistungsdatum, ersatzweise Rechnungsdatum.',
      },
      datum_bis: {
        type: 'string',
        description: 'Optional, YYYY-MM-DD: Hotel-Abreisetag (Check-out) bzw. Tag der Rückfahrt, wenn auf demselben Beleg.',
      },
      betrag: {
        type: 'number',
        description: 'Tatsächlich bezahlter Gesamtbetrag (brutto, inkl. MwSt.) als Zahl, z. B. 89.9. Bei Hotel: Gesamtbetrag aller Nächte.',
      },
      waehrung: { type: 'string', description: 'ISO-Code, z. B. EUR oder CHF.' },
      beschreibung: {
        type: 'string',
        description: 'Kurz auf Deutsch, max. 60 Zeichen, z. B. "ICE Mannheim → Berlin", "Hotel Ibis Mannheim, 3 Nächte", "Taxi Hbf → Klinikum".',
      },
      naechte: { type: 'integer', description: 'Nur bei Hotel: Anzahl Übernachtungen.' },
      sicherheit: {
        type: 'string',
        enum: ['hoch', 'mittel', 'niedrig'],
        description: 'Wie sicher Datum UND Betrag eindeutig erkennbar waren.',
      },
      hinweis: {
        type: 'string',
        description: 'Optional, kurz auf Deutsch: Auffälligkeiten, z. B. "Hin- und Rückfahrt auf einem Ticket" oder "Betrag unleserlich".',
      },
    },
    required: ['belegart', 'kostenfeld', 'datum', 'betrag', 'beschreibung', 'sicherheit'],
  },
};

export function baueNachricht(anfrage) {
  const datei = anfrage.mime === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: anfrage.daten } }
    : { type: 'image', source: { type: 'base64', media_type: anfrage.mime, data: anfrage.daten } };
  return {
    role: 'user',
    content: [
      datei,
      {
        type: 'text',
        text:
          'Das ist ein Beleg für eine deutsche Reisekosten-/Spesenabrechnung. Lies die Daten aus und ' +
          'gib sie mit dem Werkzeug beleg_daten zurück. Erfinde nichts: Was nicht lesbar ist, schätze ' +
          'nicht, sondern setze sicherheit auf "niedrig" und nenne es im hinweis. ' +
          `Heute ist der ${anfrage.heute} (für Belege ohne Jahresangabe). ` +
          (anfrage.dateiname ? `Dateiname: ${anfrage.dateiname}.` : ''),
      },
    ],
  };
}

function datumOk(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
}

/** Nur erwartete, plausible Werte an die App zurückgeben. */
export function normalisiereErgebnis(e) {
  const kostenfelder = ['transport', 'hotel', 'bewirtung', 'sonstiges'];
  const betrag = typeof e?.betrag === 'number' && Number.isFinite(e.betrag) && e.betrag >= 0 && e.betrag < 100000
    ? Math.round(e.betrag * 100) / 100 : null;
  return {
    belegart: typeof e?.belegart === 'string' ? e.belegart : 'sonstiges',
    kostenfeld: kostenfelder.includes(e?.kostenfeld) ? e.kostenfeld : 'sonstiges',
    datum: datumOk(e?.datum) ? e.datum : null,
    datumBis: datumOk(e?.datum_bis) ? e.datum_bis : null,
    betrag,
    waehrung: typeof e?.waehrung === 'string' ? e.waehrung.toUpperCase().slice(0, 3) : 'EUR',
    beschreibung: typeof e?.beschreibung === 'string' ? e.beschreibung.slice(0, 80) : '',
    naechte: Number.isInteger(e?.naechte) ? e.naechte : null,
    sicherheit: ['hoch', 'mittel', 'niedrig'].includes(e?.sicherheit) ? e.sicherheit : 'niedrig',
    hinweis: typeof e?.hinweis === 'string' ? e.hinweis.slice(0, 200) : '',
  };
}
