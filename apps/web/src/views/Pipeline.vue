<template>
  <div class="min-h-screen bg-zinc-50 dark:bg-[#0a0a0a] p-6">
    <header class="mb-6 flex items-end justify-between flex-wrap gap-3">
      <div>
        <h1
          class="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100"
        >
          {{ opportunityTitle }}
        </h1>
      </div>
      <div class="flex items-center gap-3 flex-wrap">
        <Input
          v-model="filtroBusqueda"
          name="filtroBusqueda"
          type="search"
          placeholder="Buscar oportunidad..."
          aria-label="Buscar oportunidades"
          @input="fetchData"
        />
        <Select
          v-model="filtroPipeline"
          name="filtroPipeline"
          aria-label="Filtrar por pipeline"
          @change="onPipelineFilterChange"
        >
          <option value="">Todos los pipelines</option>
          <option v-for="p in pipelines" :key="p.id" :value="p.id">
            {{ p.nombre }}
          </option>
        </Select>
        <ScopeFilters
          v-model:alcance="alcance"
          v-model:propietario-id="filtroPropietario"
          :actor="actor"
          :users="ownerFilterOptions"
          @change="fetchData"
        />
        <Select
          v-model="filtroStage"
          name="filtroStage"
          title="Filtrar por etapa"
          aria-label="Filtrar por etapa"
          @change="fetchData"
        >
          <option value="">Todas las etapas</option>
          <option v-for="s in stagesVisibles" :key="s.id" :value="s.id">
            {{ s.nombre }}
          </option>
        </Select>
      </div>
      <div class="flex gap-2">
        <div
          class="flex rounded-lg border border-zinc-200 p-1 dark:border-zinc-700"
          role="group"
          aria-label="Vista de oportunidades"
        >
          <Btn
            data-testid="view-kanban"
            size="sm"
            :variant="vista === 'kanban' ? 'primary' : 'ghost'"
            :aria-pressed="vista === 'kanban'"
            @click="cambiarVista('kanban')"
          >
            Kanban
          </Btn>
          <Btn
            data-testid="view-table"
            size="sm"
            :variant="vista === 'tabla' ? 'primary' : 'ghost'"
            :aria-pressed="vista === 'tabla'"
            @click="cambiarVista('tabla')"
          >
            Tabla
          </Btn>
        </div>
        <Btn
          :href="opportunityExportHref"
          variant="icon"
          title="Exportar CSV"
          aria-label="Exportar CSV"
        >
          <Icon name="download" class="h-4 w-4" />
        </Btn>
        <Btn
          v-if="canEdit"
          @click="abrirCreacion"
          variant="primary"
          title="Nueva Oportunidad"
          aria-label="Nueva Oportunidad"
        >
          + Nueva Oportunidad
        </Btn>
      </div>
    </header>
    <div
      v-if="vista === 'kanban'"
      class="flex flex-nowrap gap-3 overflow-x-auto pb-3 snap-x"
      data-testid="pipeline-board"
    >
      <div
        v-for="stage in stagesVisibles"
        :key="stage.id"
        data-testid="pipeline-column"
        :data-stage="stage.id"
        class="p-3 rounded-xl flex flex-col border min-w-[280px] w-[280px] flex-shrink-0 snap-start"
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
              ? 'ring-2 ring-inset ring-[#3f6212]/50 bg-[#3f6212]/5'
              : ''
          "
          @dragover.prevent="onDragOver(stage.id)"
          @dragleave="onDragLeave(stage.id)"
          @drop="onDrop(stage.id)"
        >
          <div
            v-for="opp in oportunidadesPorStage[stage.id] || []"
            :key="opp.id"
            data-testid="opportunity-card"
            :data-opportunity-id="opp.id"
            class="p-2 rounded-lg bg-white dark:bg-[#111111] border border-zinc-200 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 group relative transition-opacity"
            :class="[
              draggedOportunidad?.id === opp.id
                ? 'opacity-40 scale-[0.98]'
                : '',
              !canEdit ? 'cursor-default' : 'cursor-grab',
            ]"
            :draggable="canEdit"
            @dragstart="onDragStart(opp, $event)"
            @dragend="onDragEnd"
          >
            <div class="flex items-center justify-between mb-1">
              <div
                class="font-medium text-xs truncate max-w-xs"
                :title="empresaLabel(opp.empresaId)"
              >
                {{ empresaLabel(opp.empresaId) }}
              </div>
              <span class="flex items-center gap-1">
                <span
                  data-testid="opportunity-health"
                  class="h-2 w-2 rounded-full flex-shrink-0"
                  :class="
                    SALUD_ESTILO[
                      saludOportunidad(opp, getStage(opp.stageId)).nivel
                    ]
                  "
                  :title="textoSalud(opp)"
                />
                <span
                  class="text-[10px] px-1.5 py-0.5 rounded border border-zinc-200 bg-zinc-200/70 text-zinc-900 dark:border-zinc-600 dark:bg-[#1a1a1a]/60 dark:text-zinc-100"
                >
                  {{ opp.probabilidad ?? 50 }}%
                </span>
              </span>
            </div>
            <div
              class="mt-1 truncate text-xs font-semibold"
              :title="opp.nombre"
            >
              {{ opp.nombre }}
            </div>
            <div
              class="mt-1 truncate text-[10px] text-zinc-600 dark:text-zinc-300"
            >
              Propietario: {{ ownerLabel(opp) }}
            </div>
            <div class="text-[10px] text-zinc-800 dark:text-zinc-200">
              {{ formatCurrency(opp.importe) }}
            </div>
            <div
              class="mt-1 truncate text-[10px] text-zinc-600 dark:text-zinc-300"
              :title="cotizacionLabel(opp)"
            >
              {{ cotizacionLabel(opp) }}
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
                variant="ghost"
                :data-testid="'comments-' + opp.id"
                title="Comentarios"
                :aria-label="'Comentarios de ' + opp.nombre"
                @click="openComments(opp)"
              >
                <Icon name="activity" class="h-4 w-4" />
              </Btn>
              <Btn
                v-if="canEdit"
                variant="ghost"
                :data-testid="'edit-' + opp.id"
                title="Ver o editar oportunidad"
                :aria-label="'Ver o editar ' + opp.nombre"
                @click="abrirEdicion(opp)"
              >
                <Icon name="editar" class="h-4 w-4" />
              </Btn>
              <Btn
                v-if="canEdit && !bloqueada(opp)"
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
                    : 'text-[#4d7c0f] dark:text-[#c4ff02]'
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
                v-if="canEdit"
                class="ml-auto max-w-[110px] truncate rounded-lg border border-zinc-200 bg-white/70 px-1 py-0.5 text-[10px] text-zinc-600 dark:border-zinc-600 dark:bg-[#111111]/70 dark:text-zinc-300"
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

    <Card v-else class="overflow-x-auto" data-testid="opportunity-table">
      <Table :cols="['30%', '20%', '15%', '15%', '10%', '10%']">
        <template #head>
          <tr>
            <Th>Negocio</Th>
            <Th>Etapa</Th>
            <Th align="right">Importe</Th>
            <Th align="right">Probabilidad</Th>
            <Th></Th>
            <Th></Th>
          </tr>
        </template>
        <tr
          v-for="o in negocios"
          :key="o.id"
          :data-opportunity-id="o.id"
          class="hover:bg-zinc-50 dark:hover:bg-[#1a1a1a]/50"
        >
          <Td primary>
            <div>{{ o.nombre }}</div>
            <div class="mt-1 text-xs font-normal text-zinc-500">
              {{ empresaLabel(o.empresaId) }} · Propietario: {{ ownerLabel(o) }}
            </div>
            <div class="mt-1 text-xs font-normal text-zinc-500">
              {{ cotizacionLabel(o) }}
            </div>
            <Badge
              v-if="opportunityOutcome(o) !== 'open'"
              :color="opportunityOutcome(o) === 'won' ? 'green' : 'red'"
              variant="pill"
              :dot="false"
              class="mt-1"
              data-testid="opportunity-outcome"
            >
              {{ outcomeLabel(o) }}
            </Badge>
          </Td>
          <td class="px-6 py-4">
            <Select
              :modelValue="o.stageId"
              :hex="getStage(o.stageId)?.color || ''"
              :disabled="!canEdit"
              @change="moverTeclado(o, $event.target.value)"
              size="sm"
              :aria-label="'Mover ' + o.nombre + ' a etapa'"
            >
              <option v-for="s in stages" :key="s.id" :value="s.id">
                {{ s.nombre }}
              </option>
            </Select>
          </td>
          <Td align="right" tone="strong" class="tabular-nums">
            {{ formatCurrency(o.importe) }}
          </Td>
          <Td align="right" tone="strong" class="tabular-nums">
            {{ o.probabilidad ?? 50 }}%
          </Td>
          <td class="px-6 py-4 text-right whitespace-nowrap">
            <Btn
              variant="ghost"
              :data-testid="'comments-' + o.id"
              title="Comentarios"
              :aria-label="'Comentarios de ' + o.nombre"
              @click="openComments(o)"
            >
              <Icon name="activity" class="h-4 w-4" />
            </Btn>
            <Btn
              v-if="canEdit"
              variant="ghost"
              :data-testid="'edit-' + o.id"
              title="Ver o editar oportunidad"
              :aria-label="'Ver o editar ' + o.nombre"
              @click="abrirEdicion(o)"
            >
              <Icon name="editar" class="h-4 w-4" />
            </Btn>
            <Btn
              v-if="canEdit && !bloqueada(o)"
              variant="icon"
              title="Cerrar negocio"
              :aria-label="'Cerrar ' + o.nombre"
              @click="abrirCierre(o)"
            >
              <Icon name="pipeline" class="h-4 w-4" />
            </Btn>
            <Btn
              v-else-if="canEdit && bloqueada(o)"
              variant="ghost"
              :data-testid="'reopen-' + o.id"
              title="Reabrir"
              :aria-label="'Reabrir ' + o.nombre"
              @click="reabrir(o)"
            >
              <Icon name="reabrir" class="h-4 w-4" />
            </Btn>
          </td>
          <td class="px-6 py-4 text-right whitespace-nowrap">
            <Btn
              v-if="canDelete"
              variant="ghost"
              class="text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
              :data-testid="'delete-' + o.id"
              title="Eliminar"
              :aria-label="'Eliminar ' + o.nombre"
              @click="eliminar(o)"
            >
              <Icon name="eliminar" class="h-4 w-4" />
            </Btn>
          </td>
        </tr>
        <TableState v-if="cargando && !negocios.length" :colspan="6" loading />
        <TableState v-if="!cargando && !negocios.length" :colspan="6">
          Sin oportunidades con los filtros seleccionados.
        </TableState>
      </Table>
    </Card>

    <OpportunityFormModal
      :open="showModal"
      :editing="editing"
      :pipelines="pipelines"
      :stages="stages"
      :empresas="empresas"
      :contactos="contactos"
      :usuarios="usuarios"
      :actor="actor"
      :can-assign="canAssign"
      :initial-company-id="empresaId"
      :initial-contact-id="initialContactId"
      :preferred-pipeline-id="filtroPipeline"
      @close="closeOpportunityModal"
      @saved="onOpportunitySaved"
    />

    <Modal :open="!!commenting" @close="commenting = null">
      <template #title>
        <h2 class="text-xl font-bold mb-4">Comentarios de la oportunidad</h2>
      </template>
      <EntityComments
        v-if="commenting"
        entity-type="oportunidad"
        :entity-id="commenting.id"
        :entity-label="commenting.nombre"
      />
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
            class="w-full px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-600 bg-zinc-100 dark:bg-[#111111]"
          />
        </Field>
        <Field label="Importe final (opcional)">
          <input
            v-model.number="closeForm.importe"
            type="number"
            min="0"
            step="1000"
            class="w-full px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-[#1a1a1a]"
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
import { useRoute, useRouter } from "vue-router";
import axios from "axios";
import { toast } from "../utils/toast";
import { confirmar } from "../utils/confirm";
import { formatCurrency, loadCurrency } from "../utils/currency";
import { saludOportunidad, SALUD_ESTILO } from "../utils/salud";
import OpportunityFormModal from "../components/OpportunityFormModal.vue";
import EntityComments from "../components/EntityComments.vue";
import Btn from "../components/Btn.vue";
import Badge from "../components/Badge.vue";
import Card from "../components/Card.vue";
import Table from "../components/Table.vue";
import Th from "../components/Th.vue";
import Td from "../components/Td.vue";
import TableState from "../components/TableState.vue";
import Modal from "../components/Modal.vue";
import Field from "../components/Field.vue";
import Input from "../components/Input.vue";
import Select from "../components/Select.vue";
import ScopeFilters from "../components/ScopeFilters.vue";
import Icon from "../components/Icon.vue";
import { useAuthStore } from "../stores/auth";
import { opportunityPresentation } from "../router/opportunityRoutes";
import {
  canAssignCommercialOwner,
  canDeleteCommercialRecords,
  canEditCommercialRecords,
  commercialOwnerLabel,
} from "../utils/commercialOwnership";

