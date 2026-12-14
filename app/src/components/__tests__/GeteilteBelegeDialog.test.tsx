// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { GeteilteBelegeDialog } from '../GeteilteBelegeDialog';

const datei = (name: string, type = 'application/pdf', size = 1000) => ({
  schluessel: `k-${name}`,
  datei: new File([new Uint8Array(size)], name, { type }),
});

describe('GeteilteBelegeDialog', () => {
  it('ordnet mit heutigem Tag und vorgeschlagenem Kostenfeld zu', async () => {
    const onZuordnen = vi.fn().mockResolvedValue(undefined);
    render(<GeteilteBelegeDialog dateien={[datei('DB_Ticket.pdf')]} onZuordnen={onZuordnen} onSpaeter={() => {}} onVerwerfen={() => {}} heute={new Date(2026, 11, 14)} />);
    expect(screen.getByText('Geteilten Beleg zuordnen')).toBeInTheDocument();
    expect((document.getElementById('geteiltTag') as HTMLInputElement).value).toBe('2026-12-14');
    expect((document.getElementById('geteiltFeld') as HTMLSelectElement).value).toBe('transport');
    fireEvent.change(document.getElementById('geteiltTag')!, { target: { value: '2026-12-10' } });
    fireEvent.click(document.getElementById('geteiltZuordnenBtn')!);
    await waitFor(() => expect(onZuordnen).toHaveBeenCalledWith('2026-12-10', 'transport'));
  });

  it('zeigt einen Fehler an, statt still zu scheitern', async () => {
    const onZuordnen = vi.fn().mockRejectedValue(new Error('offline'));
    render(<GeteilteBelegeDialog dateien={[datei('a.pdf')]} onZuordnen={onZuordnen} onSpaeter={() => {}} onVerwerfen={() => {}} />);
    fireEvent.click(document.getElementById('geteiltZuordnenBtn')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('offline');
  });

  it('verwirft erst nach Rückfrage und sperrt nicht unterstützte Dateien', () => {
    const onVerwerfen = vi.fn();
    render(<GeteilteBelegeDialog dateien={[datei('brief.docx', 'application/msword')]} onZuordnen={vi.fn()} onSpaeter={() => {}} onVerwerfen={onVerwerfen} />);
    expect(document.getElementById('geteiltZuordnenBtn')).toBeDisabled();
    fireEvent.click(document.getElementById('geteiltVerwerfenBtn')!);
    expect(onVerwerfen).not.toHaveBeenCalled();
    fireEvent.click(document.getElementById('geteiltVerwerfenJaBtn')!);
    expect(onVerwerfen).toHaveBeenCalled();
  });
});
