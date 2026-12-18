import { describe, it, expect } from 'vitest';
import { emptyEntry } from '../entry';
import { pruefeTag, offeneFunde, folgeTagKey, fruehstueckTageAusBelegen } from '../tagesPruefung';
import type { PruefKontext } from '../tagesPruefung';
import type { TagesEintrag } from '../types';

// Mittwoch, 09.12.2026 - "heute" in allen Tests ist der 17.12.2026
const HEUTE = new Date(2026, 11, 17, 12, 0);
const KEY = '2026-12-09';

function eintrag(over: Partial<TagesEintrag> = {}): TagesEintrag {
  return { ...emptyEntry(2026, 12, 9), start: '08:00', ende: '16:00', pause: '30', ...over };
}
function extern(over: Partial<TagesEintrag> = {}): TagesEintrag {
  return eintrag({ ho: false, beschreibung: 'Kunde Bonn', reiseart: 'Abwesenheitstag (>8h)', km: '80', ...over });
}
function ids(k: Partial<PruefKontext>): string[] {
  return pruefeTag({ key: KEY, typ: 'A', heute: HEUTE, belege: [], entry: undefined, ...k }).map((f) => f.id);
}

describe('pruefeTag – Grundfälle', () => {
  it('normaler Homeoffice-Tag ist unauffällig', () => {
    expect(ids({ entry: eintrag() })).toEqual([]);
  });
  it('normaler externer Tag mit Beschreibung und Reiseart ist unauffällig', () => {
    expect(ids({ entry: extern() })).toEqual([]);
  });
  it('vergangener Arbeitstag ohne Eintrag/ohne Zeit', () => {
    expect(ids({ entry: undefined })).toEqual(['arbeitszeit-fehlt']);
    expect(ids({ entry: eintrag({ start: '', ende: '' }) })).toEqual(['arbeitszeit-fehlt']);
  });
  it('heute/zukünftig: fehlende Arbeitszeit noch nicht melden', () => {
    expect(ids({ key: '2026-12-17', entry: undefined })).toEqual([]);
    expect(ids({ key: '2026-12-21', entry: undefined })).toEqual([]);
  });
  it('Wochenende ohne Eintrag ist unauffällig', () => {
    expect(ids({ key: '2026-12-12', typ: 'W', entry: undefined })).toEqual([]);
  });
});

describe('pruefeTag – Arbeitszeit', () => {
  it('Ende vor Start', () => {
    expect(ids({ entry: eintrag({ start: '16:00', ende: '08:00' }) })).toContain('schicht-unplausibel');
  });
  it('2. Schicht überschneidet die 1.', () => {
    expect(ids({ entry: eintrag({ start2: '15:00', ende2: '18:00' }) })).toContain('schichten-ueberlappen');
  });
  it('mehr als 6 h ohne Pause wird NICHT gemeldet', () => {
    expect(ids({ entry: eintrag({ start: '08:00', ende: '15:00', pause: '0' }) })).toEqual([]);
  });
  it('mehr als 9 h mit weniger als 30 min Pause', () => {
    expect(ids({ entry: eintrag({ start: '08:00', ende: '17:30', pause: '15' }) })).toEqual(['pause-9h']);
    expect(ids({ entry: eintrag({ start: '08:00', ende: '18:00', pause: '30' }) })).toEqual([]);
  });
  it('Lücke zwischen zwei Schichten zählt als Pause', () => {
    expect(ids({ entry: eintrag({ start: '08:00', ende: '14:00', pause: '0', start2: '15:00', ende2: '18:30' }) })).toEqual([]);
  });
  it('mehr als 10 h', () => {
    expect(ids({ entry: eintrag({ start: '07:00', ende: '18:00', pause: '30' }) })).toEqual(['ueber-10h']);
  });
  it('Arbeitszeit an Urlaubstag', () => {
    expect(ids({ typ: 'U', entry: eintrag({ typ: 'U' }) })).toEqual(['arbeit-an-freiem-tag']);
  });
  it('Reisekosten an Kranktag, aber Sonstiges (z. B. Deutschlandticket) an Urlaubstag ist ok', () => {
    expect(ids({ typ: 'K', entry: eintrag({ typ: 'K', start: '', ende: '', transport: '20' }) })).toContain('reise-an-freiem-tag');
    expect(ids({ typ: 'U', entry: eintrag({ typ: 'U', start: '', ende: '', sonstiges: '58' }), belege: [{ id: 'b', name: 'D-Ticket', feld: 'sonstiges' }] })).toEqual([]);
  });
});

