import { safeUserMessage } from "@/lib/safe-user-message";

const RETRY =
  "The M-Pesa prompt was not completed. Check your phone, then wait a minute and try again.";

/** Turn a Daraja or edge failure into something the depositor can act on. */
export function mpesaPromptFailureMessage(
  reason: string | null | undefined,
  status?: string | null,
): string {
  const text =
    typeof reason === "string" ? reason.replace(/\s+/g, " ").trim() : "";
  const lower = text.toLowerCase();

  if (lower.includes("insufficient")) {
    return "Your M-Pesa balance is too low for this amount. Top up M-Pesa or choose a smaller amount, then try again.";
  }
  if (lower.includes("cancel")) {
    return "You cancelled the M-Pesa prompt. You can send it again.";
  }
  if (
    lower.includes("cannot be reached") ||
    lower.includes("ds timeout") ||
    lower.includes("unreachable")
  ) {
    return "M-Pesa could not reach your phone. Make sure the Safaricom line is on, has network and is the SIM that receives M-Pesa (on a dual-SIM phone, set it as the active SIM), restart the phone, then try again. You can also use a different Safaricom number.";
  }
  if (lower.includes("no response")) {
    return "The prompt expired before a PIN was entered. Check your phone and try again.";
  }
  if (
    lower.includes("ussd") ||
    lower.includes("duplicated msisdn") ||
    lower.includes("existing")
  ) {
    return "This number already has an M-Pesa prompt open. Finish or cancel it, then try again.";
  }
  if (
    lower.includes("customer does not exist") ||
    lower.includes("not registered")
  ) {
    return "That number is not registered for M-Pesa. Use a Safaricom M-Pesa line.";
  }
  if (
    lower.includes("initiator") ||
    lower.includes("security credential") ||
    lower.includes("lock subscriber")
  ) {
    return "M-Pesa could not start this payment. Wait a minute and try again.";
  }
  if (
    lower.includes("error occurred while sending") ||
    lower.includes("push request") ||
    lower.includes("authorization") ||
    lower.includes("timed out")
  ) {
    return "M-Pesa did not send the prompt. Wait a minute and try again.";
  }
  if (
    lower.includes("wallet is not ready") ||
    lower.includes("wallet is still being set up")
  ) {
    return "Your wallet is still being set up. Refresh the page and try the deposit again.";
  }
  if (lower.includes("deposits are turned off")) {
    return "Deposits are turned off for this account right now.";
  }
  if (
    lower.includes("stk send failed") ||
    lower.includes("payment prompt failed") ||
    lower.includes("contact support for assistance") ||
    (lower.includes("contact support") && lower.includes("prompt"))
  ) {
    return "M-Pesa did not send the prompt. Wait a minute and try again.";
  }
  if (status === "CANCELLED") {
    return "You cancelled the M-Pesa prompt. You can send it again.";
  }
  if (
    /relation |does not exist|syntax error|password authentication|stack trace/i.test(
      text,
    )
  ) {
    return RETRY;
  }

  const safe = safeUserMessage(text, "");
  if (safe) return safe;
  return RETRY;
}

export function mpesaPromptFailureTitle(body: string): string {
  const lower = body.toLowerCase();
  if (lower.includes("cancelled")) return "Prompt cancelled";
  if (lower.includes("balance is too low")) return "M-Pesa balance";
  if (lower.includes("could not reach") || lower.includes("expired"))
    return "Check your phone";
  if (lower.includes("already has an m-pesa prompt")) return "Prompt already open";
  return "M-Pesa";
}