const route = useRoute();
const router = useRouter();
const vista = ref(
  route.path === "/negocios" || route.query.vista === "tabla"
    ? "tabla"
    : "kanban",
);
const opportunityTitle = computed(
  () => opportunityPresentation(route)?.title || "Pipeline",
);
const opportunityPath = () =>
  vista.value === "tabla" ? "/negocios" : "/pipeline";
const stages = ref([]);
const oportunidades = ref([]);
const negocios = computed(() => oportunidades.value);
const pipelines = ref([]);
const empresas = ref([]);
const contactos = ref([]);
const usuarios = ref([]);
const cotizaciones = ref([]);
const authStore = useAuthStore();
const actor = computed(() => authStore.user || {});
const canAssign = computed(() => canAssignCommercialOwner(actor.value));
const canEdit = computed(() => canEditCommercialRecords(actor.value));
const canDelete = computed(() => canDeleteCommercialRecords(actor.value));
const cargando = ref(true);
const empresaId = ref(String(route.query.empresaId || ""));
const initialContactId = String(route.query.contactoId || "");
const filtroBusqueda = ref(String(route.query.q || ""));
const filtroPipeline = ref(String(route.query.pipelineId || ""));
const filtroPropietario = ref(
  String(
    route.query.propietarioId ||
      (actor.value.role === "ventas" ? actor.value.id || "" : ""),
  ),
);
const defaultScope =
  actor.value.role === "ventas"
    ? "mio"
    : actor.value.role === "gerencial"
      ? "equipo"
      : "grupo";
