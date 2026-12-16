<template>
  <div data-testid="settings-pipelines" class="space-y-5">
    <p class="text-sm text-zinc-500 dark:text-zinc-400">
      Administra etapas sin alterar su identidad: <code>key</code> y
      <code>outcome</code> permanecen estables al renombrar o reordenar.
    </p>
    <p
      v-if="error"
      role="alert"
      class="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300"
    >
      {{ error }}
    </p>
    <p
      v-if="message"
      role="status"
      class="rounded-lg bg-green-50 p-3 text-sm text-green-700 dark:bg-green-900/20 dark:text-green-300"
    >
      {{ message }}
    </p>

    <div class="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
      <label class="block text-sm">
        <span class="mb-1 block font-medium">Pipeline</span>
        <select
          v-model="selectedPipelineId"
          aria-label="Pipeline"
          class="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 dark:border-zinc-600 dark:bg-[#111111]"
          @change="selectPipeline"
        >
          <option
            v-for="pipeline in pipelines"
            :key="pipeline.id"
            :value="pipeline.id"
          >
            {{ pipeline.nombre }}
          </option>
        </select>
      </label>
      <button
        v-if="selectedPipeline"
        type="button"
        class="rounded-lg border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-600"
        @click="savePipeline"
      >
        Guardar nombre
      </button>
    </div>
    <input
      v-if="selectedPipeline"
      v-model="pipelineNameDraft"
      aria-label="Nombre del pipeline"
      class="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-600 dark:bg-[#111111]"
    />

    <form
      class="flex gap-2"
      data-testid="new-pipeline-form"
      @submit.prevent="createPipeline"
    >
      <input
        v-model="newPipelineName"
        required
        placeholder="Nuevo pipeline"
        aria-label="Nuevo pipeline"
        class="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-600 dark:bg-[#111111]"
      />
      <button
        type="submit"
        class="rounded-lg bg-zinc-900 px-3 py-2 text-sm text-white dark:bg-zinc-100 dark:text-zinc-900"
      >
        Crear pipeline
      </button>
    </form>

    <form
      class="grid gap-2 rounded-xl bg-zinc-50 p-3 dark:bg-[#111111]/60 md:grid-cols-2 lg:grid-cols-5"
      data-testid="new-stage-form"
      @submit.prevent="createStage"
    >
      <input
        v-model="newStage.nombre"
        required
        placeholder="Nombre de etapa"
        aria-label="Nombre de etapa"
        data-testid="new-stage-name"
        class="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-600 dark:bg-[#111111]"
      />
      <input
        v-model="newStage.key"
        placeholder="key (auto si vacía)"
        aria-label="Key de etapa"
        data-testid="new-stage-key"
        class="rounded-lg border border-zinc-300 bg-white px-3 py-2 font-mono text-sm dark:border-zinc-600 dark:bg-[#111111]"
      />
      <select
        v-model="newStage.outcome"
        aria-label="Outcome"
        class="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-600 dark:bg-[#111111]"
      >
        <option value="open">open</option>
        <option value="won">won</option>
        <option value="lost">lost</option>
      </select>
      <input
        v-model.number="newStage.probabilidad"
        type="number"
        min="0"
        max="100"
        aria-label="Probabilidad"
        class="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-600 dark:bg-[#111111]"
      />
      <button
        type="submit"
        :disabled="!selectedPipelineId || saving"
        class="rounded-lg bg-zinc-900 px-3 py-2 text-sm text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
      >
        Añadir etapa
      </button>
    </form>

    <div v-if="loading" class="py-4 text-sm text-zinc-500">
      Cargando etapas…
    </div>
    <ul
      v-else
      class="divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-zinc-700 dark:border-zinc-700"
    >
      <li
        v-for="(stage, index) in stages"
        :key="stage.id"
        :data-stage-id="stage.id"
        class="space-y-3 p-4"
        :class="{ 'opacity-60': !stage.activo }"
      >
        <div class="flex flex-wrap items-center gap-2">
          <div class="min-w-0 flex-1">
            <template v-if="edits[stage.id]">
              <div class="grid gap-2 md:grid-cols-[1fr_100px_100px]">
                <input
                  v-model="edits[stage.id].nombre"
                  :data-testid="`stage-name-${stage.id}`"
                  aria-label="Nombre editable"
                  class="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-600 dark:bg-[#111111]"
                />
                <input
                  v-model="edits[stage.id].color"
                  type="color"
                  aria-label="Color"
                  class="h-10 w-full rounded border border-zinc-300 bg-white dark:border-zinc-600 dark:bg-[#111111]"
                />
                <input
                  v-model.number="edits[stage.id].probabilidad"
                  type="number"
                  min="0"
                  max="100"
                  aria-label="Probabilidad editable"
                  class="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-600 dark:bg-[#111111]"
                />
              </div>
            </template>
            <template v-else>
              <span class="font-medium">{{ stage.nombre }}</span>
              <span class="ml-2 font-mono text-xs text-zinc-500">{{
                stage.key
              }}</span>
            </template>
            <div class="mt-1 text-xs text-zinc-500">
              {{ stage.outcome }} · orden {{ stage.orden }} ·
              {{ stage.usageCount || 0 }} oportunidades
              <span v-if="stage.esInicial">· inicial</span>
              <span v-if="!stage.activo">· inactiva</span>
            </div>
          </div>
          <button
            type="button"
            :disabled="index === 0 || saving"
            :data-testid="`move-up-${stage.id}`"
            aria-label="Subir etapa"
            class="rounded border px-2 py-1 text-xs disabled:opacity-30"
            @click="moveStage(index, -1)"
          >
            ↑
          </button>
          <button
            type="button"
            :disabled="index === stages.length - 1 || saving"
            :data-testid="`move-down-${stage.id}`"
            aria-label="Bajar etapa"
            class="rounded border px-2 py-1 text-xs disabled:opacity-30"
            @click="moveStage(index, 1)"
          >
            ↓
          </button>
          <button
            v-if="!edits[stage.id]"
            type="button"
            :data-testid="`edit-stage-${stage.id}`"
            class="rounded border px-3 py-1.5 text-xs"
            @click="startEdit(stage)"
          >
            Editar
          </button>
          <button
            v-else
            type="button"
            :data-testid="`save-stage-${stage.id}`"
            class="rounded bg-zinc-900 px-3 py-1.5 text-xs text-white dark:bg-zinc-100 dark:text-zinc-900"
            @click="saveStage(stage)"
          >
            Guardar
          </button>
          <button
            type="button"
            :data-testid="`toggle-stage-${stage.id}`"
            class="rounded border px-3 py-1.5 text-xs"
            @click="requestToggle(stage)"
          >
            {{ stage.activo ? "Desactivar" : "Activar" }}
          </button>
        </div>
        <div
          v-if="reassignOpen[stage.id]"
          class="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 p-3 dark:bg-amber-900/20"
        >
          <label class="text-xs" :for="`reassign-${stage.id}`"
            >Reasignar oportunidades a</label
          >
          <select
            :id="`reassign-${stage.id}`"
            v-model="reassignTargets[stage.id]"
            :data-testid="`reassign-stage-${stage.id}`"
            class="rounded border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-600 dark:bg-[#111111]"
          >
            <option value="">Selecciona etapa activa…</option>
            <option
              v-for="target in reassignmentOptions(stage)"
              :key="target.id"
              :value="target.id"
            >
              {{ target.nombre }} ({{ target.key }})
            </option>
          </select>
          <button
            type="button"
            :data-testid="`confirm-toggle-stage-${stage.id}`"
            :disabled="!reassignTargets[stage.id]"
            class="rounded bg-amber-700 px-3 py-1.5 text-xs text-white disabled:opacity-40"
            @click="toggleStage(stage)"
          >
            Confirmar desactivación
          </button>
        </div>
      </li>
      <li v-if="!stages.length" class="p-4 text-sm text-zinc-500">
        Sin etapas.
      </li>
    </ul>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from "vue";
