<template>
  <div class="min-h-screen bg-zinc-50 dark:bg-zinc-900 p-6">
    <header class="mb-6 flex items-end justify-between flex-wrap gap-3">
      <div>
        <h1
          class="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100"
        >
          Pipeline
        </h1>
      </div>
      <div class="flex items-center gap-3 flex-wrap">
        <Select
          v-model="alcance"
          name="alcance"
          aria-label="Alcance de oportunidades"
          @change="fetchData"
        >
          <option value="">Todas</option>
          <option value="mio">Mías</option>
          <option value="equipo">Mi equipo</option>
        </Select>
        <Select
          v-model="filtroStage"
          name="filtroStage"
          title="Filtrar por etapa"
          aria-label="Filtrar por etapa"
        >
          <option value="">Todas las etapas</option>
          <option v-for="s in stages" :key="s.id" :value="s.id">
            {{ s.nombre }}
          </option>
        </Select>
      </div>
      <div class="flex gap-2">
        <Btn
          href="/api/oportunidades/export"
          variant="icon"
          title="Exportar CSV"
          aria-label="Exportar CSV"
        >
          <Icon name="download" class="h-4 w-4" />
        </Btn>
        <Btn
          @click="showNewOportunidad = true"
          variant="primary"
          title="Nueva Oportunidad"
          aria-label="Nueva Oportunidad"
        >
          + Nueva Oportunidad
        </Btn>
      </div>
    </header>
    <div
      class="gap-3 max-md:flex max-md:overflow-x-auto max-md:pb-2 max-md:snap-x md:grid md:grid-cols-3 md:overflow-visible xl:grid-cols-5"
      data-testid="pipeline-board"
    >
      <div
        v-for="stage in stagesVisibles"
        :key="stage.id"
        data-testid="pipeline-column"
        :data-stage="stage.id"
        class="p-3 rounded-xl flex flex-col border max-md:min-w-[260px] max-md:snap-start"
        :style="{
          backgroundColor: `color-mix(in srgb, ${getStageColor(stage)} 9%, var(--card))`,
          borderColor: 'var(--card-border)',
          minHeight: '400px',
        }"
      >
        <div class="flex items-center gap-2 mb-3">
          <span
            class="w-2 h-2 rounded-full flex-shrink-0"
            :style="{ backgroundColor: getStageColor(stage) }"
          />
          <h2
            class="pipeline-column-name font-semibold text-sm text-zinc-900 dark:text-zinc-100 truncate flex-1"
          >
            {{ stage.nombre }}
          </h2>
          <span
            class="text-xs font-bold tabular-nums text-zinc-600 dark:text-zinc-400"
            >{{ oportunidadesPorStage[stage.id]?.length || 0 }}</span
          >
        </div>
        <div
          v-auto-animate
          class="space-y-1.5 flex-1 overflow-y-auto rounded-lg transition-colors"
          tabindex="0"
          role="region"
          :aria-label="'Columna ' + stage.nombre"
          :class="
            dropTarget === stage.id && draggedOportunidad
              ? 'ring-2 ring-inset ring-[#1d4ed8]/50 bg-[#1d4ed8]/5'
              : ''
          "
          @dragover.prevent="onDragOver(stage.id)"
          @dragleave="onDragLeave(stage.id)"
          @drop="onDrop(stage.id)"
        >
          <div
            v-for="opp in oportunidadesPorStage[stage.id] || []"
            :key="opp.id"
            class="p-2 rounded-lg bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 group relative transition-opacity"
            :class="[
              draggedOportunidad?.id === opp.id
                ? 'opacity-40 scale-[0.98]'
                : '',
              bloqueada(opp) ? 'cursor-default opacity-70' : 'cursor-grab',
            ]"
            :draggable="!bloqueada(opp)"
            @dragstart="onDragStart(opp, $event)"
            @dragend="onDragEnd"
          >
            <div class="flex items-center justify-between mb-1">
              <div
                class="font-medium text-xs truncate max-w-xs"
                :title="opp.nombre"
              >
                {{ opp.nombre }}
              </div>
              <span class="flex items-center gap-1">
                <span
                  class="h-2 w-2 rounded-full flex-shrink-0"
                  :class="
                    SALUD_ESTILO[
                      saludOportunidad(opp, getStage(opp.stageId)).nivel
                    ]
                  "
                  :title="textoSalud(opp)"
                />
                <span
                  class="text-[10px] px-1.5 py-0.5 rounded border border-zinc-200 bg-zinc-200/70 text-zinc-900 dark:border-zinc-600 dark:bg-zinc-700/60 dark:text-zinc-100"
                >
                  {{ opp.probabilidad ?? 50 }}%
                </span>
              </span>
            </div>
            <div class="text-[10px] text-zinc-800 dark:text-zinc-200">
              {{ formatCurrency(opp.importe) }}
            </div>
            <Badge
              v-if="opp.completadoEn"
              color="green"
              variant="pill"
              :dot="false"
              class="mt-1 text-[9px]"
              >Completado</Badge
            >
            <div class="flex gap-1 mt-1">
              <Btn
                v-if="!bloqueada(opp)"
                variant="icon"
                :title="
                  esEtapaCerrada(getStage(opp.stageId))
                    ? 'Cerrar como ganado'
                    : 'Cerrar negocio'
                "
                :aria-label="
                  esEtapaCerrada(getStage(opp.stageId))
                    ? 'Cerrar como ganado'
                    : 'Cerrar negocio'
                "
                :class="
                  esEtapaCerrada(getStage(opp.stageId))
                    ? 'text-green-600'
                    : 'text-blue-600'
                "
                @click="abrirCierre(opp)"
              >
                <Icon
                  :name="
                    esEtapaCerrada(getStage(opp.stageId))
                      ? 'completar'
                      : 'pipeline'
                  "
                  class="h-4 w-4"
                />
              </Btn>
              <select
                v-if="!bloqueada(opp)"
                class="ml-auto max-w-[110px] truncate rounded-lg border border-zinc-200 bg-white/70 px-1 py-0.5 text-[10px] text-zinc-600 dark:border-zinc-600 dark:bg-zinc-800/70 dark:text-zinc-300"
                :aria-label="'Mover ' + opp.nombre + ' a etapa'"
                :value="opp.stageId"
                @change="moverTeclado(opp, $event.target.value)"
              >
                <option value="" disabled>Mover a…</option>
                <option
                  v-for="s in stagesVisibles"
                  :key="s.id"
                  :value="s.id"
                  :disabled="s.id === opp.stageId"
                >
                  {{ s.nombre }}
                </option>
              </select>
            </div>
            <div
              v-if="opp.descripcion"
              class="absolute z-10 bottom-full left-0 mb-2 w-56 p-3 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs shadow-lg opacity-0 invisible group-hover:opacity-100 group-hover:visible group-focus-within:opacity-100 group-focus-within:visible transition-opacity pointer-events-none"
            >
              <p class="font-medium mb-1">{{ opp.nombre }}</p>
              <p class="opacity-80 text-[11px]">{{ opp.descripcion }}</p>
            </div>
          </div>
          <div
            v-if="(oportunidadesPorStage[stage.id] || []).length === 0"
            class="p-3 text-center text-xs text-zinc-600 dark:text-zinc-400"
          >
            Sin oportunidades
          </div>
        </div>
      </div>
    </div>

    <!-- Modal Nueva Oportunidad -->
    <Modal :open="showNewOportunidad" @close="showNewOportunidad = false">
      <template #title>
        <h2 class="text-xl font-bold mb-4">Nueva Oportunidad</h2>
      </template>
      <form @submit.prevent="crearOportunidad" class="space-y-4">
        <Field label="Pipeline">
          <Select
            v-model="nuevaOportunidad.pipelineId"
            name="pipelineId"
            required
            class="w-full"
          >
            <option value="">Seleccionar pipeline</option>
            <option v-for="p in pipelines" :key="p.id" :value="p.id">
              {{ p.nombre }}
            </option>
          </Select>
        </Field>
        <Field label="Etapa">
          <Select
            v-model="nuevaOportunidad.stageId"
            name="stageId"
            required
            class="w-full"
          >
            <option value="">Seleccionar etapa</option>
            <option v-for="s in stages" :key="s.id" :value="s.id">
              {{ s.nombre }}
            </option>
          </Select>
        </Field>
        <Field label="Nombre">
          <Input
            v-model="nuevaOportunidad.nombre"
            name="nombre"
            type="text"
            required
            class="w-full"
          />
        </Field>
        <div>
          <label class="block text-sm mb-1">Importe</label>
          <input
            v-model.number="nuevaOportunidad.importe"
            name="importe"
            type="number"
            min="0"
            class="w-full px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-700 text-sm focus-ring"
            @focus="onImporteFocus"
          />
        </div>
        <Field label="Descripción">
          <Input
            v-model="nuevaOportunidad.descripcion"
            multiline
            :rows="3"
            class="w-full"
          />
        </Field>
        <CustomFields entidad="oportunidad" v-model="nuevaOportunidad.custom" />
        <div class="flex gap-2 pt-4">
          <Btn
            type="button"
            variant="outline"
            class="flex-1"
            @click="showNewOportunidad = false"
            >Cancelar</Btn
          >
          <Btn
            type="submit"
            class="flex-1"
            :disabled="creando"
            :loading="creando"
            >{{ creando ? "Creando..." : "Crear" }}</Btn
          >
        </div>
      </form>
    </Modal>

    <!-- Modal Cierre Oportunidad (Ganado/Perdido) -->
    <Modal
      :open="showCloseModal"
      @close="showCloseModal = false"
      max-width="max-w-md"
    >
      <template #title>
        <h2 class="text-xl font-bold mb-4">
          {{
            closeTipo === "ganado"
              ? "Cerrar como Ganado"
              : "Cerrar como Perdido"
          }}
        </h2>
      </template>
      <form @submit.prevent="cerrarOportunidad" class="space-y-4">
        <Field label="Motivo (obligatorio)">
          <Input
            v-model="closeForm.motivo"
            type="text"
            required
            class="w-full"
            placeholder="Ej: Cliente firmó contrato / Cliente eligió competencia"
          />
        </Field>
        <Field label="Probabilidad final">
          <input
            v-model.number="closeForm.probabilidad"
            type="number"
            min="0"
            max="100"
            :disabled="true"
            class="w-full px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-600 bg-zinc-100 dark:bg-zinc-800"
          />
        </Field>
        <Field label="Importe final (opcional)">
          <input
            v-model.number="closeForm.importe"
            type="number"
            min="0"
            step="1000"
            class="w-full px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-700"
          />
        </Field>
        <div class="flex gap-2 pt-2">
          <Btn
            type="button"
            variant="ghost"
            class="flex-1"
            @click="showCloseModal = false"
            >Cancelar</Btn
          >
          <Btn
            type="submit"
            :variant="closeTipo === 'ganado' ? 'primary' : 'danger'"
            class="flex-1"
            :disabled="savingClose"
            :loading="savingClose"
            >{{
              savingClose
                ? "Guardando..."
                : closeTipo === "ganado"
                  ? "Cerrar Ganado"
                  : "Cerrar Perdido"
            }}</Btn
          >
        </div>
      </form>
    </Modal>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from "vue";