const alcance = ref(
  String(
    route.query.alcance === "todos"
      ? "grupo"
      : route.query.alcance || defaultScope,
  ),
);
const filtroStage = ref(String(route.query.stageId || ""));
const propietarios = ref([]);
const showModal = ref(false);
const editing = ref(null);
const commenting = ref(null);
const openComments = (oportunidad) => {
  commenting.value = oportunidad;
};
const ownerFilterOptions = computed(() => {
  const options = [...propietarios.value];
  for (const user of usuarios.value) {
    if (!options.some((item) => item.id === user.id)) options.push(user);
  }
  if (actor.value.id && !options.some((user) => user.id === actor.value.id)) {
    options.unshift(actor.value);
  }
  return options;
});
const opportunityExportHref = computed(() => {
  const params = new URLSearchParams();
  if (filtroBusqueda.value) params.set("q", filtroBusqueda.value);
  if (filtroPipeline.value) params.set("pipelineId", filtroPipeline.value);
  if (empresaId.value) params.set("empresaId", empresaId.value);
  if (filtroStage.value) params.set("stageId", filtroStage.value);
  if (filtroPropietario.value) {
    params.set("propietarioId", filtroPropietario.value);
  }
  if (alcance.value) params.set("alcance", alcance.value);
  return `/api/oportunidades/export?${params.toString()}`;
});