import axios from "axios";

const pipelines = ref([]);
const selectedPipelineId = ref("");
const pipelineNameDraft = ref("");
const stages = ref([]);
const loading = ref(false);
const saving = ref(false);
const error = ref("");
const message = ref("");
const newPipelineName = ref("");
const edits = reactive({});
const reassignOpen = reactive({});
const reassignTargets = reactive({});
const newStage = ref({
  nombre: "",
  key: "",
  outcome: "open",
  probabilidad: 50,
});
const selectedPipeline = computed(() =>
  pipelines.value.find((p) => p.id === selectedPipelineId.value),
);
const rows = (data) => (Array.isArray(data) ? data : data?.data || []);

async function loadStages() {
  if (!selectedPipelineId.value) {
    stages.value = [];
    return;
  }
  loading.value = true;
  try {
    const { data } = await axios.get(
      `/api/pipeline-stages?pipelineId=${selectedPipelineId.value}&includeInactive=1`,
    );
    stages.value = rows(data)
      .slice()
      .sort((a, b) => a.orden - b.orden);
  } catch (e) {
    error.value = e.response?.data?.error || "No se pudieron cargar las etapas";
  } finally {
    loading.value = false;
  }
}

function selectPipeline() {
  pipelineNameDraft.value = selectedPipeline.value?.nombre || "";
  loadStages();
}