describe('pruefeTag – Homeoffice/extern/Reiseart', () => {
  it('Reisedaten bei eingeschaltetem Homeoffice', () => {
    expect(ids({ entry: eintrag({ km: '120' }) })).toContain('reise-im-homeoffice');
    expect(ids({ entry: eintrag({ reiseart: 'Anreisetag' }) })).toContain('reise-im-homeoffice');
  });
  it('extern ohne Reiseart', () => {
    expect(ids({ entry: extern({ reiseart: '', km: '100' }) })).toContain('reiseart-fehlt');
  });
  it('extern ohne Beschreibung', () => {
    expect(ids({ entry: extern({ beschreibung: ' ' }) })).toEqual(['beschreibung-fehlt']);
  });
  it('Fehlendes an zukünftigem Tag noch nicht melden, Widerspruch schon', () => {
    const zukunft = { key: '2026-12-21', heute: HEUTE };
    expect(ids({ ...zukunft, entry: extern({ beschreibung: '' }) })).toEqual([]);
    expect(ids({ ...zukunft, entry: eintrag({ km: '50', start: '', ende: '' }) })).toContain('reise-im-homeoffice');
  });
  it('Anreisetag: Folgetag muss 24h oder Abreise sein', () => {
    const an = extern({ reiseart: 'Anreisetag', hotel: '120' });
    const belege = [{ id: 'h', name: 'Hotel.pdf', feld: 'hotel' as const }];
    expect(ids({ entry: an, belege, folgetag: extern({ reiseart: 'Abreisetag' }) })).toEqual([]);
    expect(ids({ entry: an, belege, folgetag: extern({ reiseart: 'Abwesenheitstag (>8h)' }) })).toEqual(['reise-folgetag']);
    expect(ids({ entry: an, belege, folgetag: null })).toEqual(['reise-folgetag']);
    // Folgetag unbekannt (Nachbarmonat nicht geladen) -> keine Aussage
    expect(ids({ entry: an, belege, folgetag: undefined })).toEqual([]);
  });
  it('Anreise heute, Folgetag (Zukunft) noch leer -> noch kein Hinweis', () => {
    const an = extern({ reiseart: 'Anreisetag', hotel: '120' });
    expect(ids({ key: '2026-12-17', entry: an, belege: [{ id: 'h', name: 'H', feld: 'hotel' }], folgetag: null })).toEqual([]);
  });
  it('Abreisetag braucht Anreise/24h am Vortag', () => {
    expect(ids({ entry: extern({ reiseart: 'Abreisetag' }), vortag: extern({ reiseart: 'Anreisetag' }) })).toEqual([]);
    expect(ids({ entry: extern({ reiseart: 'Abreisetag' }), vortag: null })).toEqual(['reise-vortag']);
  });
  it('Hotel nicht am Anreisetag / Anreise ohne Hotel', () => {
    const belege = [{ id: 'h', name: 'H', feld: 'hotel' as const }];
    expect(ids({ entry: extern({ reiseart: 'Abreisetag', hotel: '99' }), belege, vortag: extern({ reiseart: 'Anreisetag' }) }))
      .toEqual(['hotel-nicht-anreise']);
    expect(ids({ entry: extern({ reiseart: 'Anreisetag' }), folgetag: extern({ reiseart: 'Abreisetag' }) }))
      .toEqual(['anreise-ohne-hotel']);
  });
});

