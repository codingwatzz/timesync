import { describe, it, expect } from 'vitest';
import { buildMehrarbeitSvg, balkenGeometrie, schoeneSchrittweite } from '../mehrarbeitGrafik';
import { berechneMehrarbeit } from '../../core/mehrarbeit';
import { leererEintrag as eintrag } from '../export/__tests__/testFixtures';
import type { TagesEintrag } from '../../core/types';

function beispiel() {
  const entries: Record<string, TagesEintrag> = {};
  const d = new Date(2026, 8, 1);
  while (d <= new Date(2026, 10, 30)) {
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (d.getDay() !== 0 && d.getDay() !== 6) entries[k] = eintrag({ start: '08:00', ende: '16:30', pause: '30' });
    d.setDate(d.getDate() + 1);
  }
  return berechneMehrarbeit('2026-09-01', '2026-11-30', entries);
}

describe('mehrarbeitGrafik', () => {
  it('wählt runde Achsenschritte', () => {
    expect(schoeneSchrittweite(40)).toBe(8);
    expect(schoeneSchrittweite(3)).toBe(1);
  });

  it('setzt die Soll-Marke unterhalb der Ist-Oberkante, wenn mehr gearbeitet wurde', () => {
    const a = beispiel();
    const g = balkenGeometrie(a.perioden, { breite: 340, hoehe: 210, links: 34, rechts: 4, oben: 18, unten: 24 });
    const voll = g.balken.find((b) => b.periode.soll === 5 * 384)!;
    expect(voll.ueberSoll).toBe(true);
    expect(voll.istY).toBeLessThan(voll.sollY);
  });

  it('erzeugt eine vollständige 16:9-Grafik mit Kennzahlen und maskierten Texten', () => {
    const a = beispiel();
    const svg = buildMehrarbeitSvg(a, { name: 'Test <&> Person', erstellt: new Date(2026, 11, 14) });
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('viewBox="0 0 1600 900"');
    expect(svg).toContain('Mehrarbeit gesamt');
    expect(svg).toContain('über Soll');
    expect(svg).not.toContain('vertraglich');
    expect(svg).toContain('Gleittage = Überstundenabbau');
    expect(svg).toContain('KW 36–49 (01.09.2026 – 30.11.2026) · in ');
    expect(svg).toContain('mehr als 10 % über Soll');
    expect(svg).toContain('Ø je Arbeitswoche (32:00 h Soll)');
    expect(svg).toContain('Test &lt;&amp;&gt; Person');
    expect(svg).toContain('erstellt 14.12.2026');
    expect(svg).toContain(`+${Math.floor(a.mehrarbeit / 60)}:`);
  });
});
