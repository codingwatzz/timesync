// DB-Deutschlandticket-Rechnung erkennen - für die Tagesprüfung (core/tagesPruefung.ts, Regel
// "deutschlandticket-fehlt": jeder Monat braucht am 1. diese Rechnung, Nutzerregel 18.12.2026).
// Erkennung über BelegMeta.deutschlandticket (beim Speichern ermittelt), sonst über den
// Dateinamen, sonst über den PDF-Text - nur auf dem Gerät, wie lib/fruehstueck.ts.

import type { BelegMeta } from '../core/types';
import { DEUTSCHLANDTICKET } from '../core/belegRegeln';

/** Nur Belege am 1. eines Monats werden geprüft (spart das PDF-Lesen aller anderen Belege). */
export function istMonatsErster(dateKey: string): boolean {
  return dateKey.endsWith('-01');
}

/** true/false = erkannt/nicht erkannt, `null` = nicht ermittelbar (keine Datei geladen). */
export async function deutschlandticketErmitteln(
  meta: Pick<BelegMeta, 'deutschlandticket' | 'dataUrl' | 'name'>,
  textLesen: (blob: Blob) => Promise<string> = async (b) => (await import('./pdfText')).pdfTextLesen(b),
): Promise<boolean | null> {
  if (meta.deutschlandticket !== undefined) return meta.deutschlandticket;
  if (DEUTSCHLANDTICKET.test(meta.name)) return true;
  if (!meta.dataUrl) return null;
  try {
    const blob = await (await fetch(meta.dataUrl)).blob();
    return DEUTSCHLANDTICKET.test(await textLesen(blob));
  } catch {
    return null; // z.B. Foto/Scan ohne Text - dann zählt nur der Dateiname
  }
}

/** Beleg mit ermitteltem `deutschlandticket`-Feld (nur für Belege am Monatsersten). */
export async function mitDeutschlandticketInfo<T extends Pick<BelegMeta, 'deutschlandticket' | 'dataUrl' | 'name' | 'date'>>(
  meta: T,
  textLesen?: (blob: Blob) => Promise<string>,
): Promise<T> {
  if (!istMonatsErster(meta.date) || meta.deutschlandticket !== undefined) return meta;
  const dt = await deutschlandticketErmitteln(meta, textLesen);
  return dt === null ? meta : { ...meta, deutschlandticket: dt };
}