describe('pruefeTag – Mahlzeiten', () => {
  it('Frühstück laut Hotelrechnung, aber nicht markiert', () => {
    expect(ids({ entry: extern(), fruehstueckLautHotel: true })).toEqual(['fruehstueck-hotel']);
    expect(ids({ entry: extern({ fr: true }), fruehstueckLautHotel: true })).toEqual([]);
  });
  it('Bewirtung ohne Mittag/Abend', () => {
    const belege = [{ id: 'b', name: 'Rest', feld: 'bewirtung' as const }];
    expect(ids({ entry: extern({ bewirtung: '40' }), belege })).toEqual(['bewirtung-mahlzeit']);
    expect(ids({ entry: extern({ bewirtung: '40', ab: true }), belege })).toEqual([]);
  });
  it('Mahlzeit ohne Reiseart', () => {
    expect(ids({ entry: eintrag({ mi: true }) })).toEqual(['mahlzeit-ohne-reiseart']);
  });
});

describe('pruefeTag – Belege', () => {
  it('Betrag ohne Beleg', () => {
    expect(ids({ entry: extern({ transport: '30' }) })).toEqual(['beleg-fehlt']);
  });
  it('Beleg ohne Kostenfeld / zugeordnet ohne Betrag / doppelt', () => {
    expect(ids({ entry: extern(), belege: [{ id: '1', name: 'a.pdf', feld: '' }] })).toEqual(['beleg-ohne-feld']);
    expect(ids({ entry: extern(), belege: [{ id: '1', name: 'a.pdf', feld: 'transport' }] })).toEqual(['beleg-ohne-betrag']);
    expect(ids({ entry: extern({ transport: '30' }), belege: [{ id: '1', name: 'a.pdf', feld: 'transport' }, { id: '2', name: 'a.pdf', feld: 'transport' }] }))
      .toEqual(['beleg-doppelt']);
  });
  it('Belege noch nicht geladen -> keine Beleg-Aussage', () => {
    expect(ids({ entry: extern({ transport: '30' }), belege: undefined })).toEqual([]);
  });
});

describe('offeneFunde / "passt so"', () => {
  it('bestätigte weiche Hinweise fallen weg, harte nicht', () => {
    const e = eintrag({ start: '07:00', ende: '18:00', pause: '30', km: '5', beschreibung: 'x', geprueft: ['ueber-10h', 'reise-im-homeoffice'] });
    const funde = pruefeTag({ key: KEY, typ: 'A', heute: HEUTE, belege: [], entry: e });
    expect(funde.map((f) => f.id)).toEqual(['ueber-10h', 'reise-im-homeoffice']);
    expect(offeneFunde(funde, e).map((f) => f.id)).toEqual(['reise-im-homeoffice']);
  });
});

describe('Hilfsfunktionen', () => {
  it('folgeTagKey über Monats-/Jahresgrenze', () => {
    expect(folgeTagKey('2026-12-31')).toBe('2027-01-01');
    expect(folgeTagKey('2027-01-01', -1)).toBe('2026-12-31');
  });
  it('fruehstueckTageAusBelegen', () => {
    expect([...fruehstueckTageAusBelegen([{ fruehstueckTage: ['2026-12-08'] }, {}, { fruehstueckTage: ['2026-12-09'] }])])
      .toEqual(['2026-12-08', '2026-12-09']);
  });
});

