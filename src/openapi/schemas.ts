import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

extendZodWithOpenApi(z);

const firstValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value[0];
  return value;
};

const queryString = (description?: string) =>
  z.preprocess(
    firstValue,
    z
      .string()
      .trim()
      .openapi({ description })
  );

const optionalQueryString = (description?: string) =>
  z.preprocess(
    (value) => {
      const raw = firstValue(value);
      if (raw === undefined || raw === null || raw === "") return undefined;
      return raw;
    },
    z
      .string()
      .trim()
      .optional()
      .openapi({ description })
  );

const optionalQueryDateTime = (description?: string) =>
  z.preprocess(
    (value) => {
      const raw = firstValue(value);
      if (raw === undefined || raw === null || raw === "") return undefined;
      return raw;
    },
    z
      .string()
      .datetime({ offset: true, message: "Invalid date" })
      .transform((value) => new Date(value))
      .optional()
      .openapi({ description })
  );

const optionalQueryInt = (options: { min?: number; max?: number; description?: string } = {}) =>
  z.preprocess(
    (value) => {
      const raw = firstValue(value);
      if (raw === undefined || raw === null || raw === "") return undefined;
      return raw;
    },
    z
      .coerce
      .number()
      .int()
      .refine((value) => options.min === undefined || value >= options.min, {
        message: options.min === undefined ? "Invalid integer" : `Must be >= ${options.min}`,
      })
      .refine((value) => options.max === undefined || value <= options.max, {
        message: options.max === undefined ? "Invalid integer" : `Must be <= ${options.max}`,
      })
      .optional()
      .openapi({ description: options.description })
  );

const queryIntWithDefault = (defaultValue: number, options: { min?: number; max?: number; description?: string } = {}) =>
  z.preprocess(
    (value) => {
      const raw = firstValue(value);
      if (raw === undefined || raw === null || raw === "") return defaultValue;
      return raw;
    },
    z
      .coerce
      .number()
      .int()
      .refine((value) => options.min === undefined || value >= options.min, {
        message: options.min === undefined ? "Invalid integer" : `Must be >= ${options.min}`,
      })
      .refine((value) => options.max === undefined || value <= options.max, {
        message: options.max === undefined ? "Invalid integer" : `Must be <= ${options.max}`,
      })
      .default(defaultValue)
      .openapi({ description: options.description })
  );

const optionalQueryBool = (description?: string) =>
  z.preprocess(
    (value) => {
      const raw = firstValue(value);
      if (raw === undefined || raw === null || raw === "") return undefined;
      if (raw === "true" || raw === "1") return true;
      if (raw === "false" || raw === "0") return false;
      return raw;
    },
    z.boolean().optional().openapi({ description })
  );

const optionalCommaList = (items: z.ZodTypeAny, description?: string) =>
  z.preprocess(
    (value) => {
      const raw = firstValue(value);
      if (raw === undefined || raw === null || raw === "") return undefined;
      if (typeof raw !== "string") return raw;
      return raw.split(",").map((part) => part.trim()).filter(Boolean);
    },
    z.array(items).optional().openapi({ description })
  );

const contractAddressSchema = z
  .string()
  .regex(/^C[A-Z2-7]{55}$/, 'Invalid token address: Must be a 56-character Stellar contract address starting with "C"')
  .openapi({ example: "CB64D3G7SM2RTH6ISYIG4P2IYYD6J2OFR6B" });

const stellarAddressSchema = z
  .string()
  .min(1)
  .openapi({ example: "GABCDEFGHIJKLMNOPQRSTUVWXYZ" });

const isoDateTimeSchema = z
  .string()
  .datetime({ offset: true })
  .openapi({ example: "2025-01-01T00:00:00Z" });