const showCloseModal = ref(false);
const savingClose = ref(false);
const closeTipo = ref("ganado");
const closing = ref(null);
const closeForm = ref({
  motivo: "",
  probabilidad: 100,
  importe: null,
});

const abrirCreacion = () => {
  editing.value = null;
  showModal.value = true;
};

const abrirEdicion = (oportunidad) => {
  editing.value = oportunidad;
  showModal.value = true;
};

const eliminar = async (oportunidad) => {
  if (!canDelete.value) return;
  if (!(await confirmar(`¿Eliminar "${oportunidad.nombre}"?`))) return;
  try {
    await axios.delete(`/api/oportunidades/${oportunidad.id}`);
    toast.exito("Oportunidad eliminada");
    await fetchData();
  } catch (error) {
    toast.error(error.response?.data?.error || "Error al eliminar");
  }
};

const reabrir = async (oportunidad) => {
  if (!canEdit.value) return;
  const candidates = stages.value
    .filter(
      (stage) =>
        stage.pipelineId === oportunidad.pipelineId &&
        stage.activo !== false &&
        stage.outcome === "open",
    )
    .sort((a, b) => Number(a.orden || 0) - Number(b.orden || 0));
  const target = candidates.find((stage) => stage.esInicial) || candidates[0];
  if (!target) {
    toast.error("No hay una etapa abierta disponible para reabrir");
    return;
  }
  if (!(await confirmar(`¿Reabrir "${oportunidad.nombre}"?`))) return;
  try {
    await axios.put(`/api/oportunidades/${oportunidad.id}`, {
      stageId: target.id,
    });
    toast.exito("Oportunidad reabierta");
    await fetchData();
  } catch (error) {
    toast.error(error.response?.data?.error || "Error al reabrir");
  }
};

