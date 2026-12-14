// Appwrite Function "beleg-erkennung" (Nutzerwunsch 14.12.2026)
//
// Bekommt einen Beleg (PDF oder Foto, base64) von der Zeiterfassungs-App und lässt Claude
// Datum, Belegart, Kostenfeld, Betrag und eine kurze Beschreibung auslesen. Die App zeigt das
// als VORSCHLAG an - gespeichert wird erst, wenn der Nutzer bestätigt.
//
// Sicherheit:
// - Der Anthropic-API-Schlüssel steht NUR als geheime Funktions-Variable ANTHROPIC_API_KEY in
//   Appwrite (gesetzt vom Deploy-Workflow aus einem GitHub-Secret) - nie im öffentlichen Code.
// - Ausführen dürfen nur angemeldete Nutzer (execute: ["users"]); zusätzlich prüft die
//   Funktion den Header x-appwrite-user-id.
// - Keine Abhängigkeiten, nur fetch (Node 22+).

import { pruefeAnfrage, baueNachricht, BELEG_WERKZEUG, normalisiereErgebnis } from './erkennung.js';

const API_URL = 'https://api.anthropic.com/v1/messages';

export default async ({ req, res, log, error }) => {
  if (!req.headers['x-appwrite-user-id']) {
    return res.json({ ok: false, fehler: 'Nicht angemeldet' }, 401);
  }
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return res.json({ ok: false, fehler: 'Belegerkennung ist noch nicht eingerichtet (API-Schlüssel fehlt)' }, 503);
  }

  let anfrage;
  try {
    anfrage = pruefeAnfrage(req.bodyJson);
  } catch (e) {
    return res.json({ ok: false, fehler: e.message }, 400);
  }

  const modell = process.env.CLAUDE_MODEL || 'claude-haiku-5-5';
  try {
    const antwort = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: modell,
        max_tokens: 1024,
        tools: [BELEG_WERKZEUG],
        tool_choice: { type: 'tool', name: BELEG_WERKZEUG.name },
        messages: [baueNachricht(anfrage)],
      }),
    });
    const daten = await antwort.json();
    if (!antwort.ok) {
      error(`Claude-API ${antwort.status}: ${JSON.stringify(daten).slice(0, 500)}`);
      return res.json({ ok: false, fehler: `KI-Dienst nicht erreichbar (${antwort.status})` }, 502);
    }
    const werkzeug = (daten.content || []).find((c) => c.type === 'tool_use');
    if (!werkzeug) return res.json({ ok: false, fehler: 'Keine Auswertung erhalten' }, 502);
    log(`Beleg ausgewertet (${anfrage.mime}, ${Math.round(anfrage.daten.length * 0.75 / 1024)} KB)`);
    return res.json({ ok: true, ergebnis: normalisiereErgebnis(werkzeug.input) });
  } catch (e) {
    error(`Fehler bei der Belegerkennung: ${e?.message ?? e}`);
    return res.json({ ok: false, fehler: 'Belegerkennung fehlgeschlagen' }, 500);
  }
};
