// Single source of every DB ENUM value (ADR-0004). Byte-exact match with
// db/schema.sql column definitions. Server-side validation (shared/validate.js
// callers) and the client's dropdowns (via GET /api/enums) both derive from
// this object — never hard-code an enum value anywhere else.

const raw = {
  availability: ['Available', 'Rented Out', 'Under Maintenance', 'Retired'],
  staffRole: ['Staff', 'Administrator'],
  rentalStatus: ['Reserved', 'Active', 'Returned', 'Overdue', 'Cancelled'],
  returnCondition: ['Good', 'Damaged', 'Lost'],
  depositStatus: ['Held', 'Full Refund', 'Partial Refund', 'Forfeited'],
  depositMethod: ['Cash', 'GCash'],
  damageSeverity: ['Minor', 'Moderate', 'Severe', 'Total Loss'],
  maintenanceType: ['Preventive', 'Corrective', 'Cleaning', 'Calibration'],
  maintenanceStatus: ['Scheduled', 'In Progress', 'Completed'],
  penaltyStatus: ['Pending', 'Resolved', 'Waived'],
  penaltyResolutionMethod: ['Deposit Deduction', 'Separate Payment'],
};

// Deep-freeze: the top-level object AND every array value.
for (const key of Object.keys(raw)) {
  Object.freeze(raw[key]);
}
export const ENUMS = Object.freeze(raw);

export default ENUMS;
