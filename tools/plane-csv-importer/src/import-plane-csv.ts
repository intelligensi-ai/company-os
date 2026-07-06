import "dotenv/config";

import { createReadStream } from "node:fs";
import { access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "csv-parse";

export type CsvRow = Record<string, string>;

export type ImportConfig = {
  csvPath: string;
  baseUrl: string;
  apiBasePath: string;
  workspaceSlug: string;
  projectRef: string;
  apiToken: string;
  dryRun: boolean;
  checkOnly: boolean;
  undo: boolean;
  confirm: boolean;
};

type ImportPlan = {
  name: string;
  description?: string;
  priority?: PlanePriority;
  labels: string[];
  warnings: string[];
  sourceRow: CsvRow;
};

type PlaneIssue = {
  id?: string;
  name?: string;
  [key: string]: unknown;
};

type PlaneProject = {
  id?: string;
  identifier?: string;
  name?: string;
  slug?: string;
  [key: string]: unknown;
};

type PlaneLabel = {
  id?: string;
  name?: string;
  [key: string]: unknown;
};

type PlanePriority = "urgent" | "high" | "medium" | "low" | "none";

export type Summary = {
  rowsRead: number;
  created: number;
  deleted: number;
  skipped: number;
  failed: number;
};

export type ImportLogger = Pick<typeof console, "log" | "warn" | "error">;

type LabelContext = {
  labelsByName?: Map<string, string>;
  disabled: boolean;
};

const SUPPORTED_COLUMNS = new Set([
  "title",
  "description",
  "priority",
  "labels",
]);

const UNSUPPORTED_COLUMNS = new Set([
  "state",
  "assignee",
  "module",
  "epic",
  "estimate",
  "due date",
  "duedate",
  "start date",
  "startdate",
  "target date",
  "targetdate",
]);

function usage(): string {
  return [
    "Usage:",
    "  npm run import:plane -- <csv-file> [--dry-run] [--check] [--undo] [--confirm] [--base-url URL] [--workspace SLUG] [--project PROJECT_ID_OR_IDENTIFIER] [--token TOKEN]",
    "",
    "Environment variables:",
    "  PLANE_BASE_URL, PLANE_API_TOKEN, PLANE_WORKSPACE_SLUG, PLANE_PROJECT_ID",
  ].join("\n");
}

export function parseArgs(argv: string[]): ImportConfig {
  const args = [...argv];
  let csvPath = "";
  let dryRun = false;
  let checkOnly = false;
  let undo = false;
  let confirm = false;
  let baseUrl = process.env.PLANE_BASE_URL ?? "";
  let apiToken = process.env.PLANE_API_TOKEN ?? "";
  let workspaceSlug = process.env.PLANE_WORKSPACE_SLUG ?? "";
  let projectRef = process.env.PLANE_PROJECT_ID ?? "";

  while (args.length > 0) {
    const arg = args.shift();
    if (!arg) continue;

    if (arg === "--help" || arg === "-h") {
      console.log(usage());
      process.exit(0);
    }

    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }

    if (arg === "--undo") {
      undo = true;
      continue;
    }

    if (arg === "--confirm") {
      confirm = true;
      continue;
    }

    if (arg === "--check") {
      checkOnly = true;
      continue;
    }

    const readValue = (flag: string): string => {
      const value = args.shift();
      if (!value) {
        throw new Error(`Missing value for ${flag}`);
      }
      return value;
    };

    if (arg === "--base-url") {
      baseUrl = readValue(arg);
    } else if (arg === "--workspace") {
      workspaceSlug = readValue(arg);
    } else if (arg === "--project") {
      projectRef = readValue(arg);
    } else if (arg === "--token") {
      apiToken = readValue(arg);
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!csvPath) {
      csvPath = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  if (!csvPath) {
    throw new Error(`Missing CSV file path.\n\n${usage()}`);
  }

  const missing = [
    ["PLANE_BASE_URL", baseUrl],
    ["PLANE_API_TOKEN", apiToken],
    ["PLANE_WORKSPACE_SLUG", workspaceSlug],
    ["PLANE_PROJECT_ID", projectRef],
  ].filter(([, value]) => !value);

  if (missing.length > 0) {
    throw new Error(
      `Missing required configuration: ${missing.map(([name]) => name).join(", ")}`
    );
  }

  return {
    csvPath,
    baseUrl: baseUrl.replace(/\/+$/, ""),
    apiBasePath: "/api/v1",
    apiToken,
    workspaceSlug,
    projectRef,
    dryRun,
    checkOnly,
    undo,
    confirm,
  };
}

export async function parseCsv(csvPath: string): Promise<CsvRow[]> {
  const resolvedPath = path.resolve(csvPath);
  try {
    await access(resolvedPath);
  } catch {
    throw new Error(`CSV file does not exist or is not readable: ${resolvedPath}`);
  }

  return new Promise((resolve, reject) => {
    const rows: CsvRow[] = [];
    createReadStream(resolvedPath)
      .pipe(
        parse({
          columns: true,
          bom: true,
          trim: true,
          skip_empty_lines: true,
        })
      )
      .on("data", (row: CsvRow) => rows.push(row))
      .on("error", (error) => reject(new Error(`Invalid CSV: ${error.message}`)))
      .on("end", () => resolve(rows));
  });
}

function getColumn(row: CsvRow, name: string): string {
  const wanted = normaliseColumnName(name);
  const key = Object.keys(row).find((candidate) => normaliseColumnName(candidate) === wanted);
  return key ? row[key].trim() : "";
}

function normaliseColumnName(name: string): string {
  return name.trim().toLowerCase();
}

export function normalisePriority(value: string): PlanePriority | undefined {
  const priority = value.trim().toLowerCase();
  if (!priority) return undefined;

  const aliases: Record<string, PlanePriority> = {
    blocker: "urgent",
    critical: "urgent",
    urgent: "urgent",
    high: "high",
    medium: "medium",
    normal: "medium",
    low: "low",
    lowest: "low",
    none: "none",
    no: "none",
  };

  return aliases[priority];
}

function splitLabels(value: string): string[] {
  return value
    .split(/[;,]/)
    .map((label) => label.trim())
    .filter(Boolean);
}

function buildImportPlan(
  row: CsvRow,
  rowNumber: number,
  logger: ImportLogger = console
): ImportPlan | null {
  const warnings: string[] = [];
  const name = getColumn(row, "Title");
  const description = getColumn(row, "Description");
  const priorityValue = getColumn(row, "Priority");
  const priority = normalisePriority(priorityValue);
  const labels = splitLabels(getColumn(row, "Labels"));

  if (!name) {
    warnings.push(`row ${rowNumber}: missing Title; row skipped`);
    logger.warn(warnings[warnings.length - 1]);
    return null;
  }

  if (priorityValue && !priority) {
    warnings.push(`unsupported priority "${priorityValue}"`);
  }

  for (const key of Object.keys(row)) {
    const normalised = normaliseColumnName(key);
    if (UNSUPPORTED_COLUMNS.has(normalised) && row[key]?.trim()) {
      warnings.push(`unsupported field "${key}" was ignored`);
    } else if (!SUPPORTED_COLUMNS.has(normalised) && row[key]?.trim()) {
      warnings.push(`unknown field "${key}" was ignored`);
    }
  }

  return {
    name,
    description: description || undefined,
    priority,
    labels,
    warnings,
    sourceRow: row,
  };
}

export async function planeFetch<T>(
  config: ImportConfig,
  urlPath: string,
  options: RequestInit = {}
): Promise<T> {
  const response = await fetch(`${config.baseUrl}${urlPath}`, {
    ...options,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-API-Key": config.apiToken,
      ...(options.headers ?? {}),
    },
  });

  const bodyText = await response.text();
  const body = bodyText ? safeJsonParse(bodyText) : null;
  const method = options.method ?? "GET";
  const detail = typeof body === "string" ? body : JSON.stringify(body ?? bodyText);

  if (response.status === 401 || response.status === 403) {
    throw new Error(
      `Plane API ${response.status} ${response.statusText} on ${method} ${urlPath}: ${detail}. Check PLANE_API_TOKEN permissions and project access.`
    );
  }

  if (!response.ok) {
    throw new Error(`Plane API ${response.status} ${response.statusText} on ${method} ${urlPath}: ${detail}`);
  }

  return body as T;
}

function safeJsonParse(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function unwrapResults<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object" && Array.isArray((value as { results?: unknown }).results)) {
    return (value as { results: T[] }).results;
  }
  return [];
}

