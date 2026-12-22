import { parseODataFilter, parseODataSelect } from "../lib/odata";

describe("OData helper", () => {
  const fields = {
    contractId: { type: "string" as const },
    ledger: { type: "number" as const },
    ledgerClosedAt: { type: "date" as const },
    eventType: { type: "string" as const },
  };

  it("parses a safe AND-only filter", () => {
    expect(parseODataFilter("ledger gt 100 and contains(contractId,'C')", fields)).toEqual({
      AND: [
        { ledger: { gt: 100 } },
        { contractId: { contains: "C", mode: "insensitive" } },
      ],
    });
  });

  it("rejects unsafe or unsupported filter expressions", () => {
    expect(() => parseODataFilter("ledger gt 100 or 1 eq 1", fields)).toThrow(/AND combinations/i);
    expect(() => parseODataFilter("contains(ledger,'1')", fields)).toThrow(/string fields/i);
  });

  it.each(["OR", "or", "and or", "C''OR"])(
    "keeps logical-operator text inside the quoted substring %s",
    (literal) => {
      expect(parseODataFilter(`contains(contractId,'${literal}')`, fields)).toEqual({
        contractId: { contains: literal.replace(/''/g, "'"), mode: "insensitive" },
      });
    },
  );

  it.each([" and ", " AND ", "\tand\t", "\nand\n"])(
    "splits an AND combination with separator %j outside the string",
    (separator) => {
      expect(parseODataFilter(`contains(contractId,'OR')${separator}ledger gt 100`, fields)).toEqual({
        AND: [
          { contractId: { contains: "OR", mode: "insensitive" } },
          { ledger: { gt: 100 } },
        ],
      });
    },
  );

  it("preserves escaped quotes and AND text in an equality literal", () => {
    expect(parseODataFilter("contractId eq 'C''OR and D' and ledger eq 100", fields)).toEqual({
      AND: [{ contractId: "C'OR and D" }, { ledger: 100 }],
    });
  });

  it.each([" or ", " OR ", "\tor\t"])(
    "still rejects an OR operator outside a quoted string (%j)",
    (separator) => {
      expect(() => parseODataFilter(`contains(contractId,'OR')${separator}ledger eq 100`, fields))
        .toThrow(/AND combinations/i);
    },
  );

  it("parses a projection list and rejects unknown fields", () => {
    expect(parseODataSelect("contractId, ledger", ["contractId", "ledger"])) .toEqual(["contractId", "ledger"]);
    expect(() => parseODataSelect("contractId, hacked", ["contractId"])) .toThrow(/Unsupported \$select field/i);
  });
});

import { ODataError, MAX_ODATA_FILTER_LENGTH } from "../lib/odata";
import { HttpError } from "../utils/errors";
import { globalErrorHandler } from "../api/errorHandlers";

