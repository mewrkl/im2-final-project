import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import Select from './Select.jsx';
import { EnumsContext } from '../../context/EnumsContext.jsx';

const MOCK_ENUMS = {
  availability: ['Available', 'Rented Out', 'Under Maintenance', 'Retired'],
};

describe('Select (enumKey)', () => {
  it('renders exactly the four availability options in order', () => {
    render(
      <EnumsContext.Provider value={MOCK_ENUMS}>
        <Select enumKey="availability" aria-label="Availability" />
      </EnumsContext.Provider>,
    );

    const select = screen.getByRole('combobox');
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(4);
    expect(options.map((o) => o.textContent)).toEqual([
      'Available',
      'Rented Out',
      'Under Maintenance',
      'Retired',
    ]);
    expect(select).not.toBeDisabled();
  });

  it('renders disabled with no options while enums are still loading', () => {
    render(
      <EnumsContext.Provider value={null}>
        <Select enumKey="availability" aria-label="Availability" />
      </EnumsContext.Provider>,
    );

    const select = screen.getByRole('combobox');
    expect(select).toBeDisabled();
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });
});
