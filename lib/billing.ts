export function timeTotal(seconds: number, rate: number): number {
  if (
    !Number.isFinite(seconds) ||
    seconds < 0 ||
    !Number.isInteger(rate) ||
    rate < 1 ||
    rate > 100000
  )
    throw new Error("Invalid time or rate");
  const minutes = Math.ceil(seconds / 60);
  return Math.round((minutes * rate) / 60);
}
export function splitTotal(total: number, count: number): number[] {
  if (
    !Number.isSafeInteger(total) ||
    total < 0 ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 4
  )
    throw new Error("Invalid split");
  return Array.from(
    { length: count },
    (_, i) => Math.floor(total / count) + (i < total % count ? 1 : 0),
  );
}
export function validatePaid(
  share: number,
  paid: number,
  customer: boolean,
): void {
  if (
    !Number.isSafeInteger(paid) ||
    paid < 0 ||
    paid > share ||
    (!customer && paid !== share)
  )
    throw new Error("Invalid payment");
}
export function monthBounds(month: string): [string, string] {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    throw new Error("Choose a valid month");
  const [y, m] = month.split("-").map(Number);
  if (y < 2020 || y > 2100) throw new Error("Choose a valid month");
  return [
    new Date(Date.UTC(y, m - 1, 1) - 19800000).toISOString(),
    new Date(Date.UTC(y, m, 1) - 19800000).toISOString(),
  ];
}
export const money = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);
export function csvCell(value: unknown): string {
  let text = String(value ?? "");
  if (/^[\s]*[=+@-]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
