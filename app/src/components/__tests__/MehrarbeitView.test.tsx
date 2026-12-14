// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MehrarbeitView } from '../MehrarbeitView';
import { leererEintrag as eintrag } from '../../lib/export/__tests__/testFixtures';
import type { KVStore } from '../../store/types';
import type { TagesEintrag } from '../../core/types';

function speicher(entries: Record<string, TagesEintrag>): KVStore {
  return {
    async get(key) {
      const k = key.replace(/^entry:/, '');
      return entries[k] ? { key, value: JSON.stringify(entries[k]) } : null;
    },
    async set(key, value) { return { key, value }; },
    async delete(key) { return { key, deleted: true }; },
  };
}

const HEUTE = new Date(2026, 11, 14); // Montag
const acht = { start: '08:00', ende: '16:00', pause: '' };

describe('MehrarbeitView', () => {
  it('zeigt die Mehrarbeit der letzten Woche', async () => {
    const entries: Record<string, TagesEintrag> = {};
    for (let d = 7; d <= 11; d++) entries[`2026-12-${String(d).padStart(2, '0')}`] = eintrag(acht);
    render(<MehrarbeitView store={speicher(entries)} onBack={() => {}} showToast={() => {}} heute={HEUTE} />);
    fireEvent.click(screen.getByRole('button', { name: 'Letzte Woche' }));
    // 5 × 8 h = 40 h Ist, Soll 32 h -> +8:00
    await waitFor(() => expect(document.getElementById('mehrarbeitSumme')?.textContent).toContain('+8:00'));
    expect(screen.getByText(/07\.12\.2026 – 13\.12\.2026/)).toBeInTheDocument();
    expect(document.getElementById('mehrarbeitOhneZeitWarn')).toBeNull();
    // Sa/So ohne Arbeit zählen nicht bei "X von Y"
    expect(screen.getByText(/von 5 Tagen/)).toBeInTheDocument();
    expect(document.getElementById('mehrarbeitOhneSollHinweis')?.textContent).toContain('2 ohne Soll');
    // testFixtures: ho=false -> alle 5 Tage extern
    expect(document.getElementById('externTageGesamt')?.textContent).toContain('5');
    expect(document.getElementById('hoTageGesamt')?.textContent).toContain('0');
  });

  it('warnt vor Arbeitstagen ohne erfasste Zeit', async () => {
    const entries = { '2026-12-07': eintrag(acht) };
    render(<MehrarbeitView store={speicher(entries)} onBack={() => {}} showToast={() => {}} heute={HEUTE} />);
    fireEvent.click(screen.getByRole('button', { name: 'Letzte Woche' }));
    await waitFor(() => expect(document.getElementById('mehrarbeitOhneZeitWarn')).not.toBeNull());
    const warn = document.getElementById('mehrarbeitOhneZeitWarn')!;
    expect(warn.textContent).toContain('4 Arbeitstage mit 0 Stunden');
    expect(warn.textContent).toContain('Di 08.12.2026');
    expect(warn.textContent).toContain('Fr 11.12.2026');
    // Bild erst nach Bestätigung (zweites Tippen)
    fireEvent.click(document.getElementById('mehrarbeitBildBtn')!);
    expect(document.getElementById('mehrarbeitBildBestaetigen')).not.toBeNull();
  });

  it('bietet bei "Eigener Zeitraum" Datumsfelder an und begrenzt auf gestern', async () => {
    render(<MehrarbeitView store={speicher({})} onBack={() => {}} showToast={() => {}} heute={HEUTE} />);
    fireEvent.click(screen.getByRole('button', { name: 'Eigener Zeitraum' }));
    const bis = document.getElementById('mehrarbeitBis') as HTMLInputElement;
    expect(bis).not.toBeNull();
    fireEvent.change(bis, { target: { value: '2026-12-31' } });
    await waitFor(() => expect(document.getElementById('mehrarbeitZeitraum')?.textContent).toContain('13.12.2026'));
  });
});
