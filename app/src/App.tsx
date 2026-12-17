import { useCallback, useEffect, useState } from 'react';
import { useStore } from './hooks/useStore';
import { useMonthEntries } from './hooks/useMonthEntries';
import { useToast } from './hooks/useToast';
import { emptyEntry } from './core/entry';
import { dateKey as buildDateKey } from './core/holidays';
import { loadEntry } from './hooks/entryStorage';
import { MonthView } from './components/MonthView';
import { DetailSheet } from './components/DetailSheet';
import { ExportView } from './components/ExportView';
import { MehrarbeitView } from './components/MehrarbeitView';
import { Toast } from './components/Toast';
import { ImportConfirmDialog } from './components/ImportConfirmDialog';
import { BulkTypDialog } from './components/BulkTypDialog';
import { GeteilteBelegeDialog } from './components/GeteilteBelegeDialog';
import { geteilteBelegeLesen, geteilteBelegeEntfernen, geteiltParameterEntfernen } from './lib/geteilteBelege';
import type { GeteilteDatei } from './lib/geteilteBelege';
import { belegZuTagSpeichern } from './lib/belegZuordnen';
import { belegErkennen } from './lib/belegErkennung';
import type { ZuordnungsWerte } from './components/GeteilteBelegeDialog';
import { parseImportFile } from './lib/exportImport';
import { buildImportPlan, applyImportPlan } from './lib/importPlan';
import type { ImportPlan } from './lib/importPlan';
import type { TagesEintrag } from './core/types';

type View = 'month' | 'detail' | 'export' | 'mehrarbeit';

