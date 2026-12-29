// What a transport throws. Pure: the browser's copy of the transport uses these too.

/** connect: no connection (refused, unknown host, timed out connecting); tls: the handshake failed; cert: not trusted;
 *  timeout and read: after the connection was made. */
export class TransportError extends Error {
  kind: "connect" | "tls" | "cert" | "timeout" | "read";

  constructor(kind: TransportError["kind"], message: string) {
    super(message);
    this.kind = kind;
    this.name = kind === "timeout" ? "TimeoutError" : kind === "read" ? "OSError" : "URLError";
  }
}

/** The CA file the person named cannot be used. */
export class CaFileError extends Error {
  override name = "CaFileError";
}
