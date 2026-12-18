import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from './useStore';
import { dateKey, defaultTyp } from '../core/holidays';
import { daysInMonth } from '../core/formatters';
import { loadEntry, loadReceipt, saveEntry as saveEntryToStore } from './entryStorage';
import { belegFehltFuer } from '../core/entry';
import { folgeTagKey, pruefeGeladenenTag } from '../core/tagesPruefung';
import type { GeladeneDaten, PruefFund } from '../core/tagesPruefung';
import { fruehstueckTageErmitteln } from '../lib/fruehstueck';
import { mitDeutschlandticketInfo } from '../lib/deutschlandticket';
import type { BelegMeta, TagesEintrag } from '../core/types';
import type { KVStore } from '../store/types';

export interface MonthState {
  year: number;
  month: number; // 1-12
  entries: Record<string, TagesEintrag>;
  loading: boolean;
}

/**
 * Lädt die Beleg-Metadaten aller übergebenen Tage (nur Tage MIT Belegen - Tage ohne Beleg
 * brauchen keine Zusatz-Abfrage, Abstimmung 08.09.2026) und ermittelt dabei die Frühstückstage
 * aus Hotelrechnungen (lib/fruehstueck.ts, für die Tagesprüfung 17.12.2026). Die Datei selbst
 * (dataUrl) wird danach verworfen, damit nicht alle PDFs des Monats im Speicher bleiben.
 * Einzelne fehlgeschlagene Abfragen werden übersprungen (nicht fatal) - Tage mit nicht
 * geladenen Belegen werden dann einfach nicht auf Belege geprüft (siehe belegeDesTages).
 */
async function ladeBelege(
  store: KVStore,
  eintraege: TagesEintrag[],
): Promise<{ metas: Record<string, BelegMeta>; fruehstueck: Set<string> }> {
  const alleIds = Array.from(new Set(eintraege.flatMap((e) => e.receiptIds)));
  const metas: Record<string, BelegMeta> = {};
  const fruehstueck = new Set<string>();
  await Promise.all(alleIds.map(async (id) => {
    try {
      const geladen = await loadReceipt(store, id);
      if (!geladen) return;
      // Am Monatsersten: ist das die Deutschlandticket-Rechnung? (nur im Speicher, nichts wird zurückgeschrieben)
      const beleg = await mitDeutschlandticketInfo(geladen);
      const tage = await fruehstueckTageErmitteln(beleg);
      for (const t of tage ?? []) fruehstueck.add(t);
      metas[id] = { ...beleg, dataUrl: undefined };
    } catch {
      // Bewusst ignoriert - siehe Funktionskommentar oben.
    }
  }));
  return { metas, fruehstueck };
}