describe('pruefeTag – Deutschlandticket am Monatsersten (Nutzerregel 18.12.2026)', () => {
  const ERSTER = '2026-12-01';
  it('1. ohne Deutschlandticket-Rechnung -> harter Hinweis, auch ohne Eintrag und an freien Tagen', () => {
    expect(ids({ key: ERSTER, entry: eintrag() })).toEqual(['deutschlandticket-fehlt']);
    expect(ids({ key: '2026-11-01', typ: 'W', entry: undefined })).toEqual(['deutschlandticket-fehlt']);
    const f = pruefeTag({ key: ERSTER, typ: 'A', heute: HEUTE, belege: [], entry: eintrag() });
    expect(f[0].bestaetigbar).toBe(false);
  });
  it('erkannt über Dateiname oder Merker -> kein Hinweis', () => {
    expect(ids({ key: ERSTER, entry: eintrag(), belege: [{ id: 'b', name: 'Deutschland-Ticket Dez.pdf', feld: '' }] }))
      .not.toContain('deutschlandticket-fehlt');
    expect(ids({ key: ERSTER, entry: eintrag(), belege: [{ id: 'b', name: 'Rechnung_123.pdf', feld: '', deutschlandticket: true }] }))
      .not.toContain('deutschlandticket-fehlt');
  });
  it('anderer Beleg am 1. reicht nicht', () => {
    expect(ids({ key: ERSTER, entry: eintrag(), belege: [{ id: 'b', name: 'Taxi.pdf', feld: '', deutschlandticket: false }] }))
      .toContain('deutschlandticket-fehlt');
  });
  it('zukünftiger 1. und Belege noch nicht geladen -> (noch) kein Hinweis', () => {
    expect(ids({ key: '2027-01-01', typ: 'F', entry: undefined })).toEqual([]);
    expect(ids({ key: ERSTER, entry: eintrag(), belege: undefined })).toEqual([]);
  });
  it('andere Tage sind nicht betroffen', () => {
    expect(ids({ entry: eintrag() })).toEqual([]);
  });
});

describe('pruefeTag – Deutschlandticket im Homeoffice', () => {
  it('Deutschlandticket unter Transport an Homeoffice-Tag ist ok, andere Fahrkarte nicht', () => {
    const e = eintrag({ transport: '58' });
    expect(ids({ key: '2026-12-01', entry: e, belege: [{ id: 'b', name: 'Rechnung.pdf', feld: 'transport', deutschlandticket: true }] })).toEqual([]);
    expect(ids({ entry: e, belege: [{ id: 'b', name: 'Fahrkarte Bonn.pdf', feld: 'transport' }] })).toContain('reise-im-homeoffice');
  });
});

describe('pruefeTag – extern ohne Fahrt (Nutzerregel 18.12.2026)', () => {
  it('extern ohne Zugticket und ohne km -> weicher Hinweis', () => {
    expect(ids({ entry: extern({ km: '' }) })).toEqual(['extern-ohne-fahrt']);
    const f = pruefeTag({ key: KEY, typ: 'A', heute: HEUTE, belege: [], entry: extern({ km: '' }) });
    expect(f[0].bestaetigbar).toBe(true);
  });
  it('Zugticket oder km reicht', () => {
    expect(ids({ entry: extern({ km: '' , transport: '89,90' }), belege: [{ id: 'b', name: 'DB.pdf', feld: 'transport' }] })).toEqual([]);
    expect(ids({ entry: extern({ km: '120' }) })).toEqual([]);
  });
  it('nur Deutschlandticket unter Transport zählt nicht als Fahrt', () => {
    expect(ids({ key: '2026-12-01', entry: extern({ km: '', transport: '58' }), belege: [{ id: 'b', name: 'Deutschlandticket.pdf', feld: 'transport' }] }))
      .toEqual(['extern-ohne-fahrt']);
  });
  it('nicht an 24h-/Abreisetagen, nicht im Homeoffice, nicht in der Zukunft', () => {
    expect(ids({ entry: extern({ km: '', reiseart: 'Abwesenheitstag (24h)' }), vortag: extern({ reiseart: 'Anreisetag', hotel: '100' }) })).not.toContain('extern-ohne-fahrt');
    expect(ids({ entry: extern({ km: '', reiseart: 'Abreisetag' }) })).not.toContain('extern-ohne-fahrt');
    expect(ids({ entry: eintrag() })).toEqual([]);
    expect(ids({ key: '2026-12-21', entry: extern({ km: '' }) })).toEqual([]);
  });
});
