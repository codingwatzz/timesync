// Diagramm-Geometrie und Präsentationsgrafik (PNG) für die Mehrarbeit-Auswertung.
//
// Die Geometrie-Funktionen sind rein (keine DOM-Abhängigkeit) und werden von BEIDEN Stellen
// genutzt: der Bildschirm-Ansicht (MehrarbeitView.tsx, React-SVG) und der herunterladbaren
// 16:9-Grafik (buildMehrarbeitSvg -> PNG). So können Ansicht und Bild nicht auseinanderlaufen.

import type { MehrarbeitAuswertung, MehrarbeitPeriode } from '../core/mehrarbeit';
import { fmtStunden, fmtDezimal, fmtDatum, kwBereich, SOLL_MINUTEN_PRO_WOCHE, UEBER_SOLL_SCHWELLE_PROZENT } from '../core/mehrarbeit';
import { SOLL_MINUTEN_PRO_ARBEITSTAG } from '../core/arbeitszeit';

export interface Rahmen {
  breite: number;
  hoehe: number;
  links: number;
  rechts: number;
  oben: number;
  unten: number;
}

export interface Achsenstrich { wert: number; y: number; label: string }

export interface BalkenGeo {
  x: number; w: number; cx: number;
  basis: number;
  /** y-Position der Soll-Marke */
  sollY: number;
  /** y-Position der Balkenoberkante (Ist) */
  istY: number;
  ueberSoll: boolean;
  label: string;
  periode: MehrarbeitPeriode;
}

/** "Schöne" Schrittweite, sodass höchstens ~maxStriche Achsenstriche entstehen. */
export function schoeneSchrittweite(spanne: number, maxStriche = 5): number {
  const kandidaten = [0.5, 1, 2, 4, 5, 8, 10, 20, 25, 40, 50, 100, 200, 250, 500, 1000];
  for (const k of kandidaten) if (spanne / k <= maxStriche) return k;
  return Math.ceil(spanne / maxStriche / 1000) * 1000;
}

export function balkenGeometrie(perioden: MehrarbeitPeriode[], r: Rahmen) {
  const maxStunden = Math.max(1, ...perioden.map((p) => Math.max(p.ist, p.soll) / 60));
  const schritt = schoeneSchrittweite(maxStunden);
  const obergrenze = Math.ceil(maxStunden / schritt) * schritt;
  const basis = r.hoehe - r.unten;
  const y = (min: number) => r.oben + (basis - r.oben) * (1 - min / 60 / obergrenze);
  const striche: Achsenstrich[] = [];
  for (let v = 0; v <= obergrenze + 1e-9; v += schritt) striche.push({ wert: v, y: y(v * 60), label: `${v} h` });
  const plotBreite = r.breite - r.links - r.rechts;
  const slot = plotBreite / Math.max(1, perioden.length);
  const w = Math.max(2, Math.min(56, slot * 0.62));
  const balken: BalkenGeo[] = perioden.map((p, i) => {
    const x = r.links + slot * i + (slot - w) / 2;
    return {
      x, w, cx: x + w / 2, basis, sollY: y(p.soll), istY: y(p.ist), ueberSoll: p.ist > p.soll,
      label: p.label, periode: p,
    };
  });
  // Bei vielen Balken nur jedes n-te Label zeigen, damit nichts überlappt.
  const labelJedes = Math.max(1, Math.ceil(perioden.length / Math.max(1, Math.floor(plotBreite / 34))));
  return { balken, striche, basis, labelJedes };
}

export function kumuliertGeometrie(perioden: MehrarbeitPeriode[], r: Rahmen) {
  const werte = perioden.map((p) => p.kumuliert / 60);
  const lo0 = Math.min(0, ...werte), hi0 = Math.max(0, ...werte);
  const schritt = schoeneSchrittweite(Math.max(1, hi0 - lo0), 4);
  const lo = Math.floor(lo0 / schritt) * schritt;
  const hi = Math.max(lo + schritt, Math.ceil(hi0 / schritt) * schritt);
  const basis = r.hoehe - r.unten;
  const y = (h: number) => r.oben + (basis - r.oben) * (1 - (h - lo) / (hi - lo));
  const plotBreite = r.breite - r.links - r.rechts;
  const n = perioden.length;
  const x = (i: number) => (n <= 1 ? r.links + plotBreite / 2 : r.links + (plotBreite * i) / (n - 1));
  const punkte = werte.map((v, i) => ({ x: x(i), y: y(v), wert: v, label: perioden[i].label }));
  const nullY = y(0);
  const linie = punkte.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const flaeche = punkte.length
    ? `${linie} L${punkte[punkte.length - 1].x.toFixed(1)} ${nullY.toFixed(1)} L${punkte[0].x.toFixed(1)} ${nullY.toFixed(1)} Z`
    : '';
  const striche: Achsenstrich[] = [];
  for (let v = lo; v <= hi + 1e-9; v += schritt) {
    striche.push({ wert: v, y: y(v), label: `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)} h` });
  }
  const labelJedes = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotBreite / 34))));
  return { punkte, linie, flaeche, nullY, striche, labelJedes };
}

