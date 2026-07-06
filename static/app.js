const selectors = {
  category: document.getElementById("category"),
  cpu: document.getElementById("cpu"),
  motherboard: document.getElementById("motherboard"),
  gpu: document.getElementById("gpu"),
  ram: document.getElementById("ram"),
  ssd: document.getElementById("ssd"),
  psu: document.getElementById("psu"),
};

const typeMap = {
  cpu: "CPU",
  gpu: "GPU",
  ram: "RAM",
  ssd: "SSD",
  psu: "PSU",
};

let latestSummary = null;

function euro(value) {
  return `€${Number(value || 0).toFixed(2)}`;
}

function resetSelect(select, placeholder = "Select option") {
  select.innerHTML = `<option value="">${placeholder}</option>`;
  select.disabled = true;
}

function fillSelect(select, items, placeholder) {
  resetSelect(select, placeholder);
  for (const item of items) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = `${item.name} — ${euro(item.price)}`;
    option.dataset.item = JSON.stringify(item);
    select.appendChild(option);
  }
  select.disabled = false;
}

async function getJson(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || "Request failed");
  }
  return data;
}

async function loadPartsForCategory() {
  const category = selectors.category.value;
  latestSummary = null;
  renderSummary(null);

  for (const key of ["cpu", "gpu", "ram", "ssd", "psu", "motherboard"]) {
    resetSelect(selectors[key], `Select ${key}`);
  }

  if (!category) return;

  for (const [key, type] of Object.entries(typeMap)) {
    const items = await getJson(`/api/components?type=${encodeURIComponent(type)}&category=${encodeURIComponent(category)}`);
    fillSelect(selectors[key], items, `Select ${type}`);
  }

  resetSelect(selectors.motherboard, "Select CPU first");
}

async function loadCompatibleMotherboards() {
  const category = selectors.category.value;
  const cpuId = selectors.cpu.value;
  resetSelect(selectors.motherboard, "Select compatible motherboard");

  if (!category || !cpuId) {
    await updateSummary();
    return;
  }

  const boards = await getJson(`/api/motherboards?cpu_id=${cpuId}&category=${encodeURIComponent(category)}`);
  fillSelect(selectors.motherboard, boards, "Select compatible motherboard");
  await updateSummary();
}

function chosenPartIds() {
  return {
    cpu: selectors.cpu.value || null,
    gpu: selectors.gpu.value || null,
    ram: selectors.ram.value || null,
    ssd: selectors.ssd.value || null,
    psu: selectors.psu.value || null,
    motherboard: selectors.motherboard.value || null,
  };
}

async function updateSummary() {
  const parts = chosenPartIds();
  if (Object.values(parts).every(value => !value)) {
    latestSummary = null;
    renderSummary(null);
    return;
  }

  latestSummary = await getJson("/api/build/summary", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parts }),
  });

  renderSummary(latestSummary);
}

function renderMessages(summary) {
  const messages = document.getElementById("messages");
  messages.innerHTML = "";

  if (!summary) return;

  for (const error of summary.errors || []) {
    const div = document.createElement("div");
    div.className = "message error";
    div.textContent = error;
    messages.appendChild(div);
  }

  for (const warning of summary.warnings || []) {
    const div = document.createElement("div");
    div.className = "message warning";
    div.textContent = warning;
    messages.appendChild(div);
  }
}

function renderSummary(summary) {
  const status = document.getElementById("status");
  const specList = document.getElementById("spec-list");
  const copyBtn = document.getElementById("copy-btn");
  const downloadBtn = document.getElementById("download-btn");

  renderMessages(summary);

  if (!summary || !summary.parts || summary.parts.length === 0) {
    status.textContent = "Incomplete";
    status.className = "status neutral";
    specList.className = "spec-list empty";
    specList.textContent = "Select parts to generate your spec sheet.";
    document.getElementById("total-price").textContent = "€0.00";
    document.getElementById("power-draw").textContent = "0W";
    document.getElementById("recommended-psu").textContent = "0W";
    copyBtn.disabled = true;
    downloadBtn.disabled = true;
    return;
  }

  status.textContent = summary.valid ? "Compatible" : "Needs changes";
  status.className = summary.valid ? "status good" : "status bad";

  specList.className = "spec-list";
  specList.innerHTML = "";

  for (const part of summary.parts) {
    const row = document.createElement("div");
    row.className = "spec-row";
    row.innerHTML = `<span>${part.type}</span><strong>${part.name}</strong><em>${euro(part.price)}</em>`;
    specList.appendChild(row);
  }

  document.getElementById("total-price").textContent = euro(summary.total_price);
  document.getElementById("power-draw").textContent = `${summary.total_power_draw || 0}W`;
  document.getElementById("recommended-psu").textContent = `${summary.recommended_psu_watts || 0}W`;

  copyBtn.disabled = !summary.valid;
  downloadBtn.disabled = !summary.valid;
}

function specSheetText() {
  if (!latestSummary) return "";

  const lines = [
    "PC BUILD SPEC SHEET",
    "===================",
    "",
    ...latestSummary.parts.map(part => `${part.type}: ${part.name} - ${euro(part.price)}`),
    "",
    `Total Price: ${euro(latestSummary.total_price)}`,
    `Estimated Power Draw: ${latestSummary.total_power_draw}W`,
    `Recommended PSU: ${latestSummary.recommended_psu_watts}W`,
  ];

  return lines.join("\n");
}

async function copySpecSheet() {
  await navigator.clipboard.writeText(specSheetText());
  alert("Spec sheet copied");
}

function downloadSpecSheet() {
  const blob = new Blob([specSheetText()], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "pc-spec-sheet.txt";
  link.click();
  URL.revokeObjectURL(url);
}

selectors.category.addEventListener("change", loadPartsForCategory);
selectors.cpu.addEventListener("change", loadCompatibleMotherboards);

for (const key of ["gpu", "ram", "ssd", "psu", "motherboard"]) {
  selectors[key].addEventListener("change", updateSummary);
}

document.getElementById("copy-btn").addEventListener("click", copySpecSheet);
document.getElementById("download-btn").addEventListener("click", downloadSpecSheet);

for (const key of ["cpu", "gpu", "ram", "ssd", "psu", "motherboard"]) {
  resetSelect(selectors[key], `Select ${key}`);
}