const closeOpportunityModal = () => {
  showModal.value = false;
  editing.value = null;
  if (route.query.crear) {
    const query = { ...route.query };
    delete query.crear;
    router.replace({ path: opportunityPath(), query });
  }
};

const onOpportunitySaved = async () => {
  closeOpportunityModal();
  await fetchData();
};

const cambiarVista = (nextView) => {
  vista.value = nextView;
  router.replace({
    path: opportunityPath(),
    query: { ...route.query, vista: nextView },
  });
};

const stagesVisibles = computed(() =>
  stages.value
    .filter(
      (stage) =>
        stage.activo !== false &&
        (!filtroPipeline.value || stage.pipelineId === filtroPipeline.value),
    )
    .sort(
      (a, b) =>
        String(a.pipelineId || "").localeCompare(String(b.pipelineId || "")) ||
        Number(a.orden || 0) - Number(b.orden || 0) ||
        String(a.id).localeCompare(String(b.id)),
    ),
);

const oportunidadesPorStage = computed(() => {
  const grouped = {};
  stages.value.forEach((s) => (grouped[s.id] = []));
  oportunidades.value.forEach((o) => {
    // Toda oportunidad con etapa válida se muestra en su columna.
    // "Principal" solo ordena la ficha 360°, nunca oculta tarjetas del tablero.
    if (grouped[o.stageId]) {
      grouped[o.stageId].push(o);
    }
  });
  return grouped;
});

const empresaLabel = (id) =>
  empresas.value.find((empresa) => empresa.id === id)?.nombre || "Sin empresa";
const ownerLabel = (oportunidad) =>
  commercialOwnerLabel(oportunidad, ownerFilterOptions.value, actor.value);
const cotizacionLabel = (oportunidad) => {
  const candidates = cotizaciones.value.filter(
    (quote) => quote.oportunidadId === oportunidad.id,
  );
  const quote = candidates.find((item) => item.esVigente) || candidates[0];
  if (!quote) return "Sin cotización";
  return `${quote.folio || "Cotización"} · ${quote.estado || "Sin estado"}`;
};

const draggedOportunidad = ref(null);
const dropTarget = ref(null);

const stageColorMap = {
  // Etapas canónicas del pipeline BlackIT — paleta CRM (fría → cálida,
  // ganado verde, perdido rojo; sin azul).
  nuevo: "#6b7280",
  todo: "#64748b",
  contactado: "#f59e0b",
  presentacion: "#8b5cf6",
  levantamiento_preventa: "#14b8a6",
  cotizacion: "#f97316",
  evaluacion: "#ca8a04",
  seguimiento: "#ec4899",
  cierre: "#22c55e",
  cliente: "#c4ff02",
  caido: "#dc2626",
  // Compatibilidad con etapas genéricas/legadas
  prospeccion: "#6b7280",
  calificacion: "#f59e0b",
  reunion: "#8b5cf6",
  "reunion/demostracion": "#8b5cf6",
  demostracion: "#8b5cf6",
  demo: "#8b5cf6",
  propuesta: "#f97316",
  negociacion: "#ca8a04",
  ganado: "#22c55e",
  won: "#22c55e",
  closed: "#22c55e",
  perdido: "#dc2626",
  perdida: "#dc2626",
  lost: "#dc2626",
  postventa: "#c4ff02",
  "post-venta": "#c4ff02",
  calificado: "#f59e0b",
};

