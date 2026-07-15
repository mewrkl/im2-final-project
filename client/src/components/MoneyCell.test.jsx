import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import MoneyCell from './MoneyCell.jsx';

describe('MoneyCell', () => {
  it('renders the ₱ symbol and the amount in separate elements', () => {
    render(<MoneyCell value="1400.00" />);
    const symbol = screen.getByText('₱');
    const amount = screen.getByText('1,400.00');
    expect(symbol).toBeInTheDocument();
    expect(amount).toBeInTheDocument();
    expect(symbol).not.toBe(amount);
  });

  it('renders — for a null value', () => {
    render(<MoneyCell value={null} />);
    expect(screen.getByText('—')).toBeInTheDocument();
  });
});
