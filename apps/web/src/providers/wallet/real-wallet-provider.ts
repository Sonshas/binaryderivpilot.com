import {
  REAL_ACCOUNT_ID,
  REAL_UNAVAILABLE_PAYMENTS,
  REAL_UNAVAILABLE_WITHDRAWALS,
  REAL_USER_ID,
  REAL_WALLET_ID,
} from "@/domain/account";
import { abortSignalAfter, raceWithTimeout } from "@/lib/abort-timeout";
import { loadDemoSession } from "@/lib/demo-session";
import { nowIso } from "@/lib/ids";
import { loadRealBook, localBooksActive } from "@/lib/real-books";
import { reportBackendIssue } from "@/services/system-issues";
import {
  getSupabase,
  isSupabaseConfigured,
  freshAccessToken,
  peekStoredAuthUser,
  supabaseApiAuth,
} from "@/lib/supabase";
import { REAL_INTEGRATION } from "@/providers/config";
import { notConnected, okReal } from "@/providers/results";
import type {
  AccountMode,
  Deposit,
  Transaction,
  TransactionStatus,
  TransactionType,
  Wallet,
  Withdrawal,
} from "@/types";
import type { WalletProvider } from "@/providers/wallet/demo-wallet-provider";
import { realAccountShort } from "@/lib/branding";

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function localRealEmail(): string {
  return loadDemoSession()?.email?.trim().toLowerCase() ?? "";
}

function transactionsFromLocal(email: string): Transaction[] {
  const book = loadRealBook(email);
  const userId = loadDemoSession()?.userId ?? REAL_USER_ID;
  return book.transactions.map((row) => ({
    id: row.id,
    userId,
    accountId: REAL_ACCOUNT_ID,
    accountMode: "real" as const,
    walletId: `wallet_real_${email}`,
    type: row.type,
    amount: row.amount,
    currency: "USD",
    status: row.status,
    reference: row.reference,
    note: row.note,
    isSimulated: false,
    createdAt: row.createdAt,
    updatedAt: row.createdAt,
  }));
}