import axios from "axios";
import { toast } from "../utils/toast";
import { formatCurrency, loadCurrency } from "../utils/currency";
import { saludOportunidad, SALUD_ESTILO } from "../utils/salud";
import CustomFields from "../components/CustomFields.vue";
import Btn from "../components/Btn.vue";
import Badge from "../components/Badge.vue";
import Card from "../components/Card.vue";
import Modal from "../components/Modal.vue";
import Field from "../components/Field.vue";
import Input from "../components/Input.vue";
import Select from "../components/Select.vue";
import Icon from "../components/Icon.vue";

const stages = ref([]);
const oportunidades = ref([]);
const pipelines = ref([]);
const cargando = ref(true);
const alcance = ref("");
const filtroStage = ref("");
const showNewOportunidad = ref(false);
const creando = ref(false);

const showCloseModal = ref(false);
const savingClose = ref(false);
const closeTipo = ref("ganado");
const closing = ref(null);
const closeForm = ref({
  motivo: "",
  probabilidad: 100,
  importe: null,
});

const nuevaOportunidad = ref({
  nombre: "",
  pipelineId: "",
  stageId: "",
  importe: 0,
  ivaIncluido: false,
  descripcion: "",
  custom: {},
});

const onImporteFocus = () => {
  if (nuevaOportunidad.value.importe === 0) {
    nuevaOportunidad.value.importe = "";
  }
};