function uniquePlansByName(plans: ImportPlan[]): {
  uniquePlans: ImportPlan[];
  duplicateNames: string[];
} {
  const seen = new Set<string>();
  const duplicateNames = new Set<string>();
  const uniquePlans: ImportPlan[] = [];

  for (const plan of plans) {
    const key = normaliseIssueName(plan.name);
    if (seen.has(key)) {
      duplicateNames.add(plan.name);
      continue;
    }
    seen.add(key);
    uniquePlans.push(plan);
  }

  return {
    uniquePlans,
    duplicateNames: [...duplicateNames],
  };
}

function normaliseIssueName(value: string): string {
  return value.trim().toLowerCase();
}

async function resolveProjectId(config: ImportConfig): Promise<string> {
  const projects = unwrapResults<PlaneProject>(
    await planeFetch<unknown>(config, `${config.apiBasePath}/workspaces/${config.workspaceSlug}/projects/`)
  );

  const match = projects.find((project) => {
    return [project.id, project.identifier, project.name, project.slug]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase() === config.projectRef.toLowerCase());
  });

  if (!match) {
    const visibleProjects = projects
      .map((project) => `${project.name ?? "unnamed"} (${project.identifier ?? project.id ?? "no-id"})`)
      .join(", ");
    throw new Error(
      `Project "${config.projectRef}" was not found in workspace "${config.workspaceSlug}". Visible projects: ${visibleProjects || "none"}`
    );
  }

  if (!match.id) {
    throw new Error(`Project "${config.projectRef}" was found but did not include an id.`);
  }

  return match.id;
}