const getStageColor = (stage) => {
  const name = stage.nombre
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  return stage.color || stageColorMap[name] || "#4d7c0f";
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
const opportunityOutcome = (opp) => {
  const outcome = getStage(opp.stageId)?.outcome;
  if (outcome) return outcome;
  if (opp.estadoCierre === "ganado") return "won";
  if (opp.estadoCierre === "perdido") return "lost";
  return "open";
};
const outcomeLabel = (opp) => {
  const outcome = opportunityOutcome(opp);
  return outcome === "won" ? "Ganado" : outcome === "lost" ? "Perdido" : "";
};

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

const onPipelineFilterChange = async () => {
  filtroStage.value = "";
  await fetchData();
};

const responseRows = (response) => {
  const payload = response?.data;
  const rows = payload?.data ?? payload;
  return Array.isArray(rows) ? rows : [];
};

const fetchData = async () => {
  try {
    const params = { limit: 500 };
    if (filtroBusqueda.value) params.q = filtroBusqueda.value;
    if (filtroPipeline.value) params.pipelineId = filtroPipeline.value;
    if (empresaId.value) params.empresaId = empresaId.value;
    if (filtroStage.value) params.stageId = filtroStage.value;
    if (filtroPropietario.value) params.propietarioId = filtroPropietario.value;
    if (alcance.value) params.alcance = alcance.value;
    const canLoadUsers = ["superadmin", "admin", "gerencial"].includes(
      actor.value.role,
    );
    const [
      stagesRes,
      oppsRes,
      pipelinesRes,
      companiesRes,
      contactsRes,
      quotesRes,
      usersRes,
    ] = await Promise.all([
      axios.get("/api/pipeline-stages", {
        params: filtroPipeline.value
          ? { pipelineId: filtroPipeline.value }
          : {},
      }),
      axios.get("/api/oportunidades", { params }),
      axios.get("/api/pipelines"),
      axios.get("/api/companies", {
        params: { limit: 500, sortBy: "nombre", sortDir: "asc" },
      }),
      axios.get("/api/contactos", { params: { limit: 500 } }),
      axios.get("/api/presupuestos", { params: { limit: 500 } }),
      canLoadUsers ? axios.get("/api/users") : Promise.resolve({ data: [] }),
    ]);
    stages.value = responseRows(stagesRes);
    oportunidades.value = responseRows(oppsRes);
    pipelines.value = responseRows(pipelinesRes);
    empresas.value = responseRows(companiesRes);
    contactos.value = responseRows(contactsRes);
    cotizaciones.value = responseRows(quotesRes);
    usuarios.value = responseRows(usersRes);
  } catch (e) {
    console.error("Error fetching data:", e);
    toast.error("Error al cargar el pipeline");
  } finally {
    cargando.value = false;
  }
};

const onDragStart = (opp, event) => {
  if (!canEdit.value) return;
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
  if (!canEdit.value || !stageId || opp.stageId === stageId) return;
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
  if (!canEdit.value) {
    draggedOportunidad.value = null;
    dropTarget.value = null;
    return;
  }
  const opp = draggedOportunidad.value;
  draggedOportunidad.value = null;
  dropTarget.value = null;
  if (!opp || opp.stageId === stageId) return;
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
    const response = await axios.put(`/api/oportunidades/${opp.id}`, body);
    const updated = response?.data?.data || response?.data;
    if (updated && typeof updated === "object") Object.assign(opp, updated);
    opp.stageId = stageId;
    if (st?.outcome === "open") {
      opp.estadoCierre = "abierto";
      opp.probabilidad =
        updated?.probabilidad ?? st.probabilidad ?? opp.probabilidad;
      if (updated?.completadoEn === undefined) opp.completadoEn = null;
      if (updated?.cerradoEn === undefined) opp.cerradoEn = null;
    } else if (st?.outcome === "won" || st?.outcome === "lost") {
      opp.estadoCierre = st.outcome === "won" ? "ganado" : "perdido";
      opp.probabilidad = st.outcome === "won" ? 100 : 0;
      opp.esPrincipal = false;
      if (!opp.completadoEn) opp.completadoEn = new Date().toISOString();
    }
    if (body.completadoEn === null) opp.completadoEn = null;
  } catch (e) {
    console.error("Error moving oportunidad:", e);
    toast.error(e.response?.data?.error || "Error al mover la oportunidad");
    await fetchData();
  }
};

const fetchFilterOwners = async () => {
  try {
    const { data } = await axios.get("/api/reportes/propietarios");
    propietarios.value = Array.isArray(data) ? data : data.data || [];
  } catch (error) {
    console.error("Error fetching report owners:", error);
    propietarios.value = [];
  }
};

onMounted(async () => {
  await Promise.all([loadCurrency(), fetchFilterOwners()]);
  await fetchData();
  if (route.query.crear === "1") abrirCreacion();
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
