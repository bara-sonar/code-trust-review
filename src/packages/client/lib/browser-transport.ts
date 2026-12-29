// Stands in for transport.ts in the viewer (see bundler): the browser makes no requests, it only replays recorded
// answers through a transport of its own.
import type { Transport } from "./transport.ts";

export { CaFileError, TransportError } from "./errors.ts";

export const nodeTransport: Transport = () => Promise.reject(new Error("the viewer makes no requests"));

export const trusted = (_caFile?: string | null): string[] | undefined => undefined;
