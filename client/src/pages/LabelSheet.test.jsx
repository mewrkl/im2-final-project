import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import LabelSheet from './LabelSheet.jsx';
import * as inventoryApi from '../api/inventory.js';

vi.mock('../api/inventory.js', () => ({
  listInventory: vi.fn(),
}));

vi.mock('qrcode', () => ({
  default: {
    toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,mockqr'),
  },
}));

function unit(id, serial) {
  return {
    inventory_id: id,
    serial_number: serial,
    brand: 'Canon',
    model: 'EOS R6 Mark II',
    category_name: 'Camera Bodies',
    daily_rate: '1200.00',
    deposit_amount: '15000.00',
    availability: 'Available',
  };
}

function renderLabels(query = '') {
  return render(
    <MemoryRouter initialEntries={[`/inventory/labels${query}`]}>
      <Routes>
        <Route path="/inventory/labels" element={<LabelSheet />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('LabelSheet page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders one label per unit, each showing its QR image and serial text', async () => {
    const units = [unit(1, 'CN-R6M2-001'), unit(2, 'CN-R6M2-002'), unit(3, 'CN-R6M2-003')];
    inventoryApi.listInventory.mockResolvedValue({ rows: units, total: 3, page: 1, pageSize: 100 });
    renderLabels();

    expect(await screen.findByText('CN-R6M2-001')).toBeInTheDocument();
    expect(screen.getByText('CN-R6M2-002')).toBeInTheDocument();
    expect(screen.getByText('CN-R6M2-003')).toBeInTheDocument();

    const images = await screen.findAllByAltText(/QR code for/);
    expect(images).toHaveLength(3);
    expect(images[0]).toHaveAttribute('src', 'data:image/png;base64,mockqr');
  });

  it('shows an over-cap note when total exceeds the fetched rows', async () => {
    const units = [unit(1, 'CN-R6M2-001')];
    inventoryApi.listInventory.mockResolvedValue({ rows: units, total: 150, page: 1, pageSize: 100 });
    renderLabels();

    expect(await screen.findByRole('note')).toHaveTextContent('Showing first 1 of 150 — narrow the filter to include the rest.');
  });

  it('reads the availability/category/search filters from the URL and passes them through', async () => {
    inventoryApi.listInventory.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 });
    renderLabels('?availability=Available&category=2&search=canon');

    await screen.findByText('No units match this filter');
    expect(inventoryApi.listInventory).toHaveBeenCalledWith({
      availability: 'Available',
      category: '2',
      search: 'canon',
      page: 1,
      pageSize: 100,
    });
  });

  it('shows an explicit empty state when no units match', async () => {
    inventoryApi.listInventory.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 });
    renderLabels();

    expect(await screen.findByText('No units match this filter')).toBeInTheDocument();
  });

  it('shows an explicit error banner on a load failure', async () => {
    inventoryApi.listInventory.mockRejectedValue(new Error('boom'));
    renderLabels();

    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
