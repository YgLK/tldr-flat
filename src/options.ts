import { loadSettings, saveSettings } from "./settings.ts";
import { MODELS, isModelId } from "./student.ts";

const box = document.getElementById("models") as HTMLFieldSetElement;
const status = document.getElementById("status") as HTMLElement;

void loadSettings().then((s) => {
  for (const [id, m] of Object.entries(MODELS)) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "model";
    input.value = id;
    input.checked = id === s.model;
    input.addEventListener("change", async () => {
      if (!isModelId(input.value)) return;
      await saveSettings({ model: input.value });
      status.textContent = "Zapisano";
      setTimeout(() => (status.textContent = ""), 1500);
    });
    label.append(input, ` ${m.label}`);
    box.append(label);
  }
});

const gpu = document.getElementById("gpu") as HTMLElement;
void (async () => {
  const adapter = await (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu?.requestAdapter();
  if (!adapter) {
    gpu.className = "bad";
    gpu.textContent = "Ta przeglądarka nie udostępnia WebGPU, więc model nie zadziała.";
  }
})();