export async function listProjects(config: ImportConfig): Promise<PlaneProject[]> {
  return unwrapResults<PlaneProject>(
    await planeFetch<unknown>(
      config,
      `${config.apiBasePath}/workspaces/${config.workspaceSlug}/projects/`
    )
  );
}

async function getExistingIssues(
  config: ImportConfig,
  projectId: string
): Promise<Map<string, PlaneIssue>> {
  const issues = unwrapResults<PlaneIssue>(
    await planeFetch<unknown>(
      config,
      `${config.apiBasePath}/workspaces/${config.workspaceSlug}/projects/${projectId}/issues/`
    )
  );

  return new Map(
    issues
      .filter((issue) => issue.name)
      .map((issue) => [String(issue.name).trim().toLowerCase(), issue])
  );
}

async function deleteIssue(
  config: ImportConfig,
  projectId: string,
  issueId: string
): Promise<void> {
  await planeFetch<unknown>(
    config,
    `${config.apiBasePath}/workspaces/${config.workspaceSlug}/projects/${projectId}/issues/${issueId}/`,
    {
      method: "DELETE",
    }
  );
}

async function getOrCreateLabelIds(
  config: ImportConfig,
  projectId: string,
  labels: string[],
  labelContext: LabelContext,
  logger: ImportLogger
): Promise<string[]> {
  if (labels.length === 0 || labelContext.disabled) return [];

  try {
    if (!labelContext.labelsByName) {
      const existingLabels = unwrapResults<PlaneLabel>(
        await planeFetch<unknown>(
          config,
          `${config.apiBasePath}/workspaces/${config.workspaceSlug}/projects/${projectId}/labels/`
        )
      );
      labelContext.labelsByName = new Map(
        existingLabels
          .filter((label) => label.name && label.id)
          .map((label) => [String(label.name).trim().toLowerCase(), String(label.id)])
      );
    }

    const labelIds: string[] = [];
    for (const labelName of labels) {
      const existingId = labelContext.labelsByName.get(labelName.toLowerCase());
      if (existingId) {
        labelIds.push(existingId);
        continue;
      }

      const created = await planeFetch<PlaneLabel>(
        config,
        `${config.apiBasePath}/workspaces/${config.workspaceSlug}/projects/${projectId}/labels/`,
        {
          method: "POST",
          body: JSON.stringify({ name: labelName }),
        }
      );
      if (created.id) {
        labelContext.labelsByName.set(labelName.toLowerCase(), String(created.id));
        labelIds.push(String(created.id));
      }
    }

    return labelIds;
  } catch (error) {
    logger.warn(
      `Label lookup/creation skipped: ${error instanceof Error ? error.message : String(error)}`
    );
    labelContext.disabled = true;
    return [];
  }
}

function issuePayload(plan: ImportPlan, labelIds: string[]): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: plan.name,
  };

  if (plan.description) {
    payload.description_html = htmlFromPlainText(plan.description);
    payload.description = plan.description;
  }

  if (plan.priority) {
    payload.priority = plan.priority;
  }

  if (labelIds.length > 0) {
    payload.label_ids = labelIds;
  }

  return payload;
}