const stagesVisibles = computed(() =>
  filtroStage.value
    ? stages.value.filter((s) => s.id === filtroStage.value)
    : stages.value,
);

const oportunidadesPorStage = computed(() => {
  const grouped = {};
  stages.value.forEach((s) => (grouped[s.id] = []));
  oportunidades.value.forEach((o) => {
    if (grouped[o.stageId]) grouped[o.stageId].push(o);
  });
  return grouped;
});

const draggedOportunidad = ref(null);
const dropTarget = ref(null);

const stageColorMap = {
  prospeccion: "#3b82f6",
  calificacion: "#0ea5e9",
  reunion: "#8b5cf6",
  "reunion/demostracion": "#8b5cf6",
  demostracion: "#8b5cf6",
  demo: "#8b5cf6",
  propuesta: "#f59e0b",
  negociacion: "#f97316",
  ganado: "#22c55e",
  won: "#22c55e",
  closed: "#22c55e",
  perdido: "#991b1b",
  perdida: "#991b1b",
  lost: "#991b1b",
  postventa: "#14b8a6",
  "post-venta": "#14b8a6",
  // Nombres viejos (compatibilidad durante la migración)
  nuevo: "#3b82f6",
  calificado: "#0ea5e9",
};

const getStageColor = (stage) => {
  const name = stage.nombre
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  return stage.color || stageColorMap[name] || "#3b82f6";
};

