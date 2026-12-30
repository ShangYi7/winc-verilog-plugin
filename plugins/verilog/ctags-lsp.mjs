import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  findSymbolDefinitions,
  formatHoverMarkdown,
  indexFileWithCtags,
  indexWorkspaceWithCtags,
  mapCtagsKindToSymbolKind,
  wordAtPosition,
} from "./ctags.mjs";

const documents = new Map();
let workspaceRoot = "";
let ctagsPath = process.env.WINC_CTAGS_PATH || "ctags";

function send(msg) {
  const payload = JSON.stringify({ jsonrpc: "2.0", ...msg });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(payload)}\r\n\r\n${payload}`);
}

function uriToPath(uri) {
  if (!uri) return "";
  try {
    if (uri.startsWith("file://")) return fileURLToPath(uri);
  } catch {
    // 保留原路徑
  }
  return uri;
}

function pathToUri(p) {
  try {
    return pathToFileURL(p).href;
  } catch {
    return p;
  }
}

function getDocumentText(uri) {
  const open = documents.get(uri);
  if (open !== undefined) return open;
  const p = uriToPath(uri);
  if (p && existsSync(p)) {
    try {
      return readFileSync(p, "utf8");
    } catch {
      return "";
    }
  }
  return "";
}

function handleMessage(msg) {
  const { id, method, params = {} } = msg;

  if (method === "initialize") {
    if (params.rootUri) workspaceRoot = uriToPath(params.rootUri);
    else if (params.rootPath) workspaceRoot = params.rootPath;
    if (params.initializationOptions?.ctagsPath) ctagsPath = String(params.initializationOptions.ctagsPath);
    send({
      id,
      result: {
        capabilities: {
          textDocumentSync: 1,
          documentSymbolProvider: true,
          hoverProvider: true,
          definitionProvider: true,
          completionProvider: { triggerCharacters: [".", "`", ":"] },
        },
        serverInfo: { name: "winc-verilog-ctags-lsp", version: "1.0.0" },
      },
    });
    return true;
  }

  if (method === "shutdown") {
    send({ id, result: null });
    return true;
  }

  if (method === "exit") {
    return false;
  }

  if (method === "textDocument/didOpen") {
    const uri = params.textDocument?.uri;
    if (uri) documents.set(uri, params.textDocument.text ?? "");
    return true;
  }

  if (method === "textDocument/didChange") {
    const uri = params.textDocument?.uri;
    const changes = params.contentChanges;
    if (uri && Array.isArray(changes) && changes.length) {
      documents.set(uri, changes[changes.length - 1].text ?? "");
    }
    return true;
  }

  if (method === "textDocument/didSave") {
    const uri = params.textDocument?.uri;
    if (uri) {
      const p = uriToPath(uri);
      if (p) indexFileWithCtags(p, { ctagsPath, force: true });
    }
    return true;
  }

  if (method === "textDocument/didClose") {
    const uri = params.textDocument?.uri;
    if (uri) documents.delete(uri);
    return true;
  }

  if (method === "textDocument/documentSymbol") {
    const filePath = uriToPath(params.textDocument?.uri);
    const res = indexFileWithCtags(filePath, { ctagsPath });
    const symbols = res.symbols.map((s) => {
      const ln = Math.max(0, s.line - 1);
      const range = { start: { line: ln, character: 0 }, end: { line: ln, character: s.name.length } };
      return {
        name: s.name,
        detail: s.scope ? `${s.kind} (${s.scope})` : s.kind,
        kind: mapCtagsKindToSymbolKind(s.kind),
        range,
        selectionRange: range,
      };
    });
    send({ id, result: symbols });
    return true;
  }

  if (method === "textDocument/hover") {
    const uri = params.textDocument?.uri;
    const filePath = uriToPath(uri);
    const text = getDocumentText(uri);
    const word = wordAtPosition(text, (params.position?.line ?? 0) + 1, (params.position?.character ?? 0) + 1);
    if (!word) {
      send({ id, result: null });
      return true;
    }
    const { matches } = findSymbolDefinitions(word, { currentFile: filePath, workspaceRoot, ctagsPath });
    if (!matches.length) {
      send({ id, result: null });
      return true;
    }
    send({
      id,
      result: {
        contents: {
          kind: "markdown",
          value: matches.slice(0, 3).map(formatHoverMarkdown).join("\n\n---\n\n"),
        },
      },
    });
    return true;
  }

  if (method === "textDocument/definition") {
    const uri = params.textDocument?.uri;
    const filePath = uriToPath(uri);
    const text = getDocumentText(uri);
    const word = wordAtPosition(text, (params.position?.line ?? 0) + 1, (params.position?.character ?? 0) + 1);
    if (!word) {
      send({ id, result: [] });
      return true;
    }
    const { matches } = findSymbolDefinitions(word, { currentFile: filePath, workspaceRoot, ctagsPath });
    const locations = matches.map((m) => {
      const ln = Math.max(0, m.line - 1);
      return {
        uri: pathToUri(m.path),
        range: { start: { line: ln, character: 0 }, end: { line: ln, character: m.name.length } },
      };
    });
    send({ id, result: locations });
    return true;
  }

  if (method === "textDocument/completion") {
    const uri = params.textDocument?.uri;
    const filePath = uriToPath(uri);
    const items = [];
    const seen = new Set();
    const collect = (syms) => {
      for (const s of syms) {
        if (seen.has(s.name)) continue;
        seen.add(s.name);
        items.push({
          label: s.name,
          kind: mapCtagsKindToSymbolKind(s.kind),
          detail: `${s.kind} (Ctags)`,
        });
      }
    };
    if (filePath) collect(indexFileWithCtags(filePath, { ctagsPath }).symbols);
    if (workspaceRoot) collect(indexWorkspaceWithCtags(workspaceRoot, { ctagsPath }).symbols);
    send({ id, result: items.slice(0, 200) });
    return true;
  }

  if (id !== undefined) {
    send({ id, result: null });
  }
  return true;
}

async function main() {
  let buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin) {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length) {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) break;
      const header = buffer.subarray(0, headerEnd).toString("ascii");
      const length = Number(/^Content-Length:\s*(\d+)\s*$/im.exec(header)?.[1]);
      if (!Number.isSafeInteger(length) || length < 1) break;
      const start = headerEnd + 4;
      if (buffer.length < start + length) break;
      const msg = JSON.parse(buffer.subarray(start, start + length).toString("utf8"));
      buffer = buffer.subarray(start + length);
      if (!handleMessage(msg)) return;
    }
  }
}

main().catch((err) => {
  process.stderr.write(`${err.message}\n`);
  process.exitCode = 1;
});