export default function App() {
  const { store, mode, log } = useStore();
  const { year, month, entries, belegWarnungen, pruefungen, pruefDaten, loadError, changeMonth, saveEntry, reload, reloadBelege } = useMonthEntries();
  const { toastMessage, showToast } = useToast();

  // NEU (Engineering-Review 07.09.2026, Punkt 2): store.get()/set() werfen jetzt bei echten
  // Fehlern, statt sie lautlos zu verschlucken - ein fehlgeschlagenes Laden des Monats muss
  // also sichtbar gemacht werden, sonst bliebe die Monatsansicht einfach leer/lädt ewig, ohne
  // dass der Nutzer erfährt, warum.
  useEffect(() => {
    if (loadError) showToast(`Laden fehlgeschlagen: ${loadError}`);
  }, [loadError, showToast]);

  const [view, setView] = useState<View>('month');
  const [openDayKey, setOpenDayKey] = useState<string | null>(null);
  // Wird gesetzt, wenn per Wisch-Geste zu einem Tag außerhalb des gerade geladenen Monats
  // gewechselt wird - entries (aus useMonthEntries) ist nur für den aktuell geladenen Monat
  // gefüllt, changeMonth() lädt den neuen Monat erst asynchron nach. Ohne diesen Zwischenstand
  // würde kurzzeitig fälschlich ein leerer Tag angezeigt, bevor der neue Monat nachgeladen ist.
  const [crossMonthEntry, setCrossMonthEntry] = useState<TagesEintrag | null>(null);
  // Import läuft zweistufig (siehe UX-Review 06.09.2026, Punkt 4.1): erst nur parsen +
  // prüfen, was überschrieben würde (importPlan gesetzt = Bestätigungsdialog offen), erst
  // NACH expliziter Bestätigung wird tatsächlich geschrieben. Ersetzt das vorherige Verhalten,
  // bei dem eine ausgewählte Datei sofort und ohne Rückfrage geschrieben wurde.
  const [importPlan, setImportPlan] = useState<ImportPlan | null>(null);
  // Zeitraum-Tagestyp-Dialog (Nutzerwunsch 07.09.2026) - eigener, einfacher offen/zu-State,
  // die Formular-/Bestätigungs-Logik lebt komplett in BulkTypDialog.tsx selbst.
  const [bulkTypOpen, setBulkTypOpen] = useState(false);
  // Per Android-"Teilen" empfangene Belege (siehe lib/geteilteBelege.ts) - werden geprüft,
  // sobald der Speicher bereit ist, also auch erst nach einem Login.
  const [geteilt, setGeteilt] = useState<GeteilteDatei[]>([]);
  useEffect(() => {
    if (!store) return;
    let abgebrochen = false;
    geteilteBelegeLesen()
      .then((dateien) => { if (!abgebrochen) setGeteilt(dateien); })
      .catch(() => {})
      .finally(() => geteiltParameterEntfernen());
    return () => { abgebrochen = true; };
  }, [store]);

  // Ein Beleg nach Bestätigung im Dialog speichern (inkl. Betrag/Beschreibung aus dem KI-Vorschlag).
  async function handleBelegZuordnen(d: GeteilteDatei, werte: ZuordnungsWerte) {
    if (!store) throw new Error('Speicher nicht verfügbar');
    await belegZuTagSpeichern(store, werte.tag, d.datei, werte.feld, { betrag: werte.betrag, beschreibung: werte.beschreibung, fruehstueckTage: werte.fruehstueckTage });
    if (d.ausCache) await geteilteBelegeEntfernen([d.schluessel]).catch(() => {});
    showToast('Beleg gespeichert');
  }

  async function handleBelegVerwerfen(d: GeteilteDatei) {
    if (d.ausCache) await geteilteBelegeEntfernen([d.schluessel]).catch(() => {});
  }

  // Alle Belege abgearbeitet: zum zuletzt gespeicherten Tag springen (auch in anderen Monat),
  // damit z.B. noch Zeiten oder die Reiseart ergänzt werden können.
  async function handleBelegeFertig(letzterTag: string | null) {
    setGeteilt([]);
    if (!letzterTag || !store) { reload(); return; }
    let eintrag: TagesEintrag | null = null;
    try { eintrag = await loadEntry(store, letzterTag); } catch { /* dann Standardwerte */ }
    const [ty, tm] = letzterTag.split('-').map(Number);
    const delta = (ty - year) * 12 + (tm - month);
    setCrossMonthEntry(eintrag);
    if (delta !== 0) changeMonth(delta); else reload();
    setOpenDayKey(letzterTag);
    setView('detail');
  }

  const ladeEintragFuerDialog = useCallback(async (tag: string) => (store ? loadEntry(store, tag) : null), [store]);

  function openDay(key: string) {
    setCrossMonthEntry(null);
    setOpenDayKey(key);
    setView('detail');
  }

  async function navigateDay(delta: 1 | -1) {
    if (!openDayKey) return;
    const [y, m, d] = openDayKey.split('-').map(Number);
    const dt = new Date(y, m - 1, d + delta);
    const newKey = buildDateKey(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
    const sameMonth = dt.getFullYear() === year && dt.getMonth() + 1 === month;
    if (!sameMonth) {
      // Direkt laden statt auf den Monats-Reload zu warten - vermeidet ein kurzes
      // fälschliches "leerer Tag" während changeMonth() im Hintergrund nachlädt.
      let loaded: TagesEintrag | null = null;
      if (store) {
        try {
          loaded = await loadEntry(store, newKey);
        } catch (e) {
          // store.get() wirft jetzt bei echten Fehlern (siehe useMonthEntries.ts) - hier
          // bewusst NICHT die Navigation abbrechen (der Tag wird dann leer/mit
          // Standardwerten gezeigt), aber den Nutzer informieren, damit ein evtl. echt
          // vorhandener Eintrag nicht fälschlich für "leer" gehalten wird.
          showToast(`Tag konnte nicht geladen werden: ${e instanceof Error ? e.message : e}`);
        }
      }
      setCrossMonthEntry(loaded);
      changeMonth(delta);
    } else {
      setCrossMonthEntry(null);
    }
    setOpenDayKey(newKey);
  }

  function closeDetail() {
    setOpenDayKey(null);
    setCrossMonthEntry(null);
    setView('month');
    // Belege könnten in der Tagesansicht hochgeladen/zugeordnet worden sein -> Prüfung aktualisieren
    reloadBelege().catch(() => {});
  }

  function handleExport() {
    setView('export');
  }

  // Schritt 1: Datei nur parsen + prüfen, was überschrieben würde - noch KEIN Schreibzugriff.
  async function handleImportFile(file: File) {
    if (!store) return;
    const parsed = await parseImportFile(file);
    if (parsed.error) {
      showToast(parsed.error);
      return;
    }
    try {
      const plan = await buildImportPlan(store, parsed.candidates, parsed.receipts);
      setImportPlan(plan);
    } catch (e) {
      // buildImportPlan liest je Kandidat den bestehenden Stand (store.get) - das kann jetzt
      // bei einem echten Fehler werfen (siehe useMonthEntries.ts-Kommentar oben).
      showToast(`Import-Prüfung fehlgeschlagen: ${e instanceof Error ? e.message : e}`);
    }
  }

  // Schritt 2: erst NACH expliziter Bestätigung im ImportConfirmDialog wird wirklich
  // geschrieben.
  async function handleConfirmImport() {
    if (!importPlan || !store) return;
    const plan = importPlan;
    setImportPlan(null);
    showToast('Importiere…');
    const { succeeded, failedKeys, receiptsSucceeded, receiptsFailed } = await applyImportPlan(store, plan, saveEntry);
    // Erst neu laden, DANN die Meldung zeigen - sonst könnte der Nutzer (oder ein Test) auf
    // die Meldung reagieren, bevor die importierten Daten wirklich sichtbar sind.
    await reload();
    const ueberschrieben = plan.overwriteKeys.length;
    const belegTeil = plan.receipts
      ? `, ${receiptsSucceeded} Beleg${receiptsSucceeded !== 1 ? 'e' : ''} wiederhergestellt` +
        (receiptsFailed.length > 0 ? ` (${receiptsFailed.length} fehlgeschlagen)` : '')
      : '';
    if (failedKeys.length === 0) {
      showToast(
        `${succeeded} Eintrag${succeeded !== 1 ? 'e' : ''} importiert` +
        (ueberschrieben > 0 ? ` (${ueberschrieben} überschrieben)` : '') + belegTeil,
      );
    } else {
      // applyImportPlan verarbeitet jeden Tag unabhängig - ein Fehlschlag blockiert nicht
      // die restlichen, guten Einträge. Das explizit sagen statt nur "Import fehlgeschlagen",
      // das den echten Teilerfolg verschleiern würde.
      showToast(
        `${succeeded} importiert, ${failedKeys.length} fehlgeschlagen: ${failedKeys.slice(0, 3).join(', ')}` +
        (failedKeys.length > 3 ? '…' : '') + belegTeil,
      );
    }
  }

  const [oy, om, od] = openDayKey ? openDayKey.split('-').map(Number) : [0, 0, 0];
  const openEntry = openDayKey
    ? (crossMonthEntry ?? entries[openDayKey] ?? emptyEntry(oy, om, od))
    : null;

  return (
    <div id="app">
      {view === 'mehrarbeit' ? (
        <MehrarbeitView store={store} onBack={() => setView('month')} showToast={showToast} />
      ) : view === 'export' ? (
        <ExportView
          year={year} month={month} entries={entries} store={store} pruefungen={pruefungen}
          onBack={() => setView('month')}
          showToast={showToast}
        />
      ) : (
        <MonthView
          year={year} month={month} entries={entries} belegWarnungen={belegWarnungen} zuPruefen={pruefungen} syncMode={mode} log={log}
          onPrevMonth={() => changeMonth(-1)}
          onNextMonth={() => changeMonth(1)}
          onOpenDay={openDay}
          onExport={handleExport}
          onImportFile={handleImportFile}
          onOpenBulkTyp={() => setBulkTypOpen(true)}
          onOpenMehrarbeit={() => setView('mehrarbeit')}
          onBelegHinzufuegen={(files) => setGeteilt(files.map((f, i) => ({ schluessel: `lokal-${Date.now()}-${i}`, datei: f, ausCache: false })))}
        />
      )}

      {view === 'detail' && openDayKey && openEntry && (
        <DetailSheet
          key={openDayKey}
          dateKey={openDayKey}
          entry={openEntry}
          onSave={saveEntry}
          onClose={closeDetail}
          onNavigateDay={navigateDay}
          showToast={showToast}
          pruefDaten={pruefDaten}
        />
      )}

      <Toast message={toastMessage} />
      <ImportConfirmDialog
        plan={importPlan}
        onCancel={() => setImportPlan(null)}
        onConfirm={handleConfirmImport}
      />
      {geteilt.length > 0 && (
        <GeteilteBelegeDialog
          dateien={geteilt}
          erkennen={belegErkennen}
          ladeEintrag={ladeEintragFuerDialog}
          onZuordnen={handleBelegZuordnen}
          onVerwerfen={handleBelegVerwerfen}
          onFertig={handleBelegeFertig}
          onSpaeter={() => setGeteilt([])}
        />
      )}
      <BulkTypDialog
        open={bulkTypOpen}
        onClose={() => setBulkTypOpen(false)}
        store={store}
        saveEntry={saveEntry}
        reload={reload}
        showToast={showToast}
      />
    </div>
  );
}
