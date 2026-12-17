// Frühstück aus einer Hotelrechnung ermitteln - für die Tagesprüfung (core/tagesPruefung.ts,
// Regel "fruehstueck-hotel"). Neue Belege bekommen das Ergebnis schon beim Zuordnen
// (BelegMeta.fruehstueckTage, siehe belegZuordnen.ts). Für ältere Hotelbelege oder solche, die
// direkt im Tag hochgeladen wurden, wird der PDF-Text hier bei Bedarf gelesen - nur auf dem
// Gerät, ohne etwas zurückzuschreiben (kein erneuter Datei-Upload nötig).

import type { BelegMeta } from '../core/types';
import { belegAusText } from '../core/belegRegeln';

/** Frühstückstage eines Belegs. `null` = nicht ermittelbar (kein Hotelbeleg geladen o.ä.). */
export async function fruehstueckTageErmitteln(
  meta: Pick<BelegMeta, 'feld' | 'fruehstueckTage' | 'dataUrl' | 'name'>,
  textLesen: (blob: Blob) => Promise<string> = async (b) => (await import('./pdfText')).pdfTextLesen(b),
): Promise<string[] | null> {
  if (meta.fruehstueckTage) return meta.fruehstueckTage;
  if (meta.feld !== 'hotel' || !meta.dataUrl) return null;
  try {
    const blob = await (await fetch(meta.dataUrl)).blob();
    const v = belegAusText(await textLesen(blob), meta.name);
    return v?.belegart === 'hotel' ? (v.fruehstueckTage ?? []) : [];
  } catch {
    return null; // z.B. eingescanntes PDF ohne Text - dann keine automatische Prüfung
  }
}