export const eventTypeEnum = z.enum(["transfer", "mint", "burn", "clawback"]);
const eventTypeQuerySchema = z.preprocess(
  (value) => {
    const raw = firstValue(value);
    if (raw === undefined || raw === null || raw === "") return undefined;
    if (typeof raw !== "string") return raw;
    return raw.split(",").map((part) => part.trim()).filter(Boolean);
  },
  z.array(z.string()).superRefine((items, ctx) => {
    const invalid = items.filter((item) => !["transfer", "mint", "burn", "clawback"].includes(item));
    if (invalid.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Invalid eventType: "${invalid.join('", "')}". Valid values: transfer, mint, burn, clawback.`,
      });
    }
  }).optional()
);

/**
 * The network selector accepted by every read route (#163).
 *
 * Optional: omitting it means the deployment's configured network. Invalid or
 * un-enabled values are rejected by the network middleware before a handler
 * runs, so this exists to document and type the parameter, not to validate it.
 */
export const networkQuerySchema = z.preprocess(
  (value) => {
    const raw = firstValue(value);
    if (raw === undefined || raw === null || raw === "") return undefined;
    if (typeof raw !== "string") return raw;
    return raw.trim().toLowerCase();
  },
  z
    .enum(["testnet", "mainnet"])
    .optional()
    .openapi({
      description:
        "Network to read from. Defaults to the deployment's configured network. " +
        "May also be sent as the X-Network header; the query parameter wins.",
      example: "mainnet",
    })
);

const withNetwork = { network: networkQuerySchema };

export {
  pushMessageSchema,
  pushTokenRegistrationSchema,
  type PushTokenRegistrationInput,
} from "../push/schemas";

export const errorResponseSchema = z.object({
  error: z.string().openapi({ description: "Human-readable message, for display." }),
  code: z.string().openapi({
    description:
      "Stable machine-readable code to branch on. Wraith codes are a closed, " +
      "documented set; a client must default on any value it does not recognise.",
    example: "invalid_request",
  }),
});

export const booleanOkResponseSchema = z.object({
  ok: z.literal(true),
});

export const healthzResponseSchema = z.object({
  ok: z.literal(true),
  uptime: z.number(),
});

const readyzChecksSchema = z.object({
  db: z.boolean(),
  rpc: z.boolean(),
  indexerCaughtUp: z.boolean(),
});

export const readyzResponseSchema = z.object({
  ok: z.boolean(),
  /** The network the top-level fields describe. */
  network: z.enum(["testnet", "mainnet"]).optional(),
  checks: readyzChecksSchema,
  /** One entry per enabled network, so one chain can be behind while another is fine. */
  networks: z
    .record(
      z.string(),
      z.object({
        checks: readyzChecksSchema,
        lastIndexedLedger: z.number().int().nullable(),
        latestLedger: z.number().int().nullable(),
        lagLedgers: z.number().int().nullable(),
      })
    )
    .optional(),
});

const dependencyStatusSchema = z.object({
  name: z.string(),
  status: z.enum(["ok", "degraded", "down", "unknown"]),
  lastCheckedAt: z.string().datetime({ offset: true }).nullable(),
  lastOkAt: z.string().datetime({ offset: true }).nullable(),
  latencyMs: z.number().int().nullable(),
  detail: z.string().nullable(),
});

export const statusResponseSchema = z.object({
  lastIndexedLedger: z.number().int().nullable(),
  latestLedger: z.number().int().nullable(),
  lagLedgers: z.number().int().nullable(),
  startedAt: z.string().datetime({ offset: true }).optional(),
  uptimeSeconds: z.number().int().optional(),
  totalIndexed: z.number().int().optional(),
  networks: z.record(
    z.string(),
    z.object({
      lastIndexedLedger: z.number().int().nullable(),
      latestLedger: z.number().int().nullable(),
      lagLedgers: z.number().int().nullable(),
      running: z.boolean(),
      state: z.enum(["running", "never_started", "stalled"]).optional(),
      reason: z.string().optional(),
    }).passthrough()
  ).optional(),
  status: z.enum(["healthy", "degraded"]),
  indexing: z.object({
    state: z.enum(["running", "never_started", "stalled"]),
    notRunning: z.array(z.object({
      network: z.string(),
      state: z.enum(["never_started", "stalled"]),
    })),
  }).optional(),
  dependencies: z.array(dependencyStatusSchema),
}).passthrough();


export const transferSchema = z.object({
  id: z.number().int(),
  contractId: contractAddressSchema,
  eventType: eventTypeEnum,
  fromAddress: stellarAddressSchema.nullable(),
  toAddress: stellarAddressSchema.nullable(),
  amount: z.string(),
  displayAmount: z.string(),
  ledger: z.number().int(),
  ledgerClosedAt: z.string().datetime({ offset: true }),
  txHash: z.string(),
  eventId: z.string(),
  direction: z.enum(["incoming", "outgoing"]).optional(),
});

const paginatedListFields = {
  total: z.number().int().optional().openapi({ description: "Exact match count. Only present when the request set includeTotal=true" }),
  hasMore: z.boolean().openapi({ description: "True when another page exists" }),
  limit: z.number().int(),
  offset: z.number().int(),
  nextCursor: z.string().nullable().optional(),
};

export const transferListResponseSchema = z.object({
  ...paginatedListFields,
  transfers: z.array(transferSchema),
});

export const txTransfersResponseSchema = z.object({
  transfers: z.array(transferSchema),
});

export const tokenSummarySchema = z.object({
  contractId: contractAddressSchema,
  totalReceived: z.string(),
  totalSent: z.string(),
  netFlow: z.string(),
  displayTotalReceived: z.string(),
  displayTotalSent: z.string(),
  displayNetFlow: z.string(),
  txCount: z.number().int(),
});

export const summaryResponseSchema = z.object({
  address: stellarAddressSchema,
  window: z.object({
    fromDate: isoDateTimeSchema.nullable(),
    toDate: isoDateTimeSchema.nullable(),
  }),
  tokens: z.array(tokenSummarySchema),
});

/**
 * An amount a person reads, in major units, signed.
 *
 * A minus sign is how a negative reads — `displayNetFlow` and every
 * `displayAmount` already do it this way, and a field whose sign is a word in
 * the string ("5.0000000 (negative)") is a field no client can format without
 * special-casing it.
 */
const signedDisplayAmountSchema = z
  .string()
  .regex(/^-?\d+(\.\d+)?$/, "display amounts are a plain signed decimal, with no words in them");

/** One asset the address has ever touched, as the account summary serves it. */
export const accountAssetSummarySchema = z.object({
  contractId: contractAddressSchema,
  totalSent: z.string(),
  totalReceived: z.string(),
  net: z.string(),
  displayTotalSent: signedDisplayAmountSchema,
  displayTotalReceived: signedDisplayAmountSchema,
  displayNet: signedDisplayAmountSchema,
  txCount: z.number().int(),
  lastActivityAt: isoDateTimeSchema,
});

export const accountSummaryResponseSchema = z.object({
  address: stellarAddressSchema,
  assets: z.array(accountAssetSummarySchema),
});

export const webhookFilterSchema = z
  .object({
    contract: z.string().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    min_amount: z.string().optional(),
  })
  .strict();

export const webhookCreateRequestSchema = z.object({
  url: z
    .string()
    .url()
    .refine((value) => value.startsWith("https://") || value.startsWith("http://"), {
      message: "url must start with http:// or https://",
    }),
  secret: z.string().min(1),
  filter: webhookFilterSchema.optional().nullable(),
  active: z.boolean().optional(),
});

export const webhookSignatureVerificationSchema = z.object({
  header: z.literal("X-Wraith-Signature"),
  algorithm: z.literal("sha256"),
  format: z.string(),
  body: z.string(),
  example: z.string(),
  safeCompare: z.string(),
});

export const webhookCreatedResponseSchema = z.object({
  id: z.number().int(),
  url: z.string(),
  filter: webhookFilterSchema.nullable(),
  active: z.boolean(),
  createdAt: z.string().datetime({ offset: true }),
  signatureVerification: webhookSignatureVerificationSchema,
});

export const webhookSubscriptionSchema = z.object({
  id: z.number().int(),
  url: z.string(),
  filter: webhookFilterSchema.nullable(),
  active: z.boolean(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
});

export const webhookSubscriptionsResponseSchema = z.object({
  subscriptions: z.array(webhookSubscriptionSchema),
});

export const webhookDeliverySchema = z.object({
  id: z.number().int(),
  eventId: z.string(),
  status: z.string(),
  attempts: z.number().int(),
  lastStatusCode: z.number().int().nullable(),
  lastError: z.string().nullable(),
  nextRetryAt: z.string().datetime({ offset: true }).nullable(),
  deliveredAt: z.string().datetime({ offset: true }).nullable(),
  createdAt: z.string().datetime({ offset: true }),
});

export const webhookDeliveriesResponseSchema = z.object({
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
  deliveries: z.array(webhookDeliverySchema),
});

export const hostFnLogSchema = z.object({
  contractId: contractAddressSchema,
  functionName: z.string(),
  args: z.any(),
  result: z.any().nullable(),
  gasUsed: z.string().nullable(),
  ledger: z.number().int(),
  ledgerClosedAt: z.string().datetime({ offset: true }),
  txHash: z.string(),
  eventId: z.string(),
});

export const hostFnLogsResponseSchema = z.object({
  contractId: contractAddressSchema,
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
  logs: z.array(hostFnLogSchema),
});

export const nftTransferSchema = z.object({
  id: z.number().int(),
  contractId: contractAddressSchema,
  tokenId: z.string(),
  fromAddress: stellarAddressSchema.nullable(),
  toAddress: stellarAddressSchema.nullable(),
  ledger: z.number().int(),
  ledgerClosedAt: z.string().datetime({ offset: true }),
  txHash: z.string(),
  eventId: z.string(),
  createdAt: z.string().datetime({ offset: true }),
});

export const nftTransfersResponseSchema = z.object({
  ...paginatedListFields,
  transfers: z.array(nftTransferSchema),
});

export const nftOwnerResponseSchema = z.object({
  contract: contractAddressSchema,
  token_id: z.string(),
  owner: stellarAddressSchema,
  metadata: z.object({
    name: z.string().nullable(),
    tokenUri: z.string().nullable(),
  }).nullable(),
});

export const popularAssetSchema = z.object({
  contractId: contractAddressSchema,
  transferCount: z.number().int(),
  volume: z.string(),
  displayVolume: z.string(),
});

export const popularAssetsResponseSchema = z.object({
  window: z.enum(["1h", "24h", "7d"]),
  by: z.enum(["transfers", "volume"]),
  limit: z.number().int(),
  offset: z.number().int(),
  total: z.number().int(),
  assets: z.array(popularAssetSchema),
});

export const searchQuerySchema = z.object({
  ...withNetwork,
  q: z
    .string()
    .trim()
    .min(1, "Query parameter 'q' is required")
    .max(80, "Query is too long"),
}).passthrough();

export const searchHitSchema = z.object({
  type: z.enum(["account", "asset", "contract"]),
  value: z.string(),
  isSac: z.boolean().optional(),
  lastActivityAt: z.string().optional(),
});

export const searchResponseSchema = z.object({
  query: z.string(),
  count: z.number().int(),
  results: z.array(searchHitSchema),
});

export const candlesResponseSchema = z.object({
  bucket: z.enum(["1m", "1h", "1d"]),
  contractId: contractAddressSchema,
  candles: z.array(
    z.object({
      timeBucket: z.string(),
      contractId: contractAddressSchema,
      open: z.string(),
      high: z.string(),
      low: z.string(),
      close: z.string(),
      volume: z.string(),
      txCount: z.number().int(),
    })
  ),
});

export const candleRefreshResponseSchema = z.object({
  oneMinute: z.object({ inserted: z.number().int(), updated: z.number().int() }),
  oneHour: z.object({ inserted: z.number().int(), updated: z.number().int() }),
  oneDay: z.object({ inserted: z.number().int(), updated: z.number().int() }),
});

export const transferQuerySchema = z.object({
  ...withNetwork,
  address: stellarAddressSchema,
  contractId: optionalQueryString("Token contract ID to filter by"),
  token: contractAddressSchema.optional(),
  fromLedger: optionalQueryInt({ min: 0 }),
  toLedger: optionalQueryInt({ min: 0 }),
  fromDate: optionalQueryDateTime("Inclusive lower bound on ledgerClosedAt"),
  toDate: optionalQueryDateTime("Inclusive upper bound on ledgerClosedAt"),
  eventType: eventTypeQuerySchema.openapi({ description: "Comma-separated list of event types" }),
  limit: queryIntWithDefault(50, { min: 1, max: 200, description: "Page size" }),
  offset: queryIntWithDefault(0, { min: 0, description: "Pagination offset" }),
  cursor: optionalQueryString("Opaque pagination cursor"),
  $filter: optionalQueryString("OData filter expression"),
  $select: optionalCommaList(z.string(), "Comma-separated field list"),
  includeTotal: optionalQueryBool("Also return an exact `total`. Runs a COUNT over every matching row, so it is markedly slower on large result sets; omit it and use `hasMore` / `nextCursor` to paginate"),
}).passthrough();

export const summaryQuerySchema = transferQuerySchema
  .pick({
    network: true,
    address: true,
    contractId: true,
    fromDate: true,
    toDate: true,
  })
  .passthrough();

/**
 * What `GET /accounts/{address}/summary` takes.
 *
 * Narrower than {@link summaryQuerySchema} on purpose. That route computes over
 * the transfer rows and can honour a date window; this one reads the
 * materialised `AccountSummary` rollup, which holds one all-time row per asset
 * and has no window to filter. The route rejects `fromDate` and `toDate`
 * explicitly, but unrelated query parameters pass through for compatibility
 * with installed apps that add their own.
 */
export const accountSummaryQuerySchema = z.object({
  ...withNetwork,
  address: stellarAddressSchema,
  contractId: optionalQueryString("Token contract ID to filter by"),
}).passthrough();

export const txHashParamsSchema = z.object({
  txHash: queryString("Transaction hash"),
}).passthrough();

export const hostFnQuerySchema = z.object({
  ...withNetwork,
  contractId: contractAddressSchema,
  functionName: optionalQueryString("Host function name to filter by"),
  limit: queryIntWithDefault(50, { min: 1, max: 200, description: "Page size" }),
  offset: queryIntWithDefault(0, { min: 0, description: "Pagination offset" }),
}).passthrough();

export const nftTransfersQuerySchema = z.object({
  ...withNetwork,
  contract: optionalQueryString("NFT contract ID to filter by"),
  token_id: optionalQueryString("NFT token identifier"),
  address: optionalQueryString("Filter by sender or recipient address"),
  fromLedger: optionalQueryInt({ min: 0 }),
  toLedger: optionalQueryInt({ min: 0 }),
  limit: queryIntWithDefault(50, { min: 1, max: 200, description: "Page size" }),
  offset: queryIntWithDefault(0, { min: 0, description: "Pagination offset" }),
  cursor: optionalQueryString("Opaque pagination cursor"),
  $filter: optionalQueryString("OData filter expression"),
  $select: optionalCommaList(z.string(), "Comma-separated field list"),
  includeTotal: optionalQueryBool("Also return an exact `total`. Runs a COUNT over every matching row, so it is markedly slower on large result sets; omit it and use `hasMore` / `nextCursor` to paginate"),
}).passthrough();

export const nftOwnerParamsSchema = z.object({
  contract: contractAddressSchema,
  token_id: z.string().min(1),
}).passthrough();

export const statusQuerySchema = z.object({ ...withNetwork }).passthrough();

export const readyzQuerySchema = z.object({
  ...withNetwork,
  maxLag: queryIntWithDefault(100, { min: 0, description: "Max acceptable ledger lag" }),
}).passthrough();

export const popularAssetsQuerySchema = z.object({
  ...withNetwork,
  window: z.enum(["1h", "24h", "7d"]).default("24h"),
  by: z.enum(["transfers", "volume"]).default("transfers"),
  limit: queryIntWithDefault(20, { min: 1, max: 100, description: "Page size" }),
  offset: queryIntWithDefault(0, { min: 0, description: "Pagination offset" }),
}).passthrough();

export const webhookDeliveriesQuerySchema = z.object({
  status: z.enum(["pending", "success", "failed"]).optional(),
  limit: queryIntWithDefault(50, { min: 1, max: 200, description: "Page size" }),
  offset: queryIntWithDefault(0, { min: 0, description: "Pagination offset" }),
}).passthrough();

export const webhookDeleteParamsSchema = z.object({
  id: z.coerce.number().int(),
}).passthrough();

export const webhookDeliveriesParamsSchema = webhookDeleteParamsSchema;

export const webhookCreateBodySchema = webhookCreateRequestSchema;

export const addressPathSchema = z.object({
  address: stellarAddressSchema,
}).passthrough();

export const candlesParamsSchema = z.object({
  bucket: z.enum(["1m", "1h", "1d"]),
  contractId: contractAddressSchema,
}).passthrough();

export const candlesQuerySchema = z.object({
  limit: queryIntWithDefault(100, { min: 1, max: 1000, description: "Page size" }),
  offset: queryIntWithDefault(0, { min: 0, description: "Pagination offset" }),
}).passthrough();

export const candleRefreshRequestSchema = z.object({}).passthrough();

export const hostFnParamsSchema = z.object({
  contractId: contractAddressSchema,
});

export type TransferQuery = z.infer<typeof transferQuerySchema>;
export type SummaryQuery = z.infer<typeof summaryQuerySchema>;
export type HostFnQuery = z.infer<typeof hostFnQuerySchema>;
export type NftTransfersQuery = z.infer<typeof nftTransfersQuerySchema>;

// ─── GET /accounts/:address/balance ────────────────────────────────────────

export const accountBalanceResponseSchema = z.object({
  address: stellarAddressSchema,
  network: z.enum(["testnet", "mainnet"]),
  balances: z.array(
    z.object({
      contractId: contractAddressSchema,
      balance: z.string(),
      displayBalance: z.string(),
    })
  ),
  /** Always true: this is a sum over the indexed window, not an on-chain read. */
  derivedFromLedger: z.literal(true),
  note: z.string(),
});

// ─── GET /tokens ────────────────────────────────────────────────────────────

/** Metadata for one token the indexer has seen, as served by GET /tokens. */
export const tokenMetadataSchema = z.object({
  network: z.enum(["testnet", "mainnet"]),
  contractId: contractAddressSchema,
  symbol: z.string(),
  name: z.string(),
  decimals: z.number().int(),
});

export const tokensQuerySchema = statusQuerySchema;

export const tokensResponseSchema = z.object({
  ok: z.literal(true),
  network: z.enum(["testnet", "mainnet"]),
  tokens: z.array(tokenMetadataSchema),
});

// ─── GET /transfers.csv · GET /transfers.parquet ────────────────────────────

/**
 * Query schema for the full-table export routes.
 *
 * The same filters `buildWhere` accepts for the JSON transfer routes, minus
 * the pagination fields: exports stream the entire matching set rather than a
 * page, so limit/offset/cursor have nothing to mean there.
 */
export const transferExportQuerySchema = z.object({
  ...withNetwork,
  address: stellarAddressSchema.optional(),
  contractId: optionalQueryString("Token contract ID to filter by"),
  token: contractAddressSchema.optional(),
  fromLedger: optionalQueryInt({ min: 0 }),
  toLedger: optionalQueryInt({ min: 0 }),
  fromDate: optionalQueryDateTime("Inclusive lower bound on ledgerClosedAt"),
  toDate: optionalQueryDateTime("Inclusive upper bound on ledgerClosedAt"),
  eventType: eventTypeQuerySchema.openapi({ description: "Comma-separated list of event types" }),
}).passthrough();

export const binaryExportResponseSchema = z.string().openapi({ format: "binary" });

// ─── /webhooks/linq — provider callback (internal) ─────────────────────────

export const linqWebhookAckResponseSchema = z.object({
  ok: z.literal(true),
});

// ─── /offramp/* — cash-out surface (internal) ───────────────────────────────

/**
 * `available` is always true on a 200; the answer a client gates on is the
 * status. The body exists so a redirect or a proxy's error page cannot be read
 * as cash-out being up by a caller that only looked at the status code.
 */
export const offrampAvailabilityResponseSchema = z.object({
  available: z.literal(true),
});

export const offrampRateQuerySchema = z
  .object({
    /**
     * Which asset to price. Omitted is served as `usdc` and logged — see the
     * rollout note in `api/offramp.ts`; omitting it will 400 once the installed
     * clients send a coin.
     */
    coin: z.enum(["xlm", "usdc"]).optional().openapi({
      description:
        "Asset to price. Send it: without one the answer is priced for `usdc`, which is naira per dollar and wrong for every other asset by that asset's price. Omitting it is deprecated and will be refused once the installed wallet builds ask for a coin; a response always names the coin it was priced for.",
      example: "usdc",
    }),
  })
  .passthrough();

export const offrampRateResponseSchema = z.object({
  coin: z.enum(["xlm", "usdc"]).openapi({
    description:
      "The asset `rate` is quoted per unit of. Always present, including for a request that named none — which is priced as `usdc`.",
  }),
  rate: z.number().openapi({
    description: "Naira per one unit of the requested coin, not naira per dollar.",
  }),
  /** Always true: the binding rate is the one locked into an order at creation. */
  indicative: z.literal(true),
});

export const offrampVerifyBankBodySchema = z
  .object({
    bankCode: z.string().min(1),
    accountNumber: z.string().min(1),
  })
  .passthrough();

export const offrampVerifiedBankSchema = z.object({
  accountName: z.string(),
  bankName: z.string(),
  accountNumber: z.string(),
  bankCode: z.string(),
});

export const offrampTrustlineQuerySchema = z
  .object({
    /** The classic fee-payer address; contract (C…) addresses are rejected. */
    address: z.string().min(1),
  })
  .passthrough();

export const offrampTrustlineResponseSchema = z.object({
  address: z.string(),
  valid: z.boolean(),
  trustsUSDC: z.boolean(),
});

export const offrampOrderBodySchema = z
  .object({
    /** Exactly one of amountNGN / amountStableCoin. Accepts a plain number or a decimal string (e.g. "50.00"). */
    amountNGN: z.union([z.number(), z.string()]).optional(),
    amountStableCoin: z.union([z.number(), z.string()]).optional(),
    bankAccount: z.string().min(1),
    bankCode: z.string().min(1),
    bankName: z.string().min(1),
    accountName: z.string().min(1),
    /** Must already hold a USDC trustline — the fee-payer, never the wallet contract. */
    refundAddress: z.string().optional(),
    walletAddress: z.string().min(1),
    /** Caller-generated; replaying a request with the same key returns the original order. */
    idempotencyKey: z.string().min(1),
  })
  .passthrough();

export const offrampOrderStatus = z
  .string()
  .openapi({
    description:
      "Client-facing status. The server sends the provider's own word (e.g. `initiated`, " +
      "`processing`, `settled`, `disbursed`, `failed`, `expired`, `refunded`, `cancelled`), " +
      "sometimes with a suffix appended for older wallet builds that only recognise a small " +
      "vocabulary: an expiry becomes `<raw> (timeout)` and a refund, cancel or reversal " +
      "becomes `<raw> (failed)`. The raw provider word is always in `providerStatus`. " +
      "To test whether an order has failed, check `providerStatus` against the provider's " +
      "known terminal words rather than substring-matching this field — substrings are " +
      "unreliable because words like `refund_pending` contain `refund`.",
    example: "settled",
  });

export const offrampOrderResponseSchema = z.object({
  id: z.string().openapi({
    description:
      "Client-facing order id. Format: `ofr_` followed by 22 URL-safe characters (128 bits). " +
      "Never the provider's internal id.",
    example: "ofr_<22 URL-safe characters>",
  }),
  accessToken: z.string().openapi({
    description:
      "Bearer credential that authorises reading this order. Format: `oft_` followed by " +
      "43 URL-safe characters (256 bits). Shown exactly once — only its SHA-256 is stored. " +
      "On a replay the previous token is invalidated and a new one is issued.",
    example: "oft_<43 URL-safe characters>",
  }),
  walletAddress: z.string().openapi({ description: "Deposit address the stablecoin is sent to." }),
  chain: z.string(),
  coin: z.string(),
  coinType: z.string().optional(),
  currency: z.string().optional(),
  depositDigest: z.string().optional(),
  amountStableCoin: z.number().openapi({
    description: "Stablecoin amount.",
  }),
  amountNGN: z.number().openapi({
    description: "Naira amount.",
  }),
  rate: z.number(),
  status: offrampOrderStatus,
  providerStatus: z.string().optional().openapi({ description: "Raw provider status, when the order is a replay." }),
  /** True when an existing idempotencyKey returned the original order instead of creating one. */
  replayed: z.boolean().optional(),
});

export const offrampOrderParamsSchema = z.object({
  orderId: z.string().min(1),
}).passthrough();

export const offrampOrderStatusResponseSchema = z.object({
  id: z.string(),
  status: offrampOrderStatus,
  providerStatus: z.string(),
  amountStableCoin: z.number().openapi({
    description: "Stablecoin amount.",
  }),
  amountNGN: z.number().openapi({
    description: "Naira amount.",
  }),
  depositAddress: z.string(),
  rate: z.number(),
  createdAt: z.string().datetime({ offset: true }),
  currency: z.string().optional(),
  created: z.string().optional(),
  updated: z.string().optional(),
  /**
   * "live" when reconciled against the provider, "cache" when the provider was
   * unreachable and the stored row was served instead.
   *
   * This said "linq" until #216 renamed the wire value — a spec that documents
   * a value the server no longer sends is worse than no spec, and it would have
   * shipped as the published reference. Dropping the provider's name also keeps
   * this consistent with `withoutProviderName()` in src/api/offramp.ts, which
   * exists so the provider is not named to users; openapi.json is published.
   */
  source: z.enum(["live", "cache"]),
});

/**
 * The one error shape both money rails answer with (#287).
 *
 * `code` is the stable, machine-readable half — snake_case and never renamed,
 * so installed clients can branch on it — and `error` is prose for a person.
 * A provider code passes through verbatim; when the provider sends none,
 * wraith assigns one of its own fallbacks (`rate_limited`,
 * `provider_rejected`, `provider_error`), so `code` is never absent on the
 * rails. The full catalogue is documented in `docs/ngn-rails.md`.
 */
export const railErrorResponseSchema = z.object({
  error: z.string().openapi({
    description:
      "Prose for a person. Never branch on it — it changes when the provider rewords an error.",
  }),
  code: z.string().openapi({
    description:
      "Stable machine-readable reason. Provider codes arrive verbatim; wraith-assigned codes are catalogued in docs/ngn-rails.md.",
    example: "coin_not_available",
  }),
  retryAfterSeconds: z.number().optional().openapi({
    description: "On a provider 429 only: how long the shared limit asks you to wait.",
  }),
});


export const feeReportQuerySchema = z.object({
  from: optionalQueryString("First UTC date to report, YYYY-MM-DD. Defaults to today."),
  to: optionalQueryString("Last UTC date to report, inclusive, YYYY-MM-DD. Defaults to `from`. At most 92 days after it."),
});

const feePolicySchema = z.object({
  mode: z.enum(["flat", "percent"]),
  assetCode: z.string(),
  assetIssuer: z.string().nullable(),
  destination: z.string().openapi({ description: "The fee destination — the address `/fees` already publishes." }),
  percent: z.string().nullable(),
  min: z.string().nullable(),
  max: z.string().nullable(),
  amount: z.string().nullable().openapi({ description: "Flat mode only: the fixed fee." }),
});

export const feeReportResponseSchema = z.object({
  network: z.string(),
  from: z.string(),
  to: z.string(),
  alarmPercent: z.number().openapi({ description: "VEIL_FEE_ALARM_PERCENT in force for this report." }),
  days: z.array(
    z.object({
      date: z.string(),
      assets: z.array(
        z.object({
          assetCode: z.string(),
          assetIssuer: z.string().nullable(),
          quotes: z.number().int(),
          feesQuoted: z.string().openapi({ description: "Sum of every fee quoted — what clients were told to charge." }),
          alarms: z.number().int(),
          policyIds: z.array(z.string()),
          collected: z.string().nullable().openapi({
            description:
              "What the fee destination received in this asset that day, per the index. " +
              "Null when the asset is not indexed — which is not zero.",
          }),
          collectedNote: z.string().optional(),
        }),
      ),
    }),
  ),
  policies: z.record(
    z.string(),
    z.object({ firstSeenAt: z.string(), policy: feePolicySchema }),
  ),
});

// ─── GET /fees ──────────────────────────────────────────────────────────────
export const feesQuerySchema = z.object({
  amount: optionalQueryString(
    "The amount being sent, in whole units of the asset. When given and a percentage " +
    "fee is computed for it; without it each fee is the floor. Optional because shipped clients predate it.",
  ).openapi({ example: "25" }),
});

const platformFeeSchema = z.object({
  amount: z.string().openapi({
    description: "What to charge, in whole units of the fee asset, as a decimal string.",
    example: "0.25",
  }),
  assetCode: z.string().openapi({ example: "USDC" }),
  assetIssuer: z.string().nullable().openapi({ description: "Null for native XLM." }),
  destination: z.string().openapi({ description: "The classic account the fee is paid to." }),
  percent: z.string().optional().openapi({
    description: "Percent of the sent amount, when the fee scales. Absent when it is flat.",
  }),
  min: z.string().optional().openapi({ description: "Floor; present only alongside percent." }),
  max: z.string().optional().openapi({ description: "Cap; present only alongside percent." }),
});

export const feesResponseSchema = z.object({
  enabled: z.boolean().openapi({
    description:
      "False when no fee is configured, so a client can tell a deliberate waiver " +
      "from a backend too old to know about fees.",
  }),
  fees: z.record(z.string(), platformFeeSchema).openapi({
    description: "Keyed by asset code. Always charged in the asset being sent.",
  }),
});

// ─── GET /ops/failures ─────────────────────────────────────────────────────

export const opsFailuresQuerySchema = z.object({
  rail: optionalQueryString(
    "Only failures on this rail. A bounded vocabulary, so an unknown value is a " +
      "400 rather than a silent empty page.",
  ).openapi({ example: "offramp" }),
  kind: optionalQueryString(
    "Only failures of this kind. Likewise bounded — an unknown value is a 400.",
  ).openapi({ example: "payout_rejected" }),
  limit: optionalQueryInt({
    min: 1,
    max: 200,
    description: "Page size. Defaults to 50 and is capped at 200; this is a page, not an export.",
  }),
  before: optionalQueryInt({
    min: 1,
    description:
      "Only failures older than this id (exclusive). Pass nextBefore from a previous page to walk backwards.",
  }).openapi({ example: 42 }),
  network: z.preprocess(
    (value) => {
      const raw = firstValue(value);
      if (raw === undefined || raw === null || raw === "") return undefined;
      if (typeof raw !== "string") return raw;
      return raw.trim().toLowerCase();
    },
    z
      .enum(["testnet", "mainnet"])
      .optional()
      .openapi({
        description:
          "Network to read from. When omitted, failures from all networks are returned. " +
          "May also be sent as the X-Network header; the query parameter wins.",
        example: "testnet",
      })
  ),
  since: optionalQueryDateTime(
    "Only failures recorded at or after this timestamp (ISO 8601).",
  ).openapi({ example: "2026-01-01T00:00:00.000Z" }),
});

/** One money-affecting failure, as an operator reads it. */
const moneyFailureSchema = z.object({
  id: z.number().int().openapi({
    description: "Failure record id.",
    example: 42,
  }),
  network: z.string().openapi({ example: "testnet" }),
  rail: z.string().openapi({
    description: "Which rail failed: offramp, onramp, bill, or unknown.",
    example: "offramp",
  }),
  kind: z.string().openapi({
    description: "What kind of failure: payout_rejected, order_failed, or reconcile_failed.",
    example: "payout_rejected",
  }),
  orderId: z.string().nullable().openapi({
    description: "The provider's order id. Null only when no order had been identified yet.",
  }),
  publicId: z.string().nullable().openapi({
    description: "Our client-facing order id, when the order had one (cash-out orders do).",
  }),
  providerCode: z.string().nullable().openapi({
    description:
      "The provider's status or error code, verbatim. Never a raw provider message: " +
      "that is unbounded prose and may carry personal data.",
  }),
  message: z.string().openapi({
    description:
      "What failed, in operator-facing words. Fixed strings or the provider's status " +
      "vocabulary; never a NIN, bank details or an amount.",
  }),
  occurrences: z.number().int().openapi({
    description:
      "How many times this failure has been observed. A webhook redelivery or status " +
      "poll of the same failed order increments this instead of adding a row.",
  }),
  firstSeenAt: z.string().datetime({ offset: true }),
  lastSeenAt: z.string().datetime({ offset: true }),
});

export const opsFailuresResponseSchema = z.object({
  failures: z.array(moneyFailureSchema).openapi({ description: "Recent failures, newest first." }),
  limit: z.number().int().openapi({ description: "The page size actually applied, after capping." }),
  nextBefore: z.number().int().nullable().openapi({
    description: "The id to pass as before on the next call, or null on the last page.",
    example: 42,
  }),
});

export const ngnCustomerStatusQuerySchema = z.object({
  customerRef: z.string().openapi({
    description:
      "Our identifier for the person, stable for the life of their install. " +
      "Derived from the wallet address, never a provider id.",
    example: "veil_a1b2c3d4e5f6",
  }),
});

export const ngnCustomerStatusResponseSchema = z.object({
  customerRef: z.string(),
  verified: z.boolean().openapi({
    description:
      "Whether the provider verifies this reference right now. Read-only: " +
      "asking does not create a customer and does not spend a verification " +
      "attempt, which is the reason this route exists.",
  }),
  status: z.string().optional(),
});

export const ngnDataBundlesQuerySchema = z.object({
  provider: z.string().optional().openapi({
    description: "Network to filter by, case-insensitive. Omit it to list every provider's bundles.",
    example: "MTN",
  }),
});

export const ngnDataBundleSchema = z.object({
  provider: z.string().openapi({ example: "MTN" }),
  code: z.string().openapi({
    description:
      "Opaque bundle identifier. Pass it back unchanged when buying the bundle; do not parse it.",
    example: "mtn-1gb-30d",
  }),
  label: z.string().openapi({ example: "1 GB / 30 days" }),
  megabytes: z.number().int(),
  validityDays: z.number().int(),
  amountNgn: z.number().openapi({ description: "Price in naira." }),
});

export const ngnDataBundlesResponseSchema = z.object({
  bundles: z.array(ngnDataBundleSchema),
});

// ─── /discord/* — the Veil Discord roles bot (internal) ─────────────────────

export const discordLinkCodeParamsSchema = z.object({
  code: z.string().openapi({
    description: "The eight-character code the bot gave the member. Case and a dash are ignored.",
    example: "ABCD-2345",
  }),
});

export const discordLinkCodeResponseSchema = z.object({
  discordUserId: z.string().openapi({ description: "Discord's id for the member. Part of the text the wallet signs." }),
  discordUsername: z.string().openapi({ description: "Shown to the member before they approve." }),
  expiresAt: z.string().openapi({ description: "ISO time after which the code stops working." }),
});

export const discordLinkRequestSchema = z.object({
  code: z.string(),
  wallet: z.string().nullable().optional().openapi({ description: "The smart wallet (C address), when one is being linked." }),
  spending: z.string().nullable().optional().openapi({ description: "The spending account (G address), when one is being linked." }),
  passkey: z
    .object({
      publicKey: z.string().openapi({ description: "Base64url, 65 bytes: the passkey's uncompressed P-256 public key." }),
      authData: z.string().openapi({ description: "Base64url WebAuthn authenticator data." }),
      clientDataJSON: z.string().openapi({ description: "Base64url WebAuthn client data." }),
      signature: z.string().openapi({ description: "Base64url, 64 bytes: the raw r and s of the signature." }),
    })
    .optional()
    .openapi({ description: "Required with `wallet`: the passkey's signature over the link statement." }),
  spendingSignature: z.string().optional().openapi({
    description: "Required with `spending`: base64url Ed25519 signature over the link statement hash.",
  }),
  names: z.array(z.string()).optional().openapi({
    description: "Veil names the app believes the member holds. Each is checked against the registry.",
  }),
});

export const discordLinkResponseSchema = z.object({
  linked: z.literal(true),
  discordUsername: z.string(),
  roles: z.array(z.string()).openapi({ description: "The role names the member now has." }),
  incomplete: z.boolean().openapi({ description: "True when a check could not be finished and will be retried." }),
  inServer: z.boolean().openapi({ description: "False when the member is not in the server, so no role could be set." }),
});

export const discordErrorResponseSchema = z.object({
  error: z.string(),
  code: z.string(),
});

export const discordInteractionResponseSchema = z
  .object({ type: z.number().int() })
  .passthrough()
  .openapi({ description: "A Discord interaction response, in Discord's own format." });

// ─── Stealth Announcements (#1320) ───────────────────────────────────────────

export const announcementsQuerySchema = z
  .object({
    network: networkQuerySchema,
    fromLedger: z.preprocess(
      firstValue,
      z.coerce.number().int().min(0, "fromLedger must be >= 0").openapi({
        description: "Starting ledger sequence (inclusive)",
        example: 1000,
      }),
    ),
    toLedger: optionalQueryInt({
      min: 0,
      description: "Ending ledger sequence (inclusive)",
    }),
    viewTag: optionalQueryInt({
      min: 0,
      max: 255,
      description: "One-byte view tag (0-255) to filter stealth announcements",
    }),
    limit: optionalQueryInt({
      min: 1,
      max: 200,
      description: "Maximum number of announcements to return (default 50, max 200)",
    }),
    cursor: optionalQueryString("Opaque pagination cursor from a previous page"),
  })
  .refine(
    (data) => data.toLedger === undefined || data.toLedger >= data.fromLedger,
    {
      message: "toLedger must be greater than or equal to fromLedger",
      path: ["toLedger"],
    },
  )
  .openapi({ description: "Query filters for stealth announcements" });

export const announcementItemSchema = z
  .object({
    id: z.number().int().openapi({ description: "Unique database ID of the announcement" }),
    contractId: z.string().openapi({ description: "Announcer contract address (C...)" }),
    ledger: z.number().int().openapi({ description: "Ledger sequence where announcement was emitted" }),
    ledgerClosedAt: z.string().datetime().openapi({ description: "UTC close time of the ledger" }),
    txHash: z.string().openapi({ description: "Transaction hash" }),
    eventId: z.string().openapi({ description: "Stellar RPC event ID" }),
    version: z.number().int().openapi({ description: "Announcement schema version (1)" }),
    viewTag: z.number().int().min(0).max(255).openapi({ description: "One-byte view tag (0-255)" }),
    ephemeralPublicKey: z.string().openapi({ description: "32-byte ephemeral public key (hex)" }),
    sealedNote: z.string().openapi({ description: "Sealed note payload (hex)" }),
  })
  .openapi({ description: "Stealth payment announcement" });

export const announcementsResponseSchema = z
  .object({
    announcements: z.array(announcementItemSchema),
    fromLedger: z.number().int(),
    toLedger: z.number().int().optional(),
    limit: z.number().int(),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
  })
  .openapi({ description: "Feed of stealth payment announcements" });
