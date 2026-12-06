// Document expiry alerts (spec §5.3, confirmed 30 days on 6 Dec 2026).
// States: 31+ days Normal; 30–8 Expiring Soon; 7–1 Urgent; 0 Expires Today;
// past expiry Expired. Alerts stay visible until the document is replaced
// or its expiry date is updated. In-ERP only.
export const EXPIRY_ALERT_DAYS = 30;

export type ExpiryState = "Normal" | "Expiring Soon" | "Urgent" | "Expires Today" | "Expired";

export function expiryState(expiryIso: string, today = new Date()): ExpiryState {
  const expiry = new Date(expiryIso);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const startOfExpiry = new Date(expiry.getFullYear(), expiry.getMonth(), expiry.getDate());
  const days = Math.round((startOfExpiry.getTime() - startOfToday.getTime()) / 86400000);
  if (days < 0) return "Expired";
  if (days === 0) return "Expires Today";
  if (days <= 7) return "Urgent";
  if (days <= EXPIRY_ALERT_DAYS) return "Expiring Soon";
  return "Normal";
}

export function daysToExpiry(expiryIso: string, today = new Date()): number {
  const expiry = new Date(expiryIso);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const startOfExpiry = new Date(expiry.getFullYear(), expiry.getMonth(), expiry.getDate());
  return Math.round((startOfExpiry.getTime() - startOfToday.getTime()) / 86400000);
}
