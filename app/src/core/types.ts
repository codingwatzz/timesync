// Zentrale Typdefinitionen für das gesamte Datenmodell.
// Eine Quelle der Wahrheit statt verstreuter Objekt-Literale wie im alten Code.

export type Wochentyp = 'A' | 'W' | 'F' | 'U' | 'K' | 'G';

export type Reiseland = 'Deutschland' | 'Österreich' | 'Schweiz';

export type Reiseart =
  | ''
  | 'Anreisetag'
  | 'Abreisetag'
  | 'Abwesenheitstag (<8h)'
  | 'Abwesenheitstag (>8h)'
  | 'Abwesenheitstag (24h)';

/** Ein einzelner Tageseintrag, wie er pro Datum gespeichert wird. */
export interface TagesEintrag {
  typ: Wochentyp;
  typManuell: boolean;
  ho: boolean; // Homeoffice
  start: string; // "HH:MM"
  ende: string; // "HH:MM"
  pause: string; // Minuten, als String (Formularfeld)
  // Zweite Schicht (z.B. abends nochmal gearbeitet, nach längerer Pause tagsüber).
  // Optional: leer, wenn nicht genutzt.
  start2: string;
  ende2: string;
  pause2: string;
  beschreibung: string;
  km: string;
  transport: string;
  hotel: string;
  bewirtung: string;
  sonstiges: string;
  reiseland: Reiseland;
  reiseart: Reiseart;
  fr: boolean; // Frühstück durch Firma bezahlt
  mi: boolean; // Mittagessen durch Firma bezahlt
  ab: boolean; // Abendessen durch Firma bezahlt
  receiptIds: string[];
}

export type BelegFeld = '' | 'transport' | 'hotel' | 'bewirtung' | 'sonstiges';

/** Metadaten zu einem hochgeladenen Beleg (PDF). Das eigentliche PDF liegt im Storage-Backend. */
export interface BelegMeta {
  id: string;
  name: string;
  mime: string;
  createdAt: number;
  date: string; // YYYY-MM-DD, zu welchem Tag der Beleg gehört
  // Welchem Kostenfeld dieser Beleg zugeordnet ist (Transport/Hotel/Bewirtung/Sonstiges) -
  // '' bedeutet "keinem bestimmten Feld zugeordnet". Rein optional/informativ, beeinflusst
  // nicht den Export - dient nur der Warnung "Betrag ohne Beleg" in der Tagesansicht.
  feld?: BelegFeld;
  dataUrl?: string | null; // wird nur bei Bedarf nachgeladen (kann groß sein)
}

/** Vorschlag aus der Belegerkennung (Regeln auf dem Gerät: core/belegRegeln.ts, oder optional
 * KI: lib/belegErkennung.ts) - wird im Zuordnungsdialog nur ANGEZEIGT, gespeichert wird erst
 * nach Bestätigung durch den Nutzer. */
export interface BelegVorschlag {
  belegart: string;
  kostenfeld: Exclude<BelegFeld, ''>;
  /** YYYY-MM-DD oder null, wenn nicht erkennbar */
  datum: string | null;
  datumBis: string | null;
  betrag: number | null;
  waehrung: string;
  beschreibung: string;
  naechte: number | null;
  sicherheit: 'hoch' | 'mittel' | 'niedrig';
  hinweis: string;
  /** Woher der Vorschlag stammt: Regeln auf dem Gerät ('pdf') oder KI ('ki'). */
  quelle?: 'pdf' | 'ki';
}
