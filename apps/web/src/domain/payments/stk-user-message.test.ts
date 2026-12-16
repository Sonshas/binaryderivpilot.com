import { describe, expect, it } from "vitest";
import {
  mpesaPromptFailureMessage,
  mpesaPromptFailureTitle,
} from "./stk-user-message";

describe("mpesaPromptFailureMessage", () => {
  it("explains the outcomes Safaricom returned today", () => {
    expect(
      mpesaPromptFailureMessage("The balance is insufficient for the transaction."),
    ).toMatch(/balance is too low/);
    expect(mpesaPromptFailureMessage("Request Cancelled by user.")).toMatch(
      /cancelled/,
    );
    expect(
      mpesaPromptFailureMessage("DS timeout user cannot be reached."),
    ).toMatch(/could not reach your phone/);
    expect(mpesaPromptFailureMessage("No response from user.")).toMatch(
      /expired before a PIN/,
    );
    expect(
      mpesaPromptFailureMessage(
        "Duplicated MSISDN. MSISDN has an existing USSD Session",
      ),
    ).toMatch(/already has an M-Pesa prompt/);
  });

  it("replaces the generic support catch-all", () => {
    expect(
      mpesaPromptFailureMessage(
        "Payment prompt failed. Contact support for assistance.",
      ),
    ).toBe("M-Pesa did not send the prompt. Wait a minute and try again.");
    expect(
      mpesaPromptFailureMessage("STK send failed, contact support for assistance"),
    ).toBe("M-Pesa did not send the prompt. Wait a minute and try again.");
  });

  it("keeps specific limits and hides technical dumps", () => {
    expect(
      mpesaPromptFailureMessage(
        "You can only receive two payment prompts per minute. Please wait and try again.",
      ),
    ).toMatch(/two payment prompts/);
    expect(
      mpesaPromptFailureMessage(
        "Deposits are turned off for this account. Contact support.",
      ),
    ).toMatch(/turned off for this account/);
    expect(
      mpesaPromptFailureMessage(
        "Your Real wallet is not ready yet. Please contact support.",
      ),
    ).toMatch(/still being set up/);
    expect(
      mpesaPromptFailureMessage('relation "public.wallets" does not exist'),
    ).toMatch(/not completed/);
    expect(mpesaPromptFailureMessage(null, "CANCELLED")).toMatch(/cancelled/);
  });

  it("titles the message for the alert", () => {
    const body = mpesaPromptFailureMessage("Request Cancelled by user.");
    expect(mpesaPromptFailureTitle(body)).toBe("Prompt cancelled");
  });
});
