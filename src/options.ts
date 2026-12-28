import type { DownloadState, OffscreenRequest, Request } from "./messages.ts";
import { loadSettings, removeDownloaded, setActive, type Settings } from "./settings.ts";
import { MODELS, isModelId, type ModelId } from "./student.ts";
import { deleteWeights } from "./weights.ts";

// Shares of badges fully right on the test set: docs/fine-tuning-results.md.
const RULES = { label: "Reguły (domyślnie)", about: "78% poprawnych, wynik od razu, nic do pobrania" };
const ABOUT: Record<ModelId, string> = {
  "lfm2.5-1.2b": "87% poprawnych, ok. 0,6 s na ogłoszenie",
  "qwen3-1.7b": "90% poprawnych, ok. 1 s na ogłoszenie, mocniej obciąża kartę graficzną",
};

const box = document.getElementById("extractors") as HTMLFieldSetElement;
let settings: Settings = { active: null, downloaded: [] };
let hasGpu = true;
/** What the offscreen page last said about each download. */
const downloads = new Map<ModelId, DownloadState>();
const redraw: (() => void)[] = [];
const update = () => redraw.forEach((f) => f());

function addRow(value: string, label: string, about: string): { row: HTMLElement; input: HTMLInputElement } {
  const row = document.createElement("div");
  row.className = "row";
  const input = Object.assign(document.createElement("input"), { type: "radio", name: "extractor", value, id: `x-${value}` });
  const name = Object.assign(document.createElement("label"), { htmlFor: input.id, textContent: label });
  row.append(input, name, Object.assign(document.createElement("span"), { className: "about", textContent: about }));
  box.append(row);
  return { row, input };
}

const rules = addRow("rules", RULES.label, RULES.about);
rules.input.addEventListener("change", () => void setActive(null));
redraw.push(() => (rules.input.checked = settings.active === null));

for (const id of Object.keys(MODELS).filter(isModelId)) {
  const { row, input } = addRow(id, `Model ${MODELS[id].label}`, ABOUT[id]);
  const button = Object.assign(document.createElement("button"), { type: "button" });
  const progress = Object.assign(document.createElement("progress"), { max: 1 });
  const state = Object.assign(document.createElement("span"), { className: "state" });
  state.setAttribute("role", "status");
  row.append(button, progress, state);
  input.addEventListener("change", () => void setActive(id));

  button.addEventListener("click", async () => {
    button.disabled = true;
    if (settings.downloaded.includes(id)) {
      await removeDownloaded(id);
      await deleteWeights(id);
    } else if (downloads.get(id)?.state === "running") {
      state.textContent = "Anulowanie…";
      const heard = await chrome.runtime.sendMessage({ target: "offscreen", type: "cancel-download", model: id } satisfies OffscreenRequest).catch(() => {});
      if (!heard) {
        downloads.delete(id); // the offscreen page is gone, and the download with it
        update();
      }
    } else {
      downloads.set(id, { type: "download-state", model: id, state: "running", phase: "download", progress: 0 });
      update();
      await chrome.runtime.sendMessage({ type: "download", model: id } satisfies Request).catch(() => {});
    }
  });

  redraw.push(() => {
    const d = downloads.get(id);
    const downloaded = settings.downloaded.includes(id);
    const running = !downloaded && d?.state === "running" ? d : null;
    input.checked = settings.active === id;
    input.disabled = !downloaded || !hasGpu;
    button.textContent = downloaded ? "Usuń z dysku" : running ? "Anuluj" : `Pobierz ${MODELS[id].megabytes} MB`;
    button.disabled = !downloaded && !running && !hasGpu;
    progress.hidden = !running;
    // Progress moves once per file of about 25 MB; until the first one the bar only shows that something is going on.
    if (running?.progress) progress.value = running.progress;
    else progress.removeAttribute("value");
    const failed = !downloaded && d?.state === "error";
    state.classList.toggle("bad", failed);
    state.textContent = running
      ? running.phase === "download" ? `Pobieranie… ${Math.floor(running.progress * 100)}%` : "Sprawdzanie modelu na karcie graficznej…"
      : failed ? `Nie udało się: ${d.message}. Kolejna próba zacznie od miejsca przerwania.` : "";
    state.hidden = !state.textContent;
  });
}

chrome.runtime.onMessage.addListener((msg: DownloadState | Request) => {
  if (msg?.type === "download-state") {
    downloads.set(msg.model, msg);
    update();
  }
  return false;
});

const reload = async () => {
  settings = await loadSettings();
  update();
};
chrome.storage.onChanged.addListener(() => void reload());
void reload();
void (async () => {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  hasGpu = Boolean(await gpu?.requestAdapter());
  (document.getElementById("gpu") as HTMLElement).hidden = hasGpu;
  update();
})();
