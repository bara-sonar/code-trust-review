// Turns the raw responses a collector script recorded into data.json, by running the same executor over them.
// Pure: the viewer bundles it.
import { Client } from "../../client/client.ts";
import type { Transport } from "../../client/transport.ts";
import type { ReviewData } from "../../model/data.ts";
import { collect } from "./collect.ts";

/** One request a script made: the address as it was requested, and the answer, or the kind of network failure. */
export type Recorded = { url: string; status?: number; body?: string; error?: string };

/** code-trust-review-data.json as dist/collect.sh and dist/collect.ps1 write it. It never holds the token. */
export type Bundle = { format: "code-trust-review-responses"; version: 1; url: string; apiUrl: string; org: string | null;
  triedHttps: boolean; collectedAt: string; sample: number; responses: Recorded[] };

export const isBundle = (json: unknown): json is Bundle =>
  (json as Bundle | null)?.format === "code-trust-review-responses";

/** The same request however its parameters are ordered and encoded. */
function key(address: string): string {
  const url = new URL(address);
  url.searchParams.sort();
  return `${url.origin}${url.pathname}?${url.searchParams}`;
}

/** {data, missed}: missed lists requests the review wanted and the file does not hold. */
export async function replay(bundle: Bundle): Promise<{ data: ReviewData; missed: string[] }> {
  if (bundle.version !== 1 || !Array.isArray(bundle.responses)) throw new RangeError("This data file is from another version of the collector.");
  const recorded = new Map(bundle.responses.map((r) => [key(r.url), r]));
  const missed: string[] = [];
  const transport: Transport = (address) => {
    const found = recorded.get(key(address));
    if (!found) missed.push(address);
    if (found?.error) {
      const failure = new Error(found.error);
      failure.name = found.error;
      return Promise.reject(failure);
    }
    return Promise.resolve({ status: found?.status ?? 404, headers: {}, body: found?.body ?? "" });
  };
  const client = new Client(bundle.url, null, { org: bundle.org, apiUrl: bundle.apiUrl, transport });
  client.triedHttps = bundle.triedHttps;
  await client.get("api/authentication/validate"); // as connect() does, so that the list of calls is the same
  const data = await collect(client, bundle.sample, { collectedAt: bundle.collectedAt, log: () => {} });
  return { data, missed };
}