// ---------------------------------------------------------------------------------------
// Präsentationsgrafik (16:9, heller Hintergrund - gut lesbar auf Beamer/Laptop/Ausdruck)
// ---------------------------------------------------------------------------------------

const FARBE = {
  hintergrund: '#ffffff',
  text: '#1a1d2e',
  gedaempft: '#5b6482',
  raster: '#e1e4ef',
  soll: '#5457db',
  mehr: '#f59e0b',
  mehrText: '#b45309',
  unterSoll: '#9aa3bd',
  linie: '#d97706',
};

const SCHRIFT = "Inter, 'Segoe UI', Helvetica, Arial, sans-serif";

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export const GRAFIK_BREITE = 1600;
export const GRAFIK_HOEHE = 900;

export interface GrafikOptionen {
  name: string;
  /** Datum der Erstellung (für die Fußzeile). */
  erstellt: Date;
}

/** Erzeugt die komplette 16:9-Grafik als SVG-Text (rein, testbar). */
export function buildMehrarbeitSvg(a: MehrarbeitAuswertung, opt: GrafikOptionen): string {
  const W = GRAFIK_BREITE, H = GRAFIK_HOEHE;
  const teile: string[] = [];
  const t = (x: number, y: number, text: string, attrs = '') =>
    teile.push(`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-family="${SCHRIFT}" ${attrs}>${esc(text)}</text>`);

  teile.push(`<rect width="${W}" height="${H}" fill="${FARBE.hintergrund}"/>`);

  // Kopf
  t(64, 92, 'Arbeitszeit: Ist im Vergleich zum Soll', `font-size="40" font-weight="700" fill="${FARBE.text}"`);
  const einheit = a.gruppierung === 'tag' ? 'Tagen' : a.gruppierung === 'woche' ? 'Wochen' : 'Monaten';
  const ueberSoll = a.periodenGewertet > 0 ? ` · in ${a.periodenUeberSoll} von ${a.periodenGewertet} ${einheit} mehr als ${UEBER_SOLL_SCHWELLE_PROZENT} % über Soll` : '';
  const ohneSoll = a.periodenOhneSoll > 0 ? ` (${a.periodenOhneSoll} ohne Soll nicht gezählt)` : '';
  t(64, 134, `${opt.name} · ${kwBereich(a.von, a.bis)} (${fmtDatum(a.von)} – ${fmtDatum(a.bis)})${ueberSoll}${ohneSoll}`,
    `font-size="22" fill="${FARBE.gedaempft}"`);

  // Kennzahlen-Reihe
  const kpis: { wert: string; label: string; farbe: string }[] = [
    { wert: `${fmtStunden(a.mehrarbeit, true)} h`, label: 'Mehrarbeit gesamt', farbe: FARBE.mehrText },
    { wert: a.gesamtSoll > 0 ? `${a.prozent >= 0 ? '+' : '−'}${fmtDezimal(Math.abs(a.prozent))} %` : '–', label: a.prozent >= 0 ? 'über Soll' : 'unter Soll', farbe: FARBE.text },
    { wert: fmtDezimal(a.zusaetzlicheArbeitstage), label: `zusätzliche Arbeitstage (à ${fmtStunden(SOLL_MINUTEN_PRO_ARBEITSTAG)} h)`, farbe: FARBE.text },
    { wert: `${fmtStunden(a.mehrProArbeitswoche, true)} h`, label: `Ø je Arbeitswoche (${fmtStunden(SOLL_MINUTEN_PRO_WOCHE)} h Soll)`, farbe: FARBE.text },
  ];
  const kpiBreite = (W - 128) / kpis.length;
  kpis.forEach((k, i) => {
    const x = 64 + i * kpiBreite;
    if (i > 0) teile.push(`<line x1="${x - 20}" x2="${x - 20}" y1="182" y2="282" stroke="${FARBE.raster}" stroke-width="2"/>`);
    t(x, 246, k.wert, `font-size="${i === 0 ? 64 : 52}" font-weight="700" fill="${k.farbe}"`);
    t(x, 282, k.label, `font-size="20" fill="${FARBE.gedaempft}"`);
  });

  // Linkes Diagramm: Ist vs. Soll je Periode
  const r1: Rahmen = { breite: 990, hoehe: 496, links: 64, rechts: 0, oben: 24, unten: 44 };
  const ox1 = 64, oy1 = 330;
  t(ox1, oy1, `Ist und Soll je ${a.gruppierung === 'tag' ? 'Tag' : a.gruppierung === 'woche' ? 'Kalenderwoche' : 'Monat'}`,
    `font-size="24" font-weight="600" fill="${FARBE.text}"`);
  const g1 = balkenGeometrie(a.perioden, r1);
  teile.push(`<g transform="translate(${ox1 - 64} ${oy1 + 10})">`);
  for (const s of g1.striche) {
    teile.push(`<line x1="${r1.links}" x2="${r1.breite}" y1="${s.y.toFixed(1)}" y2="${s.y.toFixed(1)}" stroke="${FARBE.raster}" stroke-width="1.5"/>`);
    t(r1.links - 10, s.y + 6, s.label, `font-size="17" text-anchor="end" fill="${FARBE.gedaempft}"`);
  }
  g1.balken.forEach((b, i) => {
    if (b.ueberSoll) {
      teile.push(`<rect x="${b.x.toFixed(1)}" y="${b.sollY.toFixed(1)}" width="${b.w.toFixed(1)}" height="${(b.basis - b.sollY).toFixed(1)}" fill="${FARBE.soll}"/>`);
      teile.push(`<rect x="${b.x.toFixed(1)}" y="${b.istY.toFixed(1)}" width="${b.w.toFixed(1)}" height="${(b.sollY - b.istY).toFixed(1)}" fill="${FARBE.mehr}"/>`);
    } else {
      teile.push(`<rect x="${b.x.toFixed(1)}" y="${b.istY.toFixed(1)}" width="${b.w.toFixed(1)}" height="${(b.basis - b.istY).toFixed(1)}" fill="${FARBE.soll}"/>`);
      if (b.sollY < b.istY) {
        teile.push(`<rect x="${(b.x + 1).toFixed(1)}" y="${b.sollY.toFixed(1)}" width="${(b.w - 2).toFixed(1)}" height="${(b.istY - b.sollY).toFixed(1)}" fill="none" stroke="${FARBE.unterSoll}" stroke-width="2" stroke-dasharray="5 4"/>`);
      }
    }
    teile.push(`<line x1="${(b.x - 4).toFixed(1)}" x2="${(b.x + b.w + 4).toFixed(1)}" y1="${b.sollY.toFixed(1)}" y2="${b.sollY.toFixed(1)}" stroke="${FARBE.text}" stroke-width="3" stroke-linecap="round"/>`);
    if (a.perioden.length <= 16 && b.periode.mehr !== 0) {
      t(b.cx, Math.min(b.istY, b.sollY) - 10, fmtStunden(b.periode.mehr, true),
        `font-size="15" font-weight="600" text-anchor="middle" fill="${b.periode.mehr > 0 ? FARBE.mehrText : FARBE.gedaempft}"`);
    }
    if (b.periode.gleittage > 0) {
      const text = a.gruppierung === 'tag' ? 'Gleittag' : `inkl. ${b.periode.gleittage} Gleittag${b.periode.gleittage !== 1 ? 'e' : ''}`;
      // Senkrecht im Balken (weiß), wenn er hoch genug ist - waagerecht wäre der Text breiter
      // als der Balken und auf weißem Grund unsichtbar. Sonst über der Grundlinie, gedämpft.
      const imBalken = b.basis - b.istY > text.length * 8 + 24;
      if (imBalken) {
        const x = b.cx + 5, y = b.basis - 12;
        t(x, y, text, `font-size="14" font-weight="600" fill="#ffffff" transform="rotate(-90 ${x.toFixed(1)} ${y.toFixed(1)})"`);
      } else {
        t(b.cx, b.basis - 12, text, `font-size="13" font-weight="600" text-anchor="middle" fill="${FARBE.gedaempft}"`);
      }
    }
    if (b.periode.soll === 0 && b.periode.ist === 0 && a.gruppierung !== 'tag') {
      t(b.cx, b.basis - 12, 'frei', `font-size="15" text-anchor="middle" font-style="italic" fill="${FARBE.unterSoll}"`);
    }
    if (i % g1.labelJedes === 0) t(b.cx, b.basis + 28, b.label, `font-size="16" text-anchor="middle" fill="${FARBE.gedaempft}"`);
  });
  teile.push('</g>');

  // Legende links unten
  const ly = 852;
  const legende: [string, string][] = [[FARBE.soll, 'Arbeitszeit bis Soll'], [FARBE.mehr, 'Mehrarbeit über Soll']];
  let lx = 64;
  for (const [farbe, text] of legende) {
    teile.push(`<rect x="${lx}" y="${ly - 15}" width="18" height="18" rx="3" fill="${farbe}"/>`);
    t(lx + 28, ly, text, `font-size="18" fill="${FARBE.gedaempft}"`);
    lx += 270;
  }
  teile.push(`<line x1="${lx}" x2="${lx + 24}" y1="${ly - 6}" y2="${ly - 6}" stroke="${FARBE.text}" stroke-width="3" stroke-linecap="round"/>`);
  t(lx + 34, ly, 'Soll', `font-size="18" fill="${FARBE.gedaempft}"`);

  // Rechtes Diagramm: Mehrarbeit aufsummiert
  const r2: Rahmen = { breite: 420, hoehe: 496, links: 70, rechts: 16, oben: 24, unten: 44 };
  const ox2 = 1116, oy2 = 330;
  t(ox2, oy2, 'Mehrarbeit aufsummiert', `font-size="24" font-weight="600" fill="${FARBE.text}"`);
  const g2 = kumuliertGeometrie(a.perioden, r2);
  teile.push(`<g transform="translate(${ox2 - 50} ${oy2 + 10})">`);
  for (const s of g2.striche) {
    teile.push(`<line x1="${r2.links}" x2="${r2.breite - r2.rechts}" y1="${s.y.toFixed(1)}" y2="${s.y.toFixed(1)}" stroke="${s.wert === 0 ? FARBE.unterSoll : FARBE.raster}" stroke-width="1.5"/>`);
    t(r2.links - 10, s.y + 6, s.label, `font-size="17" text-anchor="end" fill="${FARBE.gedaempft}"`);
  }
  if (g2.flaeche) teile.push(`<path d="${g2.flaeche}" fill="${FARBE.mehr}" fill-opacity="0.18"/>`);
  if (g2.linie) teile.push(`<path d="${g2.linie}" fill="none" stroke="${FARBE.linie}" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/>`);
  g2.punkte.forEach((p, i) => {
    if (g2.punkte.length <= 26) teile.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="${FARBE.linie}"/>`);
    if (i === 0 || i === g2.punkte.length - 1 || (g2.punkte.length <= 8 && i % g2.labelJedes === 0)) {
      t(p.x, r2.hoehe - r2.unten + 28, p.label, `font-size="16" text-anchor="middle" fill="${FARBE.gedaempft}"`);
    }
  });
  const letzter = g2.punkte[g2.punkte.length - 1];
  // Label über dem Endpunkt - fällt die Linie zum Schluss ab, darunter, sonst kreuzt sie den Text.
  const vorletzter = g2.punkte[g2.punkte.length - 2];
  const labelY = letzter && vorletzter && vorletzter.y < letzter.y ? letzter.y + 34 : (letzter?.y ?? 0) - 16;
  if (letzter) t(letzter.x, labelY, `${fmtStunden(a.mehrarbeit, true)} h`, `font-size="22" font-weight="700" text-anchor="end" fill="${FARBE.mehrText}"`);
  teile.push('</g>');

  // Fußzeile rechts
  const erstellt = `${String(opt.erstellt.getDate()).padStart(2, '0')}.${String(opt.erstellt.getMonth() + 1).padStart(2, '0')}.${opt.erstellt.getFullYear()}`;
  // Fußnote: so knapp wie möglich, beantwortet "Wie ist das gerechnet?"
  const fy = 886;
  teile.push(`<line x1="64" x2="${W - 64}" y1="${fy - 24}" y2="${fy - 24}" stroke="${FARBE.raster}" stroke-width="1.5"/>`);
  t(64, fy, `Soll: ${fmtStunden(SOLL_MINUTEN_PRO_ARBEITSTAG)} h je Arbeitstag. Gleittage = Überstundenabbau (0 h Ist). Urlaub, Krankheit, Feiertage: kein Soll.`,
    `font-size="16" fill="${FARBE.gedaempft}"`);
  t(W - 64, fy, `Ist ${fmtStunden(a.gesamtIst)} h · Soll ${fmtStunden(a.gesamtSoll)} h · erstellt ${erstellt}`,
    `font-size="16" text-anchor="end" fill="${FARBE.gedaempft}"`);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${teile.join('')}</svg>`;
}

/** Rendert SVG-Text in ein PNG (Browser). Faktor 2 für scharfe Darstellung auf Beamer/Retina. */
export async function svgZuPng(svg: string, breite: number, hoehe: number, faktor = 2): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Grafik konnte nicht gerendert werden'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = breite * faktor;
    canvas.height = hoehe * faktor;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas nicht verfügbar');
    ctx.scale(faktor, faktor);
    ctx.drawImage(img, 0, 0, breite, hoehe);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG konnte nicht erzeugt werden'))), 'image/png');
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