const nombreNorm = (s) =>
  (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

const esEtapaCerrada = (stage) =>
  stage?.outcome
    ? stage.outcome !== "open"
    : stage?.esFinal ||
      ["ganado", "won", "closed", "perdido", "lost", "perdida"].includes(
        nombreNorm(stage?.nombre),
      );

const bloqueada = (opp) => {
  if (opp.completadoEn) return true;
  const st = stages.value.find((s) => s.id === opp.stageId);
  return esEtapaCerrada(st);
};

const getStage = (stageId) => stages.value.find((s) => s.id === stageId);

const abrirCierre = (opp) => {
  const st = stages.value.find((s) => s.id === opp.stageId);
  const esGan = st?.outcome
    ? st.outcome === "won"
    : ["ganado", "won", "closed"].includes(nombreNorm(st?.nombre));
  closeTipo.value = esGan ? "ganado" : "perdido";
  closing.value = opp;
  closeForm.value = {
    motivo: "",
    probabilidad: esGan ? 100 : 0,
    importe: opp.importe || null,
  };
  showCloseModal.value = true;
};

const cerrarOportunidad = async () => {
  if (!closeForm.value.motivo.trim()) {
    toast.error("El motivo es obligatorio");
    return;
  }
  if (!closing.value) return;
  savingClose.value = true;
  try {
    const body = {
      estadoCierre: closeTipo.value,
      motivoGanado:
        closeTipo.value === "ganado" ? closeForm.value.motivo : null,
      motivoPerdido:
        closeTipo.value === "perdido" ? closeForm.value.motivo : null,
      probabilidad: closeForm.value.probabilidad,
      importe: closeForm.value.importe ?? closing.value.importe,
      completadoEn: new Date().toISOString(),
    };
    const outcome = closeTipo.value === "ganado" ? "won" : "lost";
    const targetStage =
      stages.value.find(
        (stage) =>
          stage.id === closing.value.stageId && stage.outcome === outcome,
      ) ||
      stages.value.find(
        (stage) => stage.outcome === outcome && stage.activo !== false,
      );
    if (targetStage) body.stageId = targetStage.id;
    await axios.put(`/api/oportunidades/${closing.value.id}`, body);
    showCloseModal.value = false;
    closing.value = null;
    closeForm.value.motivo = "";
    await fetchData();
    toast.exito(
      closeTipo.value === "ganado"
        ? "Oportunidad ganada"
        : "Oportunidad perdida",
    );
  } catch (e) {
    toast.error(e.response?.data?.error || "Error al cerrar");
  } finally {
    savingClose.value = false;
  }
};

const hexToRgb = (hex) => {
  const h = hex.replace("#", "");
  return {
    r: parseInt(h.substring(0, 2), 16),
    g: parseInt(h.substring(2, 4), 16),
    b: parseInt(h.substring(4, 6), 16),
  };
};

const getStagePastelColor = (stage) => {
  const hex = getStageColor(stage);
  const { r, g, b } = hexToRgb(hex);
  return `rgb(${Math.round(r + (255 - r) * 0.7)}, ${Math.round(g + (255 - g) * 0.7)}, ${Math.round(b + (255 - b) * 0.7)})`;
};

const getStageTextColor = (stage) => {
  const hex = getStageColor(stage);
  const { r, g, b } = hexToRgb(hex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? "#374151" : "#ffffff";
};

const fetchData = async () => {
  try {
    const [stagesRes, oppsRes, pipelinesRes] = await Promise.all([
      axios.get("/api/pipeline-stages"),
      axios.get("/api/oportunidades", {
        params: alcance.value
          ? { alcance: alcance.value, limit: 200 }
          : { limit: 200 },
      }),
      axios.get("/api/pipelines"),
    ]);
    stages.value = stagesRes.data.data || stagesRes.data;
    oportunidades.value = oppsRes.data.data || oppsRes.data;
    pipelines.value = pipelinesRes.data.data || pipelinesRes.data;
  } catch (e) {
    console.error("Error fetching data:", e);
    toast.error("Error al cargar el pipeline");
  } finally {
    cargando.value = false;
  }
};

const crearOportunidad = async () => {
  if (
    !nuevaOportunidad.value.nombre ||
    !nuevaOportunidad.value.pipelineId ||
    !nuevaOportunidad.value.stageId
  ) {
    toast.error("Complete los campos obligatorios");
    return;
  }
  creando.value = true;
  try {
    const payload = {
      ...nuevaOportunidad.value,
      importe: Math.max(
        0,
        Math.round(Number(nuevaOportunidad.value.importe) || 0),
      ),
    };
    const response = await axios.post("/api/oportunidades", payload);
    oportunidades.value.push(response.data.data || response.data);
    showNewOportunidad.value = false;
    nuevaOportunidad.value = {
      nombre: "",
      pipelineId: "",
      stageId: "",
      importe: 0,
      ivaIncluido: false,
      descripcion: "",
      custom: {},
    };
  } catch (e) {
    console.error("Error creating oportunidad:", e);
    toast.error("Error al crear oportunidad");
  } finally {
    creando.value = false;
  }
};

const onDragStart = (opp, event) => {
  if (bloqueada(opp)) return;
  draggedOportunidad.value = opp;
  dropTarget.value = null;
  if (event?.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(opp.id));
  }
};

const onDragEnd = () => {
  draggedOportunidad.value = null;
  dropTarget.value = null;
};

const onDragOver = (stageId) => {
  if (draggedOportunidad.value) dropTarget.value = stageId;
};

const onDragLeave = (stageId) => {
  if (dropTarget.value === stageId) dropTarget.value = null;
};

// Alternativa por teclado al drag-and-drop (accesibilidad).
const moverTeclado = async (opp, stageId) => {
  if (!stageId || bloqueada(opp) || opp.stageId === stageId) return;
  draggedOportunidad.value = opp;
  await onDrop(stageId);
};

// Texto del punto de salud para tooltip.
const textoSalud = (opp) => {
  const { nivel, dias } = saludOportunidad(opp, getStage(opp.stageId));
  if (nivel === "riesgo") return `En riesgo: ${dias} días sin movimiento`;
  if (nivel === "alerta") return `${dias} días sin movimiento`;
  return dias === 0 ? "Movimiento hoy" : `Al día (${dias} días)`;
};

const onDrop = async (stageId) => {
  const opp = draggedOportunidad.value;
  draggedOportunidad.value = null;
  dropTarget.value = null;
  if (!opp || opp.stageId === stageId) return;
  if (bloqueada(opp)) {
    toast.info("Oportunidad completada — usa Reabrir en Negocios para moverla");
    return;
  }
  try {
    const st = stages.value.find((s) => s.id === stageId);
    const name = (st?.nombre || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    const body = { stageId };
    const remainsWon = st?.outcome
      ? st.outcome === "won"
      : ["ganado", "won", "closed"].includes(name);
    if (opp.completadoEn && !remainsWon) {
      body.completadoEn = null;
    }
    await axios.put(`/api/oportunidades/${opp.id}`, body);
    opp.stageId = stageId;
    if (body.completadoEn === null) opp.completadoEn = null;
  } catch (e) {
    console.error("Error moving oportunidad:", e);
    toast.error(e.response?.data?.error || "Error al mover la oportunidad");
    await fetchData();
  }
};

onMounted(async () => {
  await loadCurrency();
  await fetchData();
});
</script>

<style scoped>
[draggable="true"] {
  cursor: grab;
}
[draggable="true"]:active {
  cursor: grabbing;
}
</style>
