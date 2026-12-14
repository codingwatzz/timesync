// Ausführen: node --test functions/beleg-erkennung/test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pruefeAnfrage, normalisiereErgebnis, baueNachricht } from '../src/erkennung.js';
import main from '../src/main.js';

const PDF = Buffer.from('%PDF-1.4 test test test').toString('base64');

function kontext(body, userId = 'u1') {
  let antwort;
  return {
    ctx: {
      req: { headers: userId ? { 'x-appwrite-user-id': userId } : {}, bodyJson: body },
      res: { json: (data, status = 200) => { antwort = { data, status }; return antwort; } },
      log: () => {}, error: () => {},
    },
    antwort: () => antwort,
  };
}

test('prüft die Anfrage', () => {
  assert.throws(() => pruefeAnfrage({ mime: 'text/html', daten: PDF }), /nicht unterstützt/);
  assert.throws(() => pruefeAnfrage({ mime: 'application/pdf', daten: 'x' }), /Keine Datei/);
  const a = pruefeAnfrage({ mime: 'application/pdf', daten: PDF, heute: '2026-12-14' });
  assert.equal(a.heute, '2026-12-14');
  assert.equal(baueNachricht(a).content[0].type, 'document');
  assert.equal(baueNachricht({ ...a, mime: 'image/jpeg' }).content[0].type, 'image');
});

test('normalisiert und filtert unplausible Werte', () => {
  const n = normalisiereErgebnis({ belegart: 'bahn', kostenfeld: 'xyz', datum: '2026-13-45', betrag: 89.899, beschreibung: 'ICE', sicherheit: 'hoch' });
  assert.equal(n.kostenfeld, 'sonstiges');
  assert.equal(n.datum, null);
  assert.equal(n.betrag, 89.9);
  assert.equal(normalisiereErgebnis({ betrag: -5 }).betrag, null);
});

test('lehnt nicht angemeldete Aufrufe und fehlenden Schlüssel ab', async () => {
  const k1 = kontext({}, null); await main(k1.ctx); assert.equal(k1.antwort().status, 401);
  delete process.env.ANTHROPIC_API_KEY;
  const k2 = kontext({ mime: 'application/pdf', daten: PDF }); await main(k2.ctx); assert.equal(k2.antwort().status, 503);
});

test('ruft Claude mit erzwungenem Werkzeug auf und gibt das Ergebnis zurück', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  let gesendet;
  globalThis.fetch = async (url, opt) => {
    gesendet = { url, opt, body: JSON.parse(opt.body) };
    return new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'beleg_daten', input: {
      belegart: 'bahn', kostenfeld: 'transport', datum: '2026-12-10', betrag: 59.9, beschreibung: 'ICE Mannheim → Berlin', sicherheit: 'hoch' } }] }), { status: 200 });
  };
  const k = kontext({ mime: 'application/pdf', daten: PDF, dateiname: 'DB.pdf', heute: '2026-12-14' });
  await main(k.ctx);
  assert.equal(gesendet.opt.headers['x-api-key'], 'test-key');
  assert.equal(gesendet.body.tool_choice.name, 'beleg_daten');
  assert.deepEqual(k.antwort().data.ok, true);
  assert.equal(k.antwort().data.ergebnis.betrag, 59.9);
  assert.equal(k.antwort().data.ergebnis.datum, '2026-12-10');
});

test('meldet API-Fehler, ohne Details des Schlüssels preiszugeben', async () => {
  process.env.ANTHROPIC_API_KEY = 'geheim';
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'invalid x-api-key' } }), { status: 401 });
  const k = kontext({ mime: 'application/pdf', daten: PDF });
  await main(k.ctx);
  assert.equal(k.antwort().status, 502);
  assert.ok(!JSON.stringify(k.antwort().data).includes('geheim'));
});
