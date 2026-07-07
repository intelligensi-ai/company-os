import "dotenv/config";

import express from "express";
import multer from "multer";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ImportConfig,
  ImportLogger,
  listProjects,
  runPlaneCsvImport,
} from "./import-plane-csv.js";

const app = express();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_request, file, callback) => {
    if (!file.originalname.toLowerCase().endsWith(".csv")) {
      callback(new Error("Only .csv files are supported"));
      return;
    }
    callback(null, true);
  },
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, "../../../../tools/plane-csv-importer/public");
const hiddenProjectRefs = new Set(["personaljo"]);

function isHiddenProject(project: {
  identifier?: string;
  name?: string;
  slug?: string;
}): boolean {
  return [project.identifier, project.name, project.slug]
    .filter(Boolean)
    .some((value) => hiddenProjectRefs.has(String(value).trim().toLowerCase()));
}

app.get("/healthz", (_request, response) => {
  response.json({ ok: true });
});

app.use((request, response, next) => {
  const username = process.env.PLANE_IMPORTER_BASIC_AUTH_USERNAME;
  const password = process.env.PLANE_IMPORTER_BASIC_AUTH_PASSWORD;
  if (!username || !password) {
    next();
    return;
  }

  const authHeader = request.headers.authorization ?? "";
  const [scheme, encoded] = authHeader.split(" ");
  if (scheme !== "Basic" || !encoded) {
    response.setHeader("WWW-Authenticate", 'Basic realm="Plane CSV Importer"');
    response.status(401).send("Authentication required");
    return;
  }

  const decoded = Buffer.from(encoded, "base64").toString("utf8");
  const separatorIndex = decoded.indexOf(":");
  const providedUsername = decoded.slice(0, separatorIndex);
  const providedPassword = decoded.slice(separatorIndex + 1);

  if (providedUsername !== username || providedPassword !== password) {
    response.setHeader("WWW-Authenticate", 'Basic realm="Plane CSV Importer"');
    response.status(401).send("Authentication required");
    return;
  }

  next();
});

app.use(express.static(publicDir));
app.use(express.json());

app.get("/api/config", (_request, response) => {
  response.json({
    baseUrl: process.env.PLANE_BASE_URL ?? "",
    workspaceSlug: process.env.PLANE_WORKSPACE_SLUG ?? "",
    projectRef: process.env.PLANE_PROJECT_ID ?? "",
    hasApiToken: Boolean(process.env.PLANE_API_TOKEN),
  });
});

app.get("/api/projects", async (request, response) => {
  const baseUrl = String(request.query.baseUrl || process.env.PLANE_BASE_URL || "").trim();
  const workspaceSlug = String(
    request.query.workspaceSlug || process.env.PLANE_WORKSPACE_SLUG || ""
  ).trim();
  const projectRef = String(request.query.projectRef || process.env.PLANE_PROJECT_ID || "").trim();
  const apiToken = process.env.PLANE_API_TOKEN ?? "";

  const missing = [
    ["PLANE_BASE_URL", baseUrl],
    ["PLANE_WORKSPACE_SLUG", workspaceSlug],
    ["PLANE_API_TOKEN", apiToken],
  ].filter(([, value]) => !value);

  if (missing.length > 0) {
    response.status(400).json({
      error: `Missing required configuration: ${missing.map(([name]) => name).join(", ")}`,
      projects: [],
    });
    return;
  }

  try {
    const projects = await listProjects({
      csvPath: "__project-list__",
      baseUrl: baseUrl.replace(/\/+$/, ""),
      apiBasePath: "/api/v1",
      workspaceSlug,
      projectRef,
      apiToken,
      dryRun: true,
      checkOnly: false,
      undo: false,
      confirm: false,
    });

    response.json({
      projects: projects
        .filter((project) => !isHiddenProject(project))
        .map((project) => ({
          id: project.id,
          identifier: project.identifier,
          name: project.name,
          slug: project.slug,
        })),
    });
  } catch (error) {
    response.status(500).json({
      error: error instanceof Error ? error.message : String(error),
      projects: [],
    });
  }
});

app.post("/api/import", upload.single("csv"), async (request, response) => {
  if (!request.file) {
    response.status(400).json({ error: "Missing CSV upload" });
    return;
  }

  const mode = String(request.body.mode ?? "dry-run");
  const baseUrl = String(request.body.baseUrl || process.env.PLANE_BASE_URL || "").trim();
  const workspaceSlug = String(
    request.body.workspaceSlug || process.env.PLANE_WORKSPACE_SLUG || ""
  ).trim();
  const projectRef = String(request.body.projectRef || process.env.PLANE_PROJECT_ID || "").trim();
  const apiToken = process.env.PLANE_API_TOKEN ?? "";

  const missing = [
    ["PLANE_BASE_URL", baseUrl],
    ["PLANE_WORKSPACE_SLUG", workspaceSlug],
    ["PLANE_PROJECT_ID", projectRef],
    ["PLANE_API_TOKEN", apiToken],
  ].filter(([, value]) => !value);

  if (missing.length > 0) {
    response.status(400).json({
      error: `Missing required configuration: ${missing.map(([name]) => name).join(", ")}`,
    });
    return;
  }

  if (!["dry-run", "check", "import", "undo-preview", "undo-confirm"].includes(mode)) {
    response.status(400).json({ error: `Unsupported mode: ${mode}` });
    return;
  }

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "plane-csv-import-"));
  const tempCsvPath = path.join(tempDir, request.file.originalname || "upload.csv");
  const logs: Array<{ level: "info" | "warn" | "error"; message: string }> = [];
  const logger: ImportLogger = {
    log: (message) => logs.push({ level: "info", message: String(message) }),
    warn: (message) => logs.push({ level: "warn", message: String(message) }),
    error: (message) => logs.push({ level: "error", message: String(message) }),
  };

  try {
    await writeFile(tempCsvPath, request.file.buffer);

    const config: ImportConfig = {
      csvPath: tempCsvPath,
      baseUrl: baseUrl.replace(/\/+$/, ""),
      apiBasePath: "/api/v1",
      workspaceSlug,
      projectRef,
      apiToken,
      dryRun: mode === "dry-run",
      checkOnly: mode === "check",
      undo: mode === "undo-preview" || mode === "undo-confirm",
      confirm: mode === "undo-confirm",
    };

    const summary = await runPlaneCsvImport(config, logger);
    response.json({ ok: summary.failed === 0, summary, logs });
  } catch (error) {
    logs.push({
      level: "error",
      message: error instanceof Error ? error.message : String(error),
    });
    response.status(500).json({ ok: false, error: logs[logs.length - 1].message, logs });
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

const port = Number(process.env.PLANE_IMPORTER_PORT ?? 4177);
const host = process.env.PLANE_IMPORTER_HOST ?? "127.0.0.1";
app.listen(port, host, () => {
  console.log(`Plane CSV importer UI listening on http://${host}:${port}`);
});
