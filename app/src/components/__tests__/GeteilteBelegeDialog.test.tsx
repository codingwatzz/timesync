// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { GeteilteBelegeDialog } from '../GeteilteBelegeDialog';
import type { BelegVorschlag } from '../../lib/belegErkennung';
import { leererEintrag } from '../../lib/export/__tests__/testFixtures';

const datei = (name: string, type = 'application/pdf', size = 1000) => ({
  schluessel: `k-${name}`,
  datei: new File([new Uint8Array(size)], name, { type }),
  ausCache: true,
});

const vorschlag = (v: Partial<BelegVorschlag> = {}): BelegVorschlag => ({
  quelle: 'ki', belegart: 'bahn', kostenfeld: 'transport', datum: '2026-12-10', datumBis: null, betrag: 59.9, waehrung: 'EUR',
  beschreibung: 'ICE Mannheim → Berlin', naechte: null, sicherheit: 'hoch', hinweis: '', ...v,
});

const HEUTE = new Date(2026, 11, 14);

describe('GeteilteBelegeDialog', () => {
  it('füllt die Felder aus dem KI-Vorschlag vor und übernimmt sie mit OK', async () => {
    const onZuordnen = vi.fn().mockResolvedValue(undefined);
    const onFertig = vi.fn();
    render(<GeteilteBelegeDialog dateien={[datei('DB.pdf')]} erkennen={async () => vorschlag()} onZuordnen={onZuordnen}
      onVerwerfen={vi.fn()} onFertig={onFertig} onSpaeter={vi.fn()} heute={HEUTE} />);
    await screen.findByText(/KI-Vorschlag – bitte prüfen/);
    expect((document.getElementById('geteiltTag') as HTMLInputElement).value).toBe('2026-12-10');
    expect((document.getElementById('geteiltFeld') as HTMLSelectElement).value).toBe('transport');
    expect((document.getElementById('geteiltBetrag') as HTMLInputElement).value).toBe('59,90');
    fireEvent.click(screen.getByRole('button', { name: 'OK, übernehmen' }));
    await waitFor(() => expect(onFertig).toHaveBeenCalledWith('2026-12-10'));
    expect(onZuordnen.mock.calls[0][1]).toMatchObject({ tag: '2026-12-10', feld: 'transport', betrag: 59.9, beschreibung: 'ICE Mannheim → Berlin' });
  });

  it('kennzeichnet Vorschläge aus dem PDF-Text', async () => {
    render(<GeteilteBelegeDialog dateien={[datei('DB.pdf')]} erkennen={async () => vorschlag({ quelle: 'pdf' })} onZuordnen={vi.fn()}
      onVerwerfen={vi.fn()} onFertig={vi.fn()} onSpaeter={vi.fn()} heute={HEUTE} />);
    expect(await screen.findByText(/Aus dem PDF ausgelesen – bitte prüfen/)).toBeInTheDocument();
  });

  it('zeigt Hotel-Zeitraum, bisherigen Betrag und lässt Korrekturen zu', async () => {
    const onZuordnen = vi.fn().mockResolvedValue(undefined);
    render(<GeteilteBelegeDialog dateien={[datei('Rechnung.pdf')]}
      erkennen={async () => vorschlag({ belegart: 'hotel', kostenfeld: 'hotel', datum: '2026-12-07', datumBis: '2026-12-10', naechte: 3, betrag: 360 })}
      ladeEintrag={async () => leererEintrag({ hotel: '20', beschreibung: 'Kundentermin' })}
      onZuordnen={onZuordnen} onVerwerfen={vi.fn()} onFertig={vi.fn()} onSpaeter={vi.fn()} heute={HEUTE} />);
    expect(await screen.findByText(/07\.12\.2026 – 10\.12\.2026 \(3 Nächte\)/)).toBeInTheDocument();
    await waitFor(() => expect(document.getElementById('geteiltBisher')?.textContent).toContain('380,00'));
    expect(screen.getByText(/schon eine Beschreibung/)).toBeInTheDocument();
    fireEvent.change(document.getElementById('geteiltBetrag')!, { target: { value: '350,50' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK, übernehmen' }));
    await waitFor(() => expect(onZuordnen).toHaveBeenCalled());
    expect(onZuordnen.mock.calls[0][1]).toMatchObject({ tag: '2026-12-07', feld: 'hotel', betrag: 350.5 });
  });

  it('fällt bei Erkennungsfehler auf Handeingabe zurück', async () => {
    render(<GeteilteBelegeDialog dateien={[datei('a.pdf')]} erkennen={async () => { throw new Error('noch nicht eingerichtet'); }}
      onZuordnen={vi.fn()} onVerwerfen={vi.fn()} onFertig={vi.fn()} onSpaeter={vi.fn()} heute={HEUTE} />);
    expect(await screen.findByText(/Automatische Erkennung nicht möglich: noch nicht eingerichtet/)).toBeInTheDocument();
    expect((document.getElementById('geteiltTag') as HTMLInputElement).value).toBe('2026-12-14');
    expect(document.getElementById('geteiltZuordnenBtn')).not.toBeDisabled();
  });

  it('belegt Fremdwährung nicht als Euro-Betrag vor', async () => {
    render(<GeteilteBelegeDialog dateien={[datei('SBB.pdf')]} erkennen={async () => vorschlag({ waehrung: 'CHF', betrag: 42 })}
      onZuordnen={vi.fn()} onVerwerfen={vi.fn()} onFertig={vi.fn()} onSpaeter={vi.fn()} heute={HEUTE} />);
    expect(await screen.findByText(/Betrag in CHF/)).toBeInTheDocument();
    expect((document.getElementById('geteiltBetrag') as HTMLInputElement).value).toBe('');
  });

  it('arbeitet mehrere Belege nacheinander ab und verwirft nur nach Rückfrage', async () => {
    const onVerwerfen = vi.fn();
    const onFertig = vi.fn();
    const onZuordnen = vi.fn().mockResolvedValue(undefined);
    render(<GeteilteBelegeDialog dateien={[datei('a.pdf'), datei('b.pdf')]} onZuordnen={onZuordnen}
      onVerwerfen={onVerwerfen} onFertig={onFertig} onSpaeter={vi.fn()} heute={HEUTE} />);
    expect(screen.getByText('1 von 2')).toBeInTheDocument();
    fireEvent.click(document.getElementById('geteiltZuordnenBtn')!);
    expect(await screen.findByText('2 von 2')).toBeInTheDocument();
    fireEvent.click(document.getElementById('geteiltVerwerfenBtn')!);
    expect(onVerwerfen).not.toHaveBeenCalled();
    fireEvent.click(document.getElementById('geteiltVerwerfenJaBtn')!);
    await waitFor(() => expect(onFertig).toHaveBeenCalledWith('2026-12-14'));
    expect(onVerwerfen).toHaveBeenCalledTimes(1);
  });

  it('sperrt nicht unterstützte Dateien', () => {
    render(<GeteilteBelegeDialog dateien={[datei('brief.docx', 'application/msword')]} onZuordnen={vi.fn()}
      onVerwerfen={vi.fn()} onFertig={vi.fn()} onSpaeter={vi.fn()} />);
    expect(document.getElementById('geteiltZuordnenBtn')).toBeDisabled();
  });
});
