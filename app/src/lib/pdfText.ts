// Text aus einem (digitalen) PDF auslesen - für die Beleg-Erkennung ohne KI
// (core/belegRegeln.ts). pdf.js wird erst bei Bedarf nachgeladen, damit es den normalen
// App-Start nicht verlangsamt.

export interface TextTeil {
  str: string;
  /** x-Position (links) */
  x: number;
  /** y-Position (Grundlinie, nach oben wachsend wie in PDF-Koordinaten) */
  y: number;
}

/** Fügt die einzelnen Textstücke einer Seite zu Zeilen zusammen (gleiche Höhe ±2 pt,
 * von oben nach unten, innerhalb der Zeile von links nach rechts). */
export function zeilenAusTeilen(teile: TextTeil[]): string[] {
  const zeilen: { y: number; teile: TextTeil[] }[] = [];
  for (const t of teile) {
    if (!t.str) continue;
    let z = zeilen.find((zz) => Math.abs(zz.y - t.y) <= 2);
    if (!z) { z = { y: t.y, teile: [] }; zeilen.push(z); }
    z.teile.push(t);
  }
  zeilen.sort((a, b) => b.y - a.y);
  return zeilen
    .map((z) => z.teile.sort((a, b) => a.x - b.x).map((t) => t.str).join(' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** Liest den Text der ersten `maxSeiten` Seiten (Belege stehen praktisch immer vorne). */
export async function pdfTextLesen(datei: Blob, maxSeiten = 3): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const aufgabe = pdfjs.getDocument({ data: new Uint8Array(await datei.arrayBuffer()) });
  const doc = await aufgabe.promise;
  try {
    const zeilen: string[] = [];
    for (let p = 1; p <= Math.min(maxSeiten, doc.numPages); p++) {
      const seite = await doc.getPage(p);
      const inhalt = await seite.getTextContent();
      const teile: TextTeil[] = [];
      for (const it of inhalt.items) {
        if ('str' in it) teile.push({ str: it.str, x: it.transform[4], y: it.transform[5] });
      }
      zeilen.push(...zeilenAusTeilen(teile));
    }
    return zeilen.join('\n');
  } finally {
    await aufgabe.destroy();
  }
}