describe("OData rows + malformed input (#320)", () => {
  const fields = {
    contractId: { type: "string" as const },
    eventType: { type: "string" as const },
    ledger: { type: "number" as const },
    ledgerClosedAt: { type: "date" as const },
  };
  const rows = [
    { id: 1, contractId: "CAAA", eventType: "transfer", ledger: 100, ledgerClosedAt: new Date("2026-01-01T00:00:00Z") },
    { id: 2, contractId: "CBBB", eventType: "mint", ledger: 200, ledgerClosedAt: new Date("2026-01-02T00:00:00Z") },
    { id: 3, contractId: "cabc", eventType: "transfer", ledger: 300, ledgerClosedAt: new Date("2026-01-03T00:00:00Z") },
  ];
  // Evaluate the Prisma-shaped where object the way Prisma would (bound
  // values, contains insensitive) and assert on returned rows, not parse tree.
  function applyWhere(where: any, row: any): boolean {
    if (!where) return true;
    if (where.AND) return where.AND.every((w: any) => applyWhere(w, row));
    return Object.entries(where).every(([field, cond]: [string, any]) => {
      const v = row[field];
      if (cond && typeof cond === "object" && !(cond instanceof Date)) {
        if ("gt" in cond) return v > cond.gt;
        if ("lt" in cond) return v < cond.lt;
        if ("contains" in cond) return String(v).toLowerCase().includes(String(cond.contains).toLowerCase());
        return false;
      }
      return v instanceof Date && cond instanceof Date ? v.getTime() === cond.getTime() : v === cond;
    });
  }
  const ids = (filter: string) => rows.filter((r) => applyWhere(parseODataFilter(filter, fields), r)).map((r) => r.id);

  it.each([
    ["contractId eq 'CAAA'", [1]],
    ["eventType eq 'transfer'", [1, 3]],
    ["ledger gt 100", [2, 3]],
    ["ledger lt 300", [1, 2]],
    ["ledger gt 100 and ledger lt 300", [2]],
    ["contains(contractId,'cab')", [3]],
    ["contains(contractId,'C') and eventType eq 'transfer' and ledger gt 150", [3]],
    ["ledgerClosedAt gt '2026-01-01T12:00:00Z'", [2, 3]],
    ["ledgerClosedAt lt '2026-01-02T12:00:00Z'", [1, 2]],
    ["ledger eq '200'", [2]],
  ])("%s returns rows %j", (filter, expected) => {
    expect(ids(filter)).toEqual(expected);
  });

  it.each([
    ["contractId eq 'CAAA", /unbalanced/i],
    ["contains(contractId,'C)", /unbalanced|unsupported/i],
    ["ledger ge 100", /unsupported \$filter clause/i],
    ["ledger ne 100", /unsupported \$filter clause/i],
    ["secretColumn eq 'x'", /unsupported \$filter field: secretColumn/i],
    ["fromAddress eq 'G'", /unsupported \$filter field/i],
    ["ledger eq 'not-a-number'", /invalid numeric/i],
    ["ledgerClosedAt gt 'not-a-date'", /invalid date/i],
    ["contractId eq CAAA", /single quotes/i],
    ["contains(ledger,'1')", /string fields/i],
    ["ledger gt 100 or ledger lt 50", /AND combinations/i],
  ])("malformed %s is a 400 naming the problem", (filter, pattern) => {
    let err: unknown;
    try { parseODataFilter(filter, fields); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(ODataError);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(400);
    expect((err as Error).message).toMatch(pattern);
  });

  it("refuses an enormous expression", () => {
    const huge = `contractId eq '${"A".repeat(MAX_ODATA_FILTER_LENGTH)}'`;
    expect(() => parseODataFilter(huge, fields)).toThrow(/too long/i);
    const many = Array.from({ length: 60 }, () => "ledger gt 1").join(" and ");
    expect(() => parseODataFilter(many, fields)).toThrow(/too many clauses/i);
  });

  it("hostile values stay bound literals, never query structure", () => {
    const hostile = "CAAA' OR '1'='1";
    const where: any = parseODataFilter(`contractId eq '${hostile.replace(/'/g, "''")}'`, fields);
    // The whole payload is one string value in the where object Prisma binds;
    // no row matches it and no extra clause/operator appears.
    expect(where).toEqual({ contractId: hostile });
    expect(rows.filter((r) => applyWhere(where, r))).toEqual([]);
    const drop: any = parseODataFilter("contains(contractId,'x''); DROP TABLE transfers; --')", fields);
    expect(drop.contractId.contains).toContain("DROP TABLE");
    expect(rows.filter((r) => applyWhere(drop, r))).toEqual([]);
  });

  it("global error handler maps OData errors to 400, not 500", () => {
    const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    let err: unknown;
    try { parseODataFilter("nope eq 'x'", fields); } catch (e) { err = e; }
    globalErrorHandler(err, {} as any, res, (() => {}) as any);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: "invalid_request" }));
  });
});

import { encodeCursor, decodeCursor, projectRecord } from "../lib/odata";
describe("cursor/select/project", () => {
  it("round-trips cursor and rejects malformed", () => {
    expect(decodeCursor(encodeCursor(42))).toBe(42);
    expect(decodeCursor(undefined)).toBeUndefined();
    expect(decodeCursor("not-a-cursor!!")).toBeUndefined();
    expect(decodeCursor(Buffer.from(JSON.stringify({ id: 1.5 })).toString("base64url"))).toBeUndefined();
  });
  it("select dedupes, empty is undefined, bad syntax refused 400", () => {
    expect(parseODataSelect("ledger,ledger", ["ledger"])).toEqual(["ledger"]);
    expect(parseODataSelect("", ["ledger"])).toBeUndefined();
    expect(() => parseODataSelect("ledger;DROP", ["ledger"])).toThrow(ODataError);
  });
  it("projects selected + derived, all + derived when no select", () => {
    const row = { id: 1, ledger: 5 };
    expect(projectRecord(row, ["ledger", "double"], { double: (r) => r.ledger * 2 })).toEqual({ ledger: 5, double: 10 });
    expect(projectRecord(row, undefined, { double: (r) => r.ledger * 2 })).toEqual({ id: 1, ledger: 5, double: 10 });
    expect(projectRecord(row, ["missing"])).toEqual({});
  });
  it("empty filter is undefined", () => {
    expect(parseODataFilter(undefined, {})).toBeUndefined();
    expect(parseODataFilter("  ", {})).toBeUndefined();
  });
});