async function loadPipelines() {
  const { data } = await axios.get("/api/pipelines");
  pipelines.value = rows(data);
  if (!selectedPipelineId.value && pipelines.value.length) {
    selectedPipelineId.value = pipelines.value[0].id;
    pipelineNameDraft.value = pipelines.value[0].nombre;
  }
  await loadStages();
}

async function createPipeline() {
  saving.value = true;
  error.value = "";
  try {
    const { data } = await axios.post("/api/pipelines", {
      nombre: newPipelineName.value,
    });
    newPipelineName.value = "";
    await loadPipelines();
    selectedPipelineId.value = data.id;
    selectPipeline();
  } catch (e) {
    error.value = e.response?.data?.error || "No se pudo crear el pipeline";
  } finally {
    saving.value = false;
  }
}

async function savePipeline() {
  if (!selectedPipeline.value) return;
  saving.value = true;
  error.value = "";
  try {
    await axios.put(`/api/pipelines/${selectedPipelineId.value}`, {
      nombre: pipelineNameDraft.value,
    });
    message.value = "Pipeline actualizado";
    await loadPipelines();
  } catch (e) {
    error.value =
      e.response?.data?.error || "No se pudo actualizar el pipeline";
  } finally {
    saving.value = false;
  }
}

async function createStage() {
  saving.value = true;
  error.value = "";
  try {
    const payload = {
      pipelineId: selectedPipelineId.value,
      nombre: newStage.value.nombre,
      outcome: newStage.value.outcome,
      probabilidad: newStage.value.probabilidad,
      orden: Math.max(0, ...stages.value.map((s) => Number(s.orden) || 0)) + 1,
    };
    if (newStage.value.key.trim()) payload.key = newStage.value.key.trim();
    await axios.post("/api/pipeline-stages", payload);
    newStage.value = { nombre: "", key: "", outcome: "open", probabilidad: 50 };
    message.value = "Etapa creada";
    await loadStages();
  } catch (e) {
    error.value = e.response?.data?.error || "No se pudo crear la etapa";
  } finally {
    saving.value = false;
  }
}

function startEdit(stage) {
  edits[stage.id] = {
    nombre: stage.nombre,
    color: stage.color || "#4d7c0f",
    probabilidad: stage.probabilidad,
  };
}

async function saveStage(stage) {
  saving.value = true;
  error.value = "";
  try {
    await axios.put(`/api/pipeline-stages/${stage.id}`, { ...edits[stage.id] });
    delete edits[stage.id];
    message.value = "Etapa actualizada";
    await loadStages();
  } catch (e) {
    error.value = e.response?.data?.error || "No se pudo actualizar la etapa";
  } finally {
    saving.value = false;
  }
}

async function moveStage(index, delta) {
  const target = index + delta;
  if (target < 0 || target >= stages.value.length) return;
  const ids = stages.value.map((stage) => stage.id);
  [ids[index], ids[target]] = [ids[target], ids[index]];
  saving.value = true;
  error.value = "";
  try {
    await axios.put(
      `/api/pipelines/${selectedPipelineId.value}/stages/reorder`,
      { stageIds: ids },
    );
    await loadStages();
  } catch (e) {
    error.value = e.response?.data?.error || "No se pudo reordenar";
  } finally {
    saving.value = false;
  }
}

function reassignmentOptions(stage) {
  return stages.value.filter(
    (target) => target.id !== stage.id && target.activo,
  );
}

function requestToggle(stage) {
  if (stage.activo && Number(stage.usageCount) > 0 && !reassignOpen[stage.id]) {
    reassignOpen[stage.id] = true;
    reassignTargets[stage.id] = "";
    return;
  }
  toggleStage(stage);
}

async function toggleStage(stage) {
  if (
    stage.activo &&
    Number(stage.usageCount) > 0 &&
    !reassignTargets[stage.id]
  )
    return;
  saving.value = true;
  error.value = "";
  try {
    const payload = { activo: !stage.activo };
    if (stage.activo && reassignTargets[stage.id])
      payload.reassignStageId = reassignTargets[stage.id];
    await axios.put(`/api/pipeline-stages/${stage.id}`, payload);
    reassignOpen[stage.id] = false;
    reassignTargets[stage.id] = "";
    message.value = stage.activo ? "Etapa desactivada" : "Etapa activada";
    await loadStages();
  } catch (e) {
    error.value =
      e.response?.data?.error || "No se pudo cambiar el estado de la etapa";
  } finally {
    saving.value = false;
  }
}

onMounted(async () => {
  try {
    await loadPipelines();
  } catch (e) {
    error.value =
      e.response?.data?.error || "No se pudieron cargar los pipelines";
  }
});
</script>
