/** User-facing copy when Daraja rejects the push itself (before a phone prompt exists). */
export function stkInitiationMessage(reason: string | null | undefined): string {
  const text = (reason ?? "").replace(/\s+/g, " ").trim();
  const lower = text.toLowerCase();
  if (lower.includes("authorization")) {
    return "M-Pesa could not authorize this payment. Wait a minute and try again.";
  }
  if (lower.includes("timed out")) {
    return "M-Pesa did not respond in time. Wait a minute and try again.";
  }
  if (
    !text ||
    lower.includes("stk push rejected") ||
    lower.includes("contact support") ||
    lower.includes("stk send failed")
  ) {
    return "M-Pesa did not send the prompt. Wait a minute and try again.";
  }
  return text.slice(0, 180);
}