export function useMonthEntries() {
  const { store } = useStore();
  const today = new Date();
  // year und month als EIN zusammengehöriger State statt zwei separater useState-Aufrufe:
  // vermeidet die Notwendigkeit, sie synchron zu halten (Ursache eines Lint-Hinweises zuvor).
  const [{ year, month }, setYearMonth] = useState({
    year: today.getFullYear(),
    month: today.getMonth() + 1,
  });
  const [entries, setEntries] = useState<Record<string, TagesEintrag>>({});
  const [belegMetas, setBelegMetas] = useState<Record<string, BelegMeta> | undefined>(undefined);
  const [fruehstueckTage, setFruehstueckTage] = useState<Set<string>>(new Set());
  // Letzter Tag des Vormonats + erster Tag des Folgemonats - für die Reisetag-Abfolge über den
  // Monatswechsel (Tagesprüfung). Nur der Stand, nicht Teil von `entries` (Export o.ä.).
  const [nachbarn, setNachbarn] = useState<Record<string, TagesEintrag | null>>({});
  const ladeLauf = useRef(0);
  const [loading, setLoading] = useState(false);
  // NEU (Engineering-Review 07.09.2026, Punkt 2): store.get() wirft jetzt bei echten
  // Fehlern (statt sie lautlos als "kein Eintrag" zu behandeln) - reload() muss das also
  // abfangen und sichtbar machen, sonst bliebe die App bei einem Netzwerkfehler einfach
  // dauerhaft im Ladezustand hängen, ohne dass der Nutzer je erfährt, warum.
  const [loadError, setLoadError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!store) return;
    const lauf = ++ladeLauf.current;
    setLoading(true);
    setLoadError(null);
    const n = daysInMonth(year, month);
    const keys = Array.from({ length: n }, (_, i) => dateKey(year, month, i + 1));
    const nachbarKeys = [folgeTagKey(keys[0], -1), folgeTagKey(keys[n - 1], 1)];
    try {
      const results = await Promise.all(keys.map((k) => loadEntry(store, k)));
      if (lauf !== ladeLauf.current) return; // inzwischen anderer Monat
      const next: Record<string, TagesEintrag> = {};
      keys.forEach((k, i) => {
        const e = results[i];
        if (e) next[k] = e;
      });
      setEntries(next);
      setBelegMetas(undefined);
      setNachbarn({});
      // Nachbartage und Belege NACH den Einträgen laden, nicht blockierend für die Haupt-
      // Ansicht - ein langsames/fehlschlagendes Nachladen soll die Monatsansicht selbst nicht
      // verzögern oder als Fehler anzeigen (die Prüfungen, die das brauchen, entfallen dann).
      void (async () => {
        const nb: Record<string, TagesEintrag | null> = {};
        await Promise.all(nachbarKeys.map(async (k) => {
          try { nb[k] = await loadEntry(store, k); } catch { /* unbekannt lassen */ }
        }));
        if (lauf !== ladeLauf.current) return;
        setNachbarn(nb);
        // Belege des Vortags mitladen: dessen Hotelrechnung kann Frühstück am 1. ausweisen.
        const vortag = nb[nachbarKeys[0]];
        const { metas, fruehstueck } = await ladeBelege(store, [...Object.values(next), ...(vortag ? [vortag] : [])]);
        if (lauf !== ladeLauf.current) return;
        setBelegMetas(metas);
        setFruehstueckTage(fruehstueck);
      })();
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [store, year, month]);

  /** Nur Belege/Frühstück neu laden (z.B. nach dem Schließen der Tagesansicht, in der Belege
   * hochgeladen oder einem Kostenfeld zugeordnet wurden). */
  const reloadBelege = useCallback(async () => {
    if (!store) return;
    const lauf = ladeLauf.current;
    const vortagKey = folgeTagKey(dateKey(year, month, 1), -1);
    const vortag = nachbarn[vortagKey];
    const { metas, fruehstueck } = await ladeBelege(store, [...Object.values(entries), ...(vortag ? [vortag] : [])]);
    if (lauf !== ladeLauf.current) return;
    setBelegMetas(metas);
    setFruehstueckTage(fruehstueck);
  }, [store, year, month, entries, nachbarn]);

  // "Beleg fehlt"-Flag der Monatsansicht (seit 08.09.2026) - wie bisher nur für Tage MIT Belegen.
  const belegWarnungen = useMemo(() => {
    const w: Record<string, boolean> = {};
    if (!belegMetas) return w;
    for (const [key, e] of Object.entries(entries)) {
      if (!e.receiptIds.length) continue;
      const receipts = e.receiptIds.map((id) => belegMetas[id]).filter((r): r is BelegMeta => r !== undefined);
      if (belegFehltFuer(e, receipts).length > 0) w[key] = true;
    }
    return w;
  }, [entries, belegMetas]);

  /** Daten für die Tagesprüfung (core/tagesPruefung.ts) - auch von der Tagesansicht genutzt. */
  const pruefDaten = useMemo<GeladeneDaten>(() => {
    const n = daysInMonth(year, month);
    const geladeneTage = new Set<string>(Array.from({ length: n }, (_, i) => dateKey(year, month, i + 1)));
    const alle: Record<string, TagesEintrag> = { ...entries };
    for (const [k, e] of Object.entries(nachbarn)) {
      geladeneTage.add(k);
      if (e) alle[k] = e;
    }
    return { entries: alle, geladeneTage, belegMetas, fruehstueckTage };
  }, [year, month, entries, nachbarn, belegMetas, fruehstueckTage]);

  /** Offene Prüf-Funde je Tag des Monats (nur Tage MIT Funden). */
  const pruefungen = useMemo(() => {
    const r: Record<string, PruefFund[]> = {};
    const n = daysInMonth(year, month);
    for (let d = 1; d <= n; d++) {
      const key = dateKey(year, month, d);
      const e = entries[key];
      const funde = pruefeGeladenenTag(key, e ? e.typ : defaultTyp(year, month, d), pruefDaten)
        .filter((f) => !(f.bestaetigbar && e?.geprueft?.includes(f.id)));
      if (funde.length) r[key] = funde;
    }
    return r;
  }, [year, month, entries, pruefDaten]);

  // Lädt die Monatsdaten neu, sobald sich Jahr/Monat oder der Store ändern. Bewusst als
  // Effekt belassen (nicht zu "abgeleitetem State" umgebaut): es handelt sich um einen
  // echten asynchronen Netzwerk-Seiteneffekt (Store-Zugriff), kein reiner Render-Wert.
  useEffect(() => {
    reload();
  }, [reload]);

  const changeMonth = useCallback((delta: number) => {
    // Beliebig viele Monate (nicht nur ±1) - wird seit 14.12.2026 auch für den Sprung zu
    // einem geteilten Beleg genutzt, der weit zurückliegen kann.
    setYearMonth((prev) => {
      const gesamt = prev.year * 12 + (prev.month - 1) + delta;
      return { year: Math.floor(gesamt / 12), month: (gesamt % 12 + 12) % 12 + 1 };
    });
  }, []);

  // Wirft absichtlich weiter, statt den Fehler hier zu schlucken - der Aufrufer (App.tsx)
  // entscheidet, wie ein fehlgeschlagenes Speichern dem Nutzer angezeigt wird (Toast). Der
  // lokale `entries`-State wird bei einem Fehler NICHT optimistisch aktualisiert (Zeile
  // darunter läuft nur, wenn saveEntryToStore() nicht geworfen hat).
  const saveEntry = useCallback(async (key: string, data: TagesEintrag) => {
    if (!store) return;
    await saveEntryToStore(store, key, data);
    setEntries((prev) => ({ ...prev, [key]: data }));
  }, [store]);

  return { year, month, entries, belegWarnungen, pruefungen, pruefDaten, loading, loadError, changeMonth, reload, reloadBelege, saveEntry };
}
