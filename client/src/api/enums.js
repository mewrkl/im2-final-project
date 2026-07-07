import { apiFetch } from './client.js';

export function getEnums() {
  return apiFetch('/enums');
}