function htmlFromPlainText(value: string): string {
  return `<p>${escapeHtml(value).replace(/\n/g, "<br>")}</p>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

async function createIssue(
  config: ImportConfig,
  projectId: string,
  plan: ImportPlan,
  labelContext: LabelContext,
  logger: ImportLogger
): Promise<PlaneIssue> {
  const labelIds = await getOrCreateLabelIds(config, projectId, plan.labels, labelContext, logger);
  return planeFetch<PlaneIssue>(
    config,
    `${config.apiBasePath}/workspaces/${config.workspaceSlug}/projects/${projectId}/issues/`,
    {
      method: "POST",
      body: JSON.stringify(issuePayload(plan, labelIds)),
    }
  );
}

export async function runPlaneCsvImport(
  config: ImportConfig,
  logger: ImportLogger = console
): Promise<Summary> {
  const rows = await parseCsv(config.csvPath);
  const summary: Summary = {
    rowsRead: rows.length,
    created: 0,
    deleted: 0,
    skipped: 0,
    failed: 0,
  };

  logger.log(`Rows read: ${summary.rowsRead}`);
  logger.log(
    `Mode: ${
      config.undo
        ? config.confirm
          ? "undo"
          : "undo dry-run"
        : config.checkOnly
          ? "check"
          : config.dryRun
            ? "dry-run"
            : "import"
    }`
  );

  const plans = rows
    .map((row, index) => buildImportPlan(row, index + 2, logger))
    .filter((plan): plan is ImportPlan => Boolean(plan));
  const { uniquePlans, duplicateNames } = uniquePlansByName(plans);

  for (const duplicateName of duplicateNames) {
    logger.warn(`Duplicate title in CSV ignored after first occurrence: ${duplicateName}`);
    summary.skipped += 1;
  }

  if (config.checkOnly) {
    const projectId = await resolveProjectId(config);
    const existingIssues = await getExistingIssues(config, projectId);
    logger.log(
      `Check passed: workspace=${config.workspaceSlug} project=${config.projectRef} resolvedProjectId=${projectId} existingIssues=${existingIssues.size}`
    );
    logger.log(summaryLine(summary));
    return summary;
  }

  if (config.undo) {
    const projectId = await resolveProjectId(config);
    const existingIssues = await getExistingIssues(config, projectId);

    for (const plan of uniquePlans) {
      const existingIssue = existingIssues.get(normaliseIssueName(plan.name));
      if (!existingIssue) {
        summary.skipped += 1;
        logger.warn(`Undo skipped; issue not found: ${plan.name}`);
        continue;
      }

      if (!existingIssue.id) {
        summary.failed += 1;
        logger.error(`Undo failed; issue has no id: ${plan.name}`);
        continue;
      }

      if (!config.confirm) {
        summary.skipped += 1;
        logger.log(`[undo dry-run] would delete: ${plan.name}`);
        continue;
      }

      try {
        await deleteIssue(config, projectId, String(existingIssue.id));
        summary.deleted += 1;
        logger.log(`Deleted issue: ${plan.name}`);
      } catch (error) {
        summary.failed += 1;
        logger.error(
          `Failed to delete "${plan.name}": ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    summary.skipped += rows.length - plans.length;
    logger.log(summaryLine(summary));
    return summary;
  }

  if (config.dryRun) {
    for (const plan of uniquePlans) {
      logger.log(`[dry-run] would create: ${plan.name}`);
      for (const warning of plan.warnings) {
        logger.warn(`[dry-run] ${plan.name}: ${warning}`);
      }
    }
    const dryRunSummary = { ...summary, skipped: rows.length - plans.length };
    logger.log(summaryLine(dryRunSummary));
    return dryRunSummary;
  }

  const projectId = await resolveProjectId(config);
  const existingIssues = await getExistingIssues(config, projectId);
  const labelContext: LabelContext = { disabled: false };

  for (const plan of uniquePlans) {
    for (const warning of plan.warnings) {
      logger.warn(`${plan.name}: ${warning}`);
    }

    if (existingIssues.has(normaliseIssueName(plan.name))) {
      summary.skipped += 1;
      logger.warn(`Skipped duplicate issue: ${plan.name}`);
      continue;
    }

    try {
      const issue = await createIssue(config, projectId, plan, labelContext, logger);
      existingIssues.set(normaliseIssueName(plan.name), issue);
      summary.created += 1;
      logger.log(`Created issue: ${plan.name}`);
    } catch (error) {
      summary.failed += 1;
      logger.error(
        `Failed to create "${plan.name}": ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  summary.skipped += rows.length - plans.length;
  logger.log(summaryLine(summary));

  return summary;
}

async function main(): Promise<void> {
  const config = parseArgs(process.argv.slice(2));
  const summary = await runPlaneCsvImport(config);
  if (summary.failed > 0) {
    process.exitCode = 1;
  }
}

export function summaryLine(summary: Summary): string {
  return [
    "Import summary:",
    `rows=${summary.rowsRead}`,
    `created=${summary.created}`,
    `deleted=${summary.deleted}`,
    `skipped=${summary.skipped}`,
    `failed=${summary.failed}`,
  ].join(" ");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
