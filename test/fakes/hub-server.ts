// A local file server that stands in for huggingface.co: it serves the test's files at their commit
// addresses, records every request, and can serve one file wrong or cut.
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { ModelFile } from "../../src/domain/models/model-file.js";

export interface HubFile {
  repository: string;
  path: string;
  content: string;
}

export interface Hub {
  url: string;
  /** The pins of the files as served right. */
  pins: ModelFile[];
  /** The paths asked for, in order. */
  requests: string[];
  /** How the file at a repository path is served; right when not named. */
  faults: Map<string, "wrong" | "cut">;
  close(): Promise<void>;
}

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

export const HUB_FILES: HubFile[] = [
  { repository: "acme/embedder", path: "config.json", content: '{"model":"embedder"}' },
  { repository: "acme/embedder", path: "onnx/model.onnx", content: "embedder-weights ".repeat(4000) },
  { repository: "acme/reranker", path: "config.json", content: '{"model":"reranker"}' },
];

const pinOf = ({ repository, path, content }: HubFile): ModelFile => ({
  repository,
  commit: COMMIT,
  path,
  bytes: Buffer.byteLength(content),
  sha256: createHash("sha256").update(content).digest("hex"),
});

export async function startHub(files: HubFile[] = HUB_FILES): Promise<Hub> {
  const requests: string[] = [];
  const faults: Hub["faults"] = new Map();
  const server: Server = createServer((request, response) => {
    requests.push(request.url ?? "");
    const file = files.find((f) => request.url === `/${f.repository}/resolve/${COMMIT}/${f.path}`);
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    const fault = faults.get(`${file.repository}/${file.path}`);
    const body = Buffer.from(fault === "wrong" ? "x".repeat(Buffer.byteLength(file.content)) : file.content);
    response.writeHead(200, { "content-length": body.length });
    if (fault !== "cut") {
      response.end(body);
      return;
    }
    // half the announced bytes, then the connection is gone
    response.write(body.subarray(0, body.length / 2), () => setTimeout(() => response.destroy(), 20));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (typeof address !== "object" || address === null) throw new Error("the hub has no port");
  const { port } = address;
  return {
    url: `http://127.0.0.1:${port}`,
    pins: files.map(pinOf),
    requests,
    faults,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