function walletFromLocal(email: string): Wallet {
  const book = loadRealBook(email);
  const stamp = nowIso();
  const available = book.available;
  const locked = book.locked;
  return {
    id: `wallet_real_${email}`,
    userId: loadDemoSession()?.userId ?? REAL_USER_ID,
    accountId: REAL_ACCOUNT_ID,
    accountMode: "real",
    kind: "real",
    currency: "USD",
    balance: Math.round((available + locked) * 100) / 100,
    availableBalance: available,
    lockedBalance: locked,
    status: "ready",
    isSimulated: false,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

function emptyRealWallet(overrides?: Partial<Wallet>): Wallet {
  const stamp = nowIso();
  return {
    id: REAL_WALLET_ID,
    userId: REAL_USER_ID,
    accountId: REAL_ACCOUNT_ID,
    accountMode: "real",
    kind: "real",
    currency: "USD",
    balance: null,
    availableBalance: null,
    lockedBalance: null,
    status: "not_connected",
    isSimulated: false,
    createdAt: stamp,
    updatedAt: stamp,
    ...overrides,
  };
}

/** PostgREST may send booleans as real booleans. The string "false" must stay false. */
function simulatedFlag(value: unknown): boolean {
  return value === true || value === "true" || value === "t" || value === "1";
}

function mapWallet(row: WalletRow): Wallet {
  return {
    id: row.id,
    userId: row.user_id,
    accountId: row.account_id,
    accountMode: "real",
    kind: "real",
    currency: row.currency || "USD",
    balance: num(row.balance),
    availableBalance: num(row.available_balance),
    lockedBalance: num(row.locked_balance),
    status:
      row.status === "ready" || row.status === "empty"
        ? (row.status as "ready" | "empty")
        : "ready",
    isSimulated: simulatedFlag(row.is_simulated),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * One wallet row. Do not share the Auth lock or the 2.5s Data API abort:
 * a slow session or users-row read was cancelling this and the balance stayed blank.
 */
const WALLET_READ_TIMEOUT_MS = 8_000;

const WALLET_COLUMNS =
  "id,user_id,account_id,account_mode,currency,balance,available_balance,locked_balance,status,is_simulated,created_at,updated_at";

type WalletRow = {
  id: string;
  user_id: string;
  account_id: string;
  account_mode: string;
  currency: string;
  balance: number | string;
  available_balance: number | string;
  locked_balance: number | string;
  status: string;
  is_simulated: boolean | string;
  created_at: string;
  updated_at: string;
};

type MoneyActivity = {
  wallet?: WalletRow | null;
  deposits?: Record<string, unknown>[];
  withdrawals?: Record<string, unknown>[];
  transactions?: Record<string, unknown>[];
};

let walletRowCache: {
  userId: string;
  at: number;
  data: WalletRow | null;
} | null = null;

let activityFlight: {
  userId: string;
  promise: Promise<MoneyActivity | null>;
} | null = null;

function loadMoneyActivity(
  client: NonNullable<ReturnType<typeof getSupabase>>,
  userId: string,
): Promise<MoneyActivity | null> {
  if (activityFlight?.userId === userId) return activityFlight.promise;
  const promise = (async () => {
    try {
      const invoked = await raceWithTimeout(
        client.functions.invoke<MoneyActivity>("real-wallet", { method: "GET" }),
        WALLET_READ_TIMEOUT_MS,
        "Wallet read timed out",
      );
      if (
        invoked.error ||
        !invoked.data ||
        !Object.prototype.hasOwnProperty.call(invoked.data, "wallet")
      ) {
        return null;
      }
      if (invoked.data.wallet) {
        walletRowCache = {
          userId,
          at: Date.now(),
          data: invoked.data.wallet,
        };
      }
      return invoked.data;
    } catch {
      return null;
    }
  })();
  activityFlight = { userId, promise };
  return promise.finally(() => {
    if (activityFlight?.promise === promise) activityFlight = null;
  });
}

async function storedAuth(): Promise<{ url: string; headers: Record<string, string> } | null> {
  const api = supabaseApiAuth();
  const token = await freshAccessToken();
  if (!api || !token) return null;
  return {
    url: api.url.replace(/\/$/, ""),
    headers: {
      apikey: api.key,
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
  };
}

/**
 * The signed-in user's real wallet.
 * `null` means the read succeeded and there is no row.
 * `undefined` means the read did not finish — do not treat that as a zero balance.
 */
async function fetchOwnRealWallet(
  userId: string,
): Promise<WalletRow | null | undefined> {
  const auth = await storedAuth();
  if (!auth) return undefined;
  try {
    const response = await fetch(
      `${auth.url}/rest/v1/wallets?select=${WALLET_COLUMNS}&user_id=eq.${encodeURIComponent(userId)}&account_mode=eq.real&is_simulated=eq.false&limit=1`,
      { headers: auth.headers, signal: AbortSignal.timeout(WALLET_READ_TIMEOUT_MS) },
    );
    if (!response.ok) return undefined;
    const rows = (await response.json()) as unknown;
    if (!Array.isArray(rows)) return undefined;
    return (rows[0] as WalletRow | undefined) ?? null;
  } catch {
    return undefined;
  }
}

async function fetchWalletFromFunction(
  userId: string,
): Promise<WalletRow | null | undefined> {
  const auth = await storedAuth();
  if (!auth) return undefined;
  try {
    const response = await fetch(`${auth.url}/functions/v1/real-wallet`, {
      method: "GET",
      headers: auth.headers,
      signal: AbortSignal.timeout(WALLET_READ_TIMEOUT_MS),
    });
    if (!response.ok) return undefined;
    const body = (await response.json()) as MoneyActivity;
    if (!body || !Object.prototype.hasOwnProperty.call(body, "wallet")) return undefined;
    const wallet = body.wallet ?? null;
    if (wallet && wallet.user_id !== userId) return undefined;
    return wallet;
  } catch {
    return undefined;
  }
}

function cachedRealRow(userId: string): WalletRow | null {
  if (
    walletRowCache &&
    walletRowCache.userId === userId &&
    walletRowCache.data &&
    !simulatedFlag(walletRowCache.data.is_simulated) &&
    Date.now() - walletRowCache.at < 5 * 60_000
  ) {
    return walletRowCache.data;
  }
  return null;
}

async function readRealWalletRow(userId: string): Promise<{
  data: WalletRow | null;
  error: { message?: string } | null;
}> {
  let own = await fetchOwnRealWallet(userId);
  if (own === undefined) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    own = await fetchOwnRealWallet(userId);
  }
  if (own !== undefined) {
    if (own) walletRowCache = { userId, at: Date.now(), data: own };
    return { data: own, error: null };
  }
  const viaFunction = await fetchWalletFromFunction(userId);
  if (viaFunction) {
    walletRowCache = { userId, at: Date.now(), data: viaFunction };
    return { data: viaFunction, error: null };
  }
  const cached = cachedRealRow(userId);
  if (cached) return { data: cached, error: null };
  if (viaFunction === null) return { data: null, error: null };
  return { data: null, error: { message: "Wallet read failed" } };
}

function mapTxStatus(status: string): TransactionStatus {
  const allowed: TransactionStatus[] = [
    "PENDING",
    "PROCESSING",
    "COMPLETED",
    "FAILED",
    "CANCELLED",
  ];
  if ((allowed as string[]).includes(status))
    return status as TransactionStatus;
  return "PENDING";
}

let ownMoneyFlight: {
  userId: string;
  promise: Promise<MoneyActivity | null>;
} | null = null;

/** The signed-in user's deposits, withdrawals, and transactions. Skips Auth getSession. */
function loadOwnMoney(userId: string): Promise<MoneyActivity | null> {
  if (ownMoneyFlight?.userId === userId) return ownMoneyFlight.promise;
  const promise = (async () => {
    const api = supabaseApiAuth();
    const token = await freshAccessToken();
    if (!api || !token) return null;
    const headers = {
      apikey: api.key,
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    };
    const scope = `user_id=eq.${encodeURIComponent(userId)}&account_mode=eq.real&is_simulated=eq.false`;
    const table = async (name: string, select: string) => {
      const response = await fetch(
        `${api.url}/rest/v1/${name}?select=${select}&${scope}&order=created_at.desc&limit=100`,
        { headers, signal: AbortSignal.timeout(8_000) },
      );
      if (!response.ok) throw new Error(String(response.status));
      const rows = (await response.json()) as unknown;
      if (!Array.isArray(rows)) throw new Error("shape");
      return rows as Record<string, unknown>[];
    };
    try {
      const [deposits, withdrawals, transactions] = await Promise.all([
        table(
          "deposits",
          "id,user_id,account_id,account_mode,wallet_id,amount,currency,method,status,provider,details,is_simulated,created_at,updated_at",
        ),
        table(
          "withdrawals",
          "id,user_id,account_id,account_mode,wallet_id,amount,currency,destination,status,is_simulated,created_at,updated_at,provider,reference,amount_kes,fee_kes,net_kes,msisdn,mpesa_receipt,failure_reason,processing_at,completed_at,failed_at",
        ),
        table(
          "transactions",
          "id,user_id,account_id,account_mode,wallet_id,type,amount,currency,status,reference,note,is_simulated,created_at,updated_at",
        ),
      ]);
      return { deposits, withdrawals, transactions };
    } catch {
      return null;
    }
  })();
  ownMoneyFlight = { userId, promise };
  return promise.finally(() => {
    if (ownMoneyFlight?.promise === promise) ownMoneyFlight = null;
  });
}

function mapTxType(type: string): TransactionType {
  const allowed: TransactionType[] = [
    "deposit",
    "withdrawal",
    "trade_stake",
    "trade_payout",
    "trade_refund",
    "adjustment",
    "service_charge",
  ];
  if ((allowed as string[]).includes(type)) return type as TransactionType;
  return "adjustment";
}

export const realWalletProvider: WalletProvider = {
  id: "real-backend",

  async getBalance(kind: AccountMode) {
    return this.getWallet(kind);
  },

  async getWallet(_kind: AccountMode) {
    if (!REAL_INTEGRATION.backendConfigured || !isSupabaseConfigured) {
      return notConnected(
        emptyRealWallet(),
        `${realAccountShort()} wallet is temporarily unavailable. Please try again shortly.`,
        "NOT_CONNECTED",
      );
    }

    const userId = peekStoredAuthUser()?.id ?? null;
    if (!userId) {
      const email = localRealEmail();
      if (email)
        return okReal(
          walletFromLocal(email),
          `${realAccountShort()} wallet loaded.`,
        );
      return notConnected(
        emptyRealWallet(),
        `Sign in to load your ${realAccountShort()} wallet.`,
        "NOT_CONNECTED",
      );
    }

    const { data, error } = await readRealWalletRow(userId);

    if (error) {
      reportBackendIssue("wallet", "wallets.read", error);
      return notConnected(
        emptyRealWallet(),
        `${realAccountShort()} wallet could not be loaded. Please try again later.`,
        "NOT_CONNECTED",
      );
    }
    if (!data) {
      return notConnected(
        emptyRealWallet({ userId, status: "empty" }),
        `${realAccountShort()} wallet is still being prepared. Please try again in a moment.`,
        "NOT_CONNECTED",
      );
    }
    if (simulatedFlag(data.is_simulated)) {
      return notConnected(
        emptyRealWallet({ userId }),
        `${realAccountShort()} wallet is temporarily unavailable.`,
        "NOT_CONNECTED",
      );
    }

    const wallet = mapWallet(data);
    return okReal(wallet, `${realAccountShort()} wallet loaded.`);
  },

  async getWallets() {
    const result = await this.getWallet("real");
    return {
      ...result,
      data: [result.data],
    };
  },

  async getTransactions(_kind: AccountMode) {
    return this.listTransactions("real");
  },

  async listTransactions(_kind: AccountMode) {
    if (!REAL_INTEGRATION.backendConfigured || !isSupabaseConfigured) {
      return notConnected(
        [],
        `${realAccountShort()} activity is temporarily unavailable. Please try again shortly.`,
      );
    }
    const client = getSupabase()!;
    const userId = peekStoredAuthUser()?.id ?? "";
    if (!userId) {
      const email = localRealEmail();
      if (email && localBooksActive())
        return okReal(
          transactionsFromLocal(email),
          `${realAccountShort()} transactions loaded.`,
        );
      return notConnected(
        [],
        `Sign in to load ${realAccountShort()} transactions.`,
      );
    }

    const own = await loadOwnMoney(userId);
    const activity = own?.transactions ? own : await loadMoneyActivity(client, userId);
    if (activity?.transactions) {
      const rows: Transaction[] = activity.transactions.map((row) => ({
        id: String(row.id),
        userId: String(row.user_id),
        accountId: String(row.account_id),
        accountMode: "real" as const,
        walletId: String(row.wallet_id),
        type: mapTxType(String(row.type ?? "")),
        amount: num(row.amount),
        currency: String(row.currency ?? "USD"),
        status: mapTxStatus(String(row.status ?? "")),
        reference: (row.reference as string | null) ?? null,
        note: (row.note as string | null) ?? null,
        isSimulated: false,
        createdAt: String(row.created_at ?? ""),
        updatedAt: String(row.updated_at ?? ""),
      }));
      return okReal(
        rows,
        rows.length
          ? `${realAccountShort()} transactions loaded.`
          : `No ${realAccountShort()} transactions yet.`,
      );
    }

    const { data, error } = await client
      .from("transactions")
      .select(
        "id, user_id, account_id, account_mode, wallet_id, type, amount, currency, status, reference, note, is_simulated, created_at, updated_at",
      )
      .eq("user_id", userId)
      .eq("account_mode", "real")
      .eq("is_simulated", false)
      .order("created_at", { ascending: false })
      .abortSignal(abortSignalAfter(3_000));

    if (error) {
      reportBackendIssue("wallet", "transactions.read", error);
      return notConnected(
        [],
        `${realAccountShort()} transactions read failed. Please try again later.`,
      );
    }

    const rows: Transaction[] = (data ?? []).map((row) => ({
      id: row.id,
      userId: row.user_id,
      accountId: row.account_id,
      accountMode: "real" as const,
      walletId: row.wallet_id,
      type: mapTxType(row.type),
      amount: num(row.amount),
      currency: row.currency,
      status: mapTxStatus(row.status),
      reference: row.reference,
      note: row.note,
      isSimulated: false,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));

    return okReal(
      rows,
      rows.length
        ? `${realAccountShort()} transactions loaded.`
        : `No ${realAccountShort()} transactions yet.`,
    );
  },

  async listDeposits() {
    if (!REAL_INTEGRATION.backendConfigured || !isSupabaseConfigured) {
      return notConnected(
        [],
        `${realAccountShort()} deposits are temporarily unavailable. Please try again shortly.`,
      );
    }
    const client = getSupabase()!;
    const userId = peekStoredAuthUser()?.id ?? "";
    if (!userId) {
      return notConnected(
        [],
        `Sign in to load ${realAccountShort()} deposits.`,
      );
    }

    const own = await loadOwnMoney(userId);
    const activity = own?.deposits ? own : await loadMoneyActivity(client, userId);
    if (activity?.deposits) {
      const rows: Deposit[] = activity.deposits.map((row) => {
        const details = (
          row.details && typeof row.details === "object" && !Array.isArray(row.details)
            ? row.details
            : {}
        ) as Record<string, unknown>;
        return {
          id: String(row.id),
          userId: String(row.user_id),
          accountId: String(row.account_id),
          accountMode: "real" as const,
          walletId: String(row.wallet_id),
          amount: num(row.amount),
          currency: String(row.currency ?? "USD"),
          method: String(row.method ?? ""),
          status: mapTxStatus(String(row.status ?? "")),
          isSimulated: false,
          walletKind: "real" as const,
          provider: (row.provider as string | null) ?? null,
          reference: typeof details.reference === "string" ? details.reference : null,
          amountKes: details.amount_kes != null ? num(details.amount_kes) : null,
          failureReason:
            typeof details.failure_reason === "string" ? details.failure_reason : null,
          createdAt: String(row.created_at ?? ""),
          updatedAt: String(row.updated_at ?? ""),
        };
      });
      return okReal(
        rows,
        rows.length
          ? `${realAccountShort()} deposits loaded.`
          : `No ${realAccountShort()} deposits yet.`,
      );
    }

    let data: { details?: unknown; id: string; user_id: string; account_id: string; wallet_id: string; amount: unknown; currency: string; method: string; status: string; provider?: string | null; created_at?: string; updated_at?: string }[] | null = null
    let error: { message?: string } | null = null
    try {
      const result = await raceWithTimeout(
        Promise.resolve(
          client
            .from("deposits")
            .select(
              "id, user_id, account_id, account_mode, wallet_id, amount, currency, method, status, provider, details, is_simulated, created_at, updated_at",
            )
            .eq("user_id", userId)
            .eq("account_mode", "real")
            .eq("is_simulated", false)
            .order("created_at", { ascending: false })
            .abortSignal(abortSignalAfter(3_000)),
        ),
        3_000,
        "Deposits read timed out",
      )
      data = result.data
      error = result.error
    } catch (err) {
      reportBackendIssue("wallet", "deposits.read", err)
      return notConnected(
        [],
        `${realAccountShort()} deposits read failed. Please try again later.`,
      )
    }

    if (error) {
      reportBackendIssue("wallet", "deposits.read", error);
      return notConnected(
        [],
        `${realAccountShort()} deposits read failed. Please try again later.`,
      );
    }

    const rows: Deposit[] = (data ?? []).map((row) => {
      const details = (
        row.details &&
        typeof row.details === "object" &&
        !Array.isArray(row.details)
          ? row.details
          : {}
      ) as Record<string, unknown>;
      return {
        id: row.id,
        userId: row.user_id,
        accountId: row.account_id,
        accountMode: "real" as const,
        walletId: row.wallet_id,
        amount: num(row.amount),
        currency: row.currency,
        method: row.method,
        status: mapTxStatus(row.status),
        isSimulated: false,
        walletKind: "real" as const,
        provider: row.provider,
        reference:
          typeof details.reference === "string" ? details.reference : null,
        amountKes: details.amount_kes != null ? num(details.amount_kes) : null,
        failureReason:
          typeof details.failure_reason === "string"
            ? details.failure_reason
            : null,
        createdAt: row.created_at ?? "",
        updatedAt: row.updated_at ?? "",
      };
    });

    return okReal(
      rows,
      rows.length
        ? `${realAccountShort()} deposits loaded.`
        : `No ${realAccountShort()} deposits yet.`,
    );
  },

  async listWithdrawals() {
    if (!REAL_INTEGRATION.backendConfigured || !isSupabaseConfigured) {
      return notConnected(
        [],
        `${realAccountShort()} withdrawals are temporarily unavailable. Please try again shortly.`,
      );
    }
    const client = getSupabase()!;
    const userId = peekStoredAuthUser()?.id ?? "";
    if (!userId) {
      return notConnected(
        [],
        `Sign in to load ${realAccountShort()} withdrawals.`,
      );
    }

    const own = await loadOwnMoney(userId);
    const activity = own?.withdrawals ? own : await loadMoneyActivity(client, userId);
    if (activity?.withdrawals) {
      const rows: Withdrawal[] = activity.withdrawals.map((row) => ({
        id: String(row.id),
        userId: String(row.user_id),
        accountId: String(row.account_id),
        accountMode: "real" as const,
        walletId: String(row.wallet_id),
        amount: num(row.amount),
        currency: String(row.currency ?? "USD"),
        destination: String(row.destination ?? ""),
        status: mapTxStatus(String(row.status ?? "")),
        isSimulated: false,
        walletKind: "real" as const,
        createdAt: String(row.created_at ?? ""),
        updatedAt: String(row.updated_at ?? ""),
        provider: (row.provider as string | null) ?? null,
        reference: (row.reference as string | null) ?? null,
        amountKes: row.amount_kes == null ? null : num(row.amount_kes),
        feeKes: num(row.fee_kes),
        netKes: row.net_kes == null ? null : num(row.net_kes),
        msisdn: (row.msisdn as string | null) ?? null,
        receipt: (row.mpesa_receipt as string | null) ?? null,
        failureReason: (row.failure_reason as string | null) ?? null,
        processingAt: (row.processing_at as string | null) ?? null,
        completedAt: (row.completed_at as string | null) ?? null,
        failedAt: (row.failed_at as string | null) ?? null,
      }));
      return okReal(
        rows,
        rows.length
          ? `${realAccountShort()} withdrawals loaded.`
          : `No ${realAccountShort()} withdrawals yet.`,
      );
    }

    const { data, error } = await client
      .from("withdrawals")
      .select(
        "id, user_id, account_id, account_mode, wallet_id, amount, currency, destination, status, is_simulated, created_at, updated_at, provider, reference, amount_kes, fee_kes, net_kes, msisdn, mpesa_receipt, failure_reason, processing_at, completed_at, failed_at",
      )
      .eq("user_id", userId)
      .eq("account_mode", "real")
      .eq("is_simulated", false)
      .order("created_at", { ascending: false })
      .abortSignal(abortSignalAfter(3_000));

    if (error) {
      reportBackendIssue("wallet", "withdrawals.read", error);
      return notConnected(
        [],
        `${realAccountShort()} withdrawals read failed. Please try again later.`,
      );
    }

    const rows: Withdrawal[] = (data ?? []).map((row) => ({
      id: row.id,
      userId: row.user_id,
      accountId: row.account_id,
      accountMode: "real" as const,
      walletId: row.wallet_id,
      amount: num(row.amount),
      currency: row.currency,
      destination: row.destination,
      status: mapTxStatus(row.status),
      isSimulated: false,
      walletKind: "real" as const,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      provider: row.provider,
      reference: row.reference,
      amountKes: row.amount_kes == null ? null : num(row.amount_kes),
      feeKes: num(row.fee_kes),
      netKes: row.net_kes == null ? null : num(row.net_kes),
      msisdn: row.msisdn,
      receipt: row.mpesa_receipt,
      failureReason: row.failure_reason,
      processingAt: row.processing_at,
      completedAt: row.completed_at,
      failedAt: row.failed_at,
    }));

    return okReal(
      rows,
      rows.length
        ? `${realAccountShort()} withdrawals loaded.`
        : `No ${realAccountShort()} withdrawals yet.`,
    );
  },

  async createDeposit(input) {
    return this.requestDeposit(input);
  },

  async createWithdrawal(input) {
    return this.requestWithdrawal(input);
  },

  async requestDeposit(_input) {
    return notConnected(
      null,
      REAL_UNAVAILABLE_PAYMENTS,
      "REAL_PAYMENTS_UNAVAILABLE",
    );
  },

  async requestWithdrawal(_input) {
    return notConnected(
      null,
      REAL_UNAVAILABLE_WITHDRAWALS,
      "REAL_PAYMENTS_UNAVAILABLE",
    );
  },
};
