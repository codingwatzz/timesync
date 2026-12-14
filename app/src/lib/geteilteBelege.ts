// Per Android-"Teilen" empfangene Belege (Web Share Target, Nutzerwunsch 14.12.2026).
//
// Ablauf: In Acrobat/DB Navigator/Gmail/Dateien "Teilen" -> "Zeiterfassung". Android schickt
// die Datei(en) als POST an ./share-target (manifest.json "share_target"). Der Service Worker
// (public/service-worker.js) fängt diesen POST ab, legt die Dateien im Cache GETEILT_CACHE ab
// und leitet auf ./index.html?geteilt=1 weiter. Die App liest sie hier wieder aus, lässt den
// Nutzer Tag + Kostenfeld wählen und löscht sie erst nach erfolgreichem Speichern.
//
// Warum Cache Storage: es ist aus Service Worker UND Seite erreichbar und überlebt einen
// Neustart - z.B. wenn die App beim Teilen abgemeldet war und erst der Login kommt.

/** Muss zu GETEILT_CACHE in public/service-worker.js passen. */
export const GETEILT_CACHE = 'geteilte-belege';

export interface GeteilteDatei {
  /** Schlüssel im Cache (zum Löschen nach erfolgreicher Zuordnung). */
  schluessel: string;
  datei: File;
  /** true = per "Teilen" gekommen und im Cache gepuffert (nach dem Speichern dort löschen);
   * false = über "Beleg hinzufügen" in der App ausgewählt. */
  ausCache: boolean;
}

function cacheVerfuegbar(): boolean {
  return typeof caches !== 'undefined';
}

export async function geteilteBelegeLesen(): Promise<GeteilteDatei[]> {
  if (!cacheVerfuegbar()) return [];
  const cache = await caches.open(GETEILT_CACHE);
  const keys = await cache.keys();
  const result: GeteilteDatei[] = [];
  for (const req of keys) {
    const resp = await cache.match(req);
    if (!resp) continue;
    const blob = await resp.blob();
    const name = decodeURIComponent(resp.headers.get('X-Dateiname') ?? 'Beleg');
    const type = resp.headers.get('Content-Type') ?? blob.type;
    result.push({ schluessel: req.url, datei: new File([blob], name, { type }), ausCache: true });
  }
  // Reihenfolge wie geteilt (Schlüssel enthalten Zeitstempel + laufende Nummer)
  return result.sort((a, b) => a.schluessel.localeCompare(b.schluessel));
}

export async function geteilteBelegeEntfernen(schluessel: string[]): Promise<void> {
  if (!cacheVerfuegbar()) return;
  const cache = await caches.open(GETEILT_CACHE);
  await Promise.all(schluessel.map((s) => cache.delete(s)));
}

/** Entfernt ?geteilt=1 aus der Adresszeile, damit ein Neuladen den Dialog nicht erneut auslöst
 * (die Dateien selbst bestimmen ohnehin, ob es etwas zuzuordnen gibt). */
export function geteiltParameterEntfernen(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('geteilt')) return;
    url.searchParams.delete('geteilt');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  } catch {
    // rein kosmetisch
  }
}
