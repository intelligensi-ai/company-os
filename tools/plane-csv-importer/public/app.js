const form = document.querySelector("#importForm");
const csvInput = document.querySelector("#csv");
const dropZone = document.querySelector("#dropZone");
const fileName = document.querySelector("#fileName");
const logOutput = document.querySelector("#logOutput");
const submitButton = document.querySelector("#submitButton");
const tokenStatus = document.querySelector("#tokenStatus");
const summary = document.querySelector("#summary");
const baseUrlInput = document.querySelector("#baseUrl");
const workspaceInput = document.querySelector("#workspaceSlug");
const projectRefInput = document.querySelector("#projectRef");
const projectSelect = document.querySelector("#projectSelect");
const apiBase = new URL("api/", window.location.href);

const summaryKeys = ["rowsRead", "created", "deleted", "skipped", "failed"];

function setSummary(values) {
  const cells = summary.querySelectorAll("strong");
  summaryKeys.forEach((key, index) => {
    cells[index].textContent = values?.[key] ?? "-";
  });
}

function appendLogs(logs, error) {
  const lines = [];
  if (error) lines.push(`[error] ${error}`);
  for (const entry of logs ?? []) {
    lines.push(`[${entry.level}] ${entry.message}`);
  }
  logOutput.textContent = lines.join("\n") || "No output.";
}

async function loadConfig() {
  const response = await fetch(new URL("config", apiBase));
  const config = await response.json();

  baseUrlInput.value = config.baseUrl || "";
  workspaceInput.value = config.workspaceSlug || "";
  projectRefInput.value = config.projectRef || "";

  tokenStatus.textContent = config.hasApiToken ? "Token loaded" : "Missing API token";
  tokenStatus.className = `status ${config.hasApiToken ? "ok" : "warn"}`;

  await loadProjects();
}

function projectLabel(project) {
  const name = project.name || "Unnamed project";
  const identifier = project.identifier ? ` (${project.identifier})` : "";
  return `${name}${identifier}`;
}

async function loadProjects() {
  projectSelect.innerHTML = `<option value="">Loading projects...</option>`;
  const params = new URLSearchParams({
    baseUrl: baseUrlInput.value,
    workspaceSlug: workspaceInput.value,
    projectRef: projectRefInput.value,
  });

  try {
    const response = await fetch(new URL(`projects?${params.toString()}`, apiBase));
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error || "Could not load projects");
    }

    projectSelect.innerHTML = `<option value="">Choose a project...</option>`;
    for (const project of result.projects) {
      const option = document.createElement("option");
      option.value = project.id || project.identifier || "";
      option.textContent = projectLabel(project);
      option.dataset.identifier = project.identifier || "";
      projectSelect.append(option);
    }

    const preferred = projectRefInput.value.toLowerCase();
    const matched = [...projectSelect.options].find((option) => {
      return (
        option.value.toLowerCase() === preferred ||
        option.dataset.identifier?.toLowerCase() === preferred ||
        option.textContent.toLowerCase().includes(preferred)
      );
    });
    if (matched) {
      projectSelect.value = matched.value;
      projectRefInput.value = matched.value;
    }
  } catch (error) {
    projectSelect.innerHTML = `<option value="">Project lookup failed</option>`;
    logOutput.textContent = error instanceof Error ? error.message : String(error);
  }
}

projectSelect.addEventListener("change", () => {
  if (projectSelect.value) {
    projectRefInput.value = projectSelect.value;
  }
});

baseUrlInput.addEventListener("change", loadProjects);
workspaceInput.addEventListener("change", loadProjects);

csvInput.addEventListener("change", () => {
  fileName.textContent = csvInput.files?.[0]?.name || "or click to choose a file";
});

for (const eventName of ["dragenter", "dragover"]) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.add("is-over");
  });
}

for (const eventName of ["dragleave", "drop"]) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.remove("is-over");
  });
}

dropZone.addEventListener("drop", (event) => {
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  const transfer = new DataTransfer();
  transfer.items.add(file);
  csvInput.files = transfer.files;
  fileName.textContent = file.name;
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (!csvInput.files?.[0]) {
    logOutput.textContent = "Choose a CSV first.";
    return;
  }

  const mode = new FormData(form).get("mode");
  if (mode === "undo-confirm") {
    const confirmed = window.confirm(
      "This will delete matching Plane issues from the target project. Continue?"
    );
    if (!confirmed) return;
  }

  const payload = new FormData();
  payload.set("csv", csvInput.files[0]);
  payload.set("baseUrl", baseUrlInput.value);
  payload.set("workspaceSlug", workspaceInput.value);
  payload.set("projectRef", projectRefInput.value);
  payload.set("mode", mode);

  submitButton.disabled = true;
  submitButton.textContent = "Running...";
  logOutput.textContent = "Uploading and running importer...";
  setSummary(null);

  try {
    const response = await fetch(new URL("import", apiBase), {
      method: "POST",
      body: payload,
    });
    const result = await response.json();
    setSummary(result.summary);
    appendLogs(result.logs, result.error);
  } catch (error) {
    appendLogs([], error instanceof Error ? error.message : String(error));
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Run importer";
  }
});

loadConfig().catch((error) => {
  tokenStatus.textContent = "Config error";
  tokenStatus.className = "status warn";
  logOutput.textContent = error instanceof Error ? error.message : String(error);
});
