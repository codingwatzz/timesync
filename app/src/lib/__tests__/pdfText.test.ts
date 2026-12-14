import { describe, it, expect } from 'vitest';
import { zeilenAusTeilen } from '../pdfText';

describe('zeilenAusTeilen', () => {
  it('setzt Textstücke nach Höhe und Position zu Zeilen zusammen', () => {
    expect(zeilenAusTeilen([
      { str: '43,70 €', x: 300, y: 500 },
      { str: 'Summe (brutto)', x: 50, y: 499 },
      { str: 'Rechnung', x: 50, y: 700 },
      { str: '', x: 0, y: 100 },
    ])).toEqual(['Rechnung', 'Summe (brutto) 43,70 €']);
  });
});
