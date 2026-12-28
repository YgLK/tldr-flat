import { messageOf } from "./messages.ts";
import { addDownloaded, loadSettings, removeDownloaded, setActive, type Settings } from "./settings.ts";
import { isModelId, type ModelId } from "./student.ts";
import { deleteWeights, downloadWeights } from "./weights.ts";

let settings: Settings = { active: null, downloaded: [] };
let hasGpu = true;
const draw: (() => void)[] = [];
const update = () => draw.forEach((f) => f());

const rules = document.getElementById("rules") as HTMLInputElement;
rules.addEventListener("change", () => void setActive(null));
draw.push(() => void (rules.checked = settings.active === null));

for (const row of document.querySelectorAll<HTMLElement>("[data-model]")) {
  const id = row.dataset.model;
  if (!isModelId(id)) throw new Error(`options.html: unknown model ${id}`);
  const radio = row.querySelector("input")!, button = row.querySelector("button")!, bar = row.querySelector("progress")!;
  const note = row.querySelector<HTMLElement>(".note")!;
  const downloadLabel = button.textContent;
  let running: AbortController | null = null;

  draw.push(() => {
    const downloaded = settings.downloaded.includes(id);
    radio.checked = settings.active === id;
    radio.disabled = !downloaded || !hasGpu;
    button.textContent = running ? "Anuluj" : downloaded ? "Usuń z dysku" : downloadLabel;
    button.disabled = !downloaded && !hasGpu;
    bar.hidden = !running;
  });

  async function download(model: ModelId): Promise<void> {
    running = new AbortController();
    const { signal } = running;
    bar.removeAttribute("value"); // moving, but with no share yet
    note.textContent = "Pobieranie… Nie zamykaj tej karty.";
    update();
    try {
      await downloadWeights(model, signal, (share) => {
        bar.value = share;
        note.textContent = `Pobieranie… ${Math.floor(share * 100)}%. Nie zamykaj tej karty.`;
      });
      await addDownloaded(model);
      await deleteWeights(model, { keepCurrent: true });
      note.textContent = "";
    } catch (e) {
      if (signal.aborted) await deleteWeights(model);
      note.textContent = signal.aborted ? "" : `Nie udało się: ${messageOf(e)}. Kolejna próba zacznie od miejsca przerwania.`;
    }
    running = null;
    update();
  }

  radio.addEventListener("change", () => void setActive(id));
  button.addEventListener("click", async () => {
    if (running) return running.abort();
    if (!settings.downloaded.includes(id)) return download(id);
    await removeDownloaded(id);
    await deleteWeights(id);
  });
  addEventListener("beforeunload", (e) => running && e.preventDefault());
}

async function reload() {
  settings = await loadSettings();
  update();
}
chrome.storage.onChanged.addListener(() => void reload());
void reload();

// Both models need 16-bit floats in WebGPU shaders.
type Gpu = { requestAdapter(): Promise<{ features: Set<string> } | null> };
void (async () => {
  const adapter = await (navigator as { gpu?: Gpu }).gpu?.requestAdapter();
  hasGpu = adapter?.features.has("shader-f16") ?? false;
  document.getElementById("gpu")!.hidden = hasGpu;
  update();
})();
