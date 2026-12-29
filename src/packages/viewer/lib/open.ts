// A data file to the dashboard page. Pure: no DOM, so that it can be compared with the app's output.
import { hostname } from "../../client/client.ts";
import { isBundle, replay } from "../../collect/replay.ts";
import { truthy } from "../../compat/python.ts";
import { reviewData } from "../../model/data.ts";
import { dashboard } from "../../report/report.ts";

/** What the person can add on the opening screen. */
export type Entered = { customer?: string; developers?: number | null; repos?: number | null };

export type Opened = ReturnType<typeof dashboard> & { missed: number };

/** Takes what a collector script wrote, or a data.json of the app. Throws a RangeError with a plain message. */
export async function openReview(text: string, entered: Entered = {}): Promise<Opened> {
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new RangeError("That file is not complete JSON. Run the collector again and pick code-trust-review-data.json.");
  }
  const { data, missed } = isBundle(json) ? await replay(json) : { data: reviewData(json), missed: [] };
  reviewData(data);
  if (data.cloud === undefined) throw new RangeError("That file holds no review data.");
  const provided = Object.entries({ ...data.provided, developers: entered.developers || data.provided?.developers,
    repos: entered.repos || data.provided?.repos }).filter(([, v]) => truthy(v));
  data.provided = Object.fromEntries(provided);
  const customer = entered.customer?.trim() || data.customer || data.org || hostname(data.url ?? "") || "SonarQube";
  data.customer = customer;
  return { ...dashboard(data, { customer }), missed: missed.length };
}
