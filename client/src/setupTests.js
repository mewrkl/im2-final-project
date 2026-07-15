import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';

// The rows-per-page choice persists under one app-wide key (lib/rowsPerPage.js).
// jsdom keeps localStorage for the lifetime of a whole test file, so without
// this a test that picks 50 silently changes the starting page size of every
// test after it.
afterEach(() => {
  window.localStorage.clear();
});
