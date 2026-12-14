import { useEffect, useRef, useState } from 'react';
import { loadEntry } from './entryStorage';
import { tageImZeitraum } from '../core/mehrarbeit';
import type { TagesEintrag } from '../core/types';
import type { KVStore } from '../store/types';

/** Gleichzeitige Speicher-Abrufe begrenzen - ein Jahr wären sonst ~365 parallele Anfragen
 * an Appwrite auf einmal. */
const PARALLEL = 12;

/**
 * Lädt die Tageseinträge für einen beliebigen Zeitraum (für die Mehrarbeit-Auswertung - die
 * normale Monatsansicht lädt immer nur einen Monat, siehe useMonthEntries.ts).
 * Bereits geladene Tage werden pro Ansicht zwischengespeichert, damit das Umschalten zwischen
 * Schnellwahlen (z.B. "Letzte 4 Wochen" -> "Letzte 3 Monate") nicht alles neu abruft.
 */
export function useZeitraumEntries(store: KVStore | null, von: string, bis: string) {
  const cache = useRef(new Map<string, TagesEintrag | null>());
  const [entries, setEntries] = useState<Record<string, TagesEintrag>>({});
  const [loading, setLoading] = useState(false);
  const [fortschritt, setFortschritt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // Für welchen Zeitraum `entries` gerade gilt - verhindert, dass nach einem Wechsel der
  // Schnellwahl für einen Render-Durchlauf die Werte des ALTEN Zeitraums mit dem NEUEN
  // Datumsbereich verrechnet angezeigt werden.
  const [geladenFuer, setGeladenFuer] = useState<string | null>(null);
  const aktuell = `${von}|${bis}`;

  useEffect(() => {
    if (!store) return;
    let abgebrochen = false;
    const keys = tageImZeitraum(von, bis);
    const fehlend = keys.filter((k) => !cache.current.has(k));

    const uebernehmen = () => {
      const next: Record<string, TagesEintrag> = {};
      for (const k of keys) {
        const e = cache.current.get(k);
        if (e) next[k] = e;
      }
      setEntries(next);
      setGeladenFuer(`${von}|${bis}`);
    };

    if (fehlend.length === 0) {
      uebernehmen();
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    setFortschritt(0);
    let erledigt = 0;
    let index = 0;
    const arbeiter = async () => {
      while (!abgebrochen && index < fehlend.length) {
        const k = fehlend[index++];
        const e = await loadEntry(store, k);
        cache.current.set(k, e);
        erledigt++;
        if (!abgebrochen && erledigt % 10 === 0) setFortschritt(erledigt / fehlend.length);
      }
    };
    Promise.all(Array.from({ length: Math.min(PARALLEL, fehlend.length) }, arbeiter))
      .then(() => { if (!abgebrochen) uebernehmen(); })
      .catch((e) => { if (!abgebrochen) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (!abgebrochen) setLoading(false); });

    return () => { abgebrochen = true; };
  }, [store, von, bis]);

  return { entries, loading: loading || (!error && geladenFuer !== aktuell), fortschritt, error };
}
