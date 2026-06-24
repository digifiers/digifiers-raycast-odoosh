import fs from "node:fs";
import path from "node:path";
import { environment } from "@raycast/api";
import initSqlJs, { SqlJsStatic } from "sql.js";

let wasmBinaryPromise: Promise<Uint8Array> | undefined;

function getModuleDir(): string {
  try {
    return path.dirname(require.resolve("sql.js/package.json"));
  } catch {
    return path.join(process.cwd(), "node_modules/sql.js");
  }
}

function locateWasm(): string {
  try {
    if (environment.assetsPath) {
      const assetPath = path.join(environment.assetsPath, "sql-wasm.wasm");
      if (fs.existsSync(assetPath)) {
        return assetPath;
      }
    }
  } catch {
    // environment may not be available in tests
  }
  return path.join(getModuleDir(), "dist/sql-wasm.wasm");
}

async function getWasmBinary(): Promise<Uint8Array> {
  if (!wasmBinaryPromise) {
    wasmBinaryPromise = fs.promises.readFile(locateWasm());
  }
  return wasmBinaryPromise;
}

export async function loadDatabase(buffer: Buffer): Promise<InstanceType<SqlJsStatic["Database"]>> {
  const wasmBinary = await getWasmBinary();
  const SQL = await initSqlJs({ wasmBinary: wasmBinary.buffer as ArrayBuffer });
  return new SQL.Database(buffer);
}
