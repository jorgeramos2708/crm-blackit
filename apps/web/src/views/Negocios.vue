<template>
  <div class="p-6">
    <div class="mb-4 flex flex-wrap items-center gap-2">
      <div
        class="flex items-center gap-2 rounded-lg px-3 py-1.5 flex-1 min-w-[300px]"
      >
        <Icon name="chart-column" class="h-4 w-4 text-zinc-400" />
        <Input
          v-model="q"
          @input="fetchNegocios"
          type="text"
          placeholder="Buscar negocio..."
          class="border-0 bg-transparent focus:ring-0 p-0"
        />
      </div>
      <Select v-model="stageId" @change="fetchNegocios">
        <option value="">Todas las etapas</option>
        <option v-for="s in stages" :key="s.id" :value="s.id">
          {{ s.nombre }}
        </option>
      </Select>
      <Select v-model="empresaId" @change="fetchNegocios">
        <option value="">Todas las empresas</option>
        <option v-for="e in empresas" :key="e.id" :value="e.id">
          {{ e.nombre }}
        </option>
      </Select>
      <Select v-model="alcance" @change="fetchNegocios">
        <option value="">Todos</option>
        <option value="mio">Míos</option>
        <option value="equipo">Mi equipo</option>
      </Select>
      <Btn
        href="/api/oportunidades/export"
        variant="icon"
        title="Exportar CSV"
        aria-label="Exportar CSV"
      >
        <Icon name="download" class="h-4 w-4" />
      </Btn>
      <Btn @click="abrirCreacion" variant="primary"> + Nuevo Negocio </Btn>
    </div>

    <Card class="overflow-hidden">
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
          class="hover:bg-zinc-50 dark:hover:bg-zinc-700/50"
        >
          <Td primary>
            {{ o.nombre }}
            <div class="mt-1 text-xs font-normal text-zinc-500">
              {{ empresaLabel(o.empresaId) }} · Propietario: {{ ownerLabel(o) }}
            </div>
            <Badge
              v-if="o.completadoEn"
              color="green"
              variant="pill"
              :dot="false"
              class="ml-2 align-middle"
              >Completado</Badge
            >
          </Td>
          <td class="px-6 py-4">
            <Select
              :modelValue="o.stageId"
              :hex="stageHex(o.stageId)"
              :disabled="!!o.completadoEn"
              @change="cambiarEtapa(o, $event.target.value)"
              size="sm"
            >
              <option v-for="s in stages" :key="s.id" :value="s.id">
                {{ s.nombre }}
              </option>
            </Select>
          </td>
          <Td align="right" tone="strong" class="tabular-nums">{{
            formatCurrency(o.importe)
          }}</Td>
          <Td align="right" tone="strong" class="tabular-nums"
            >{{ o.probabilidad ?? 50 }}%</Td
          >
          <td class="px-6 py-4 text-right whitespace-nowrap">
            <Btn
              v-if="!o.completadoEn"
              variant="icon"
              :title="esGanado(o) ? 'Cerrar como ganado' : 'Cerrar negocio'"
              :class="esGanado(o) ? 'text-green-600' : 'text-blue-600'"
              @click="abrirCierre(o)"
            >
              <Icon
                :name="esGanado(o) ? 'completar' : 'pipeline'"
                class="h-4 w-4"
              />
            </Btn>
            <Btn
              v-if="o.completadoEn"
              variant="ghost"
              title="Reabrir"
              aria-label="Reabrir"
              @click="reabrir(o)"
            >
              <Icon name="reabrir" class="h-4 w-4" />
            </Btn>
            <Btn
              variant="ghost"
              title="Editar"
              aria-label="Editar"
              @click="abrirEdicion(o)"
            >
              <Icon name="editar" class="h-4 w-4" />
            </Btn>
          </td>
          <td class="px-6 py-4 text-right whitespace-nowrap">
            <Btn
              variant="ghost"
              class="text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
              title="Eliminar"
              aria-label="Eliminar"
              @click="eliminar(o)"
            >
              <Icon name="eliminar" class="h-4 w-4" />
            </Btn>
          </td>
        </tr>
        <TableState v-if="cargando && !negocios.length" :colspan="6" loading />
        <TableState v-if="!cargando && !negocios.length" :colspan="6">
          <EmptyState icon="negocios">
            Sin negocios. Créalos desde el
            <Btn variant="link" to="/pipeline">Pipeline</Btn>.
            <template #action>
              <Btn @click="abrirCreacion" variant="primary"
                >+ Nuevo Negocio</Btn
              >
            </template>
          </EmptyState>
        </TableState>
      </Table>
    </Card>

    <Modal :open="showModal" @close="showModal = false">
      <template #title>
        <h2 class="text-xl font-bold mb-4">
          {{ editing ? "Editar Negocio" : "Nuevo Negocio" }}
        </h2>
      </template>
      <form
        data-testid="opportunity-form"
        @submit.prevent="guardarEdicion"
        class="space-y-4"
      >
        <Field label="Nombre" required>
          <Input
            v-model="form.nombre"
            name="nombre"
            type="text"
            required
            class="w-full"
          />
        </Field>
        <Field label="Empresa" required>
          <Select
            v-model="form.empresaId"
            name="empresaId"
            required
            class="w-full"
            @change="onEmpresaChange"
          >
            <option value="" disabled>Selecciona una empresa...</option>
            <option v-for="e in empresas" :key="e.id" :value="e.id">
              {{ e.nombre }}
            </option>
          </Select>
        </Field>
        <Field label="Contacto">
          <Select v-model="form.contactoId" name="contactoId" class="w-full">
            <option value="">Sin contacto</option>
            <option v-for="c in contactosFiltrados" :key="c.id" :value="c.id">
              {{ c.nombre }}
            </option>
          </Select>
        </Field>
        <label class="flex items-center gap-2 text-sm">
          <input
            v-model="form.esPrincipal"
            name="esPrincipal"
            type="checkbox"
            class="h-4 w-4"
          />
          Oportunidad principal abierta para esta empresa y pipeline
        </label>
        <Field v-if="!editing" label="Pipeline">
          <Select v-model="form.pipelineId" required class="w-full">
            <option v-for="p in pipelines" :key="p.id" :value="p.id">
              {{ p.nombre }}
            </option>
          </Select>
        </Field>
        <Field label="Etapa">
          <Select
            v-model="form.stageId"
            :hex="stageHex(form.stageId)"
            :disabled="!!editing?.completadoEn"
            required
            class="w-full"
          >
            <option v-for="s in stages" :key="s.id" :value="s.id">
              {{ s.nombre }}
            </option>
          </Select>
        </Field>
        <Field label="Importe">
          <input
            v-model.number="form.importe"
            name="importe"
            type="number"
            min="0"
            step="any"
            class="w-full px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-700"
          />
        </Field>
        <Field label="Probabilidad (%)">
          <input
            v-model.number="form.probabilidad"
            type="number"
            min="0"
            max="100"
            class="w-full px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-700"
          />
        </Field>
        <Field label="Descripción">
          <Input
            v-model="form.descripcion"
            multiline
            :rows="3"
            class="w-full"
          />
        </Field>
        <CommercialOwnerField
          v-model="form.propietarioId"
          :users="usuarios"
          :actor="actor"
          :can-assign="canAssign"
          :current-name="ownerLabel(editing)"
        />
        <div class="flex gap-2 pt-2">
          <Btn
            type="button"
            variant="ghost"
            class="flex-1"
            @click="showModal = false"
            >Cancelar</Btn
          >
          <Btn type="submit" variant="primary" class="flex-1">Guardar</Btn>
        </div>
      </form>
    </Modal>

    <!-- Modal Cierre Negocio (Ganado/Perdido) -->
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
      <form @submit.prevent="cerrarNegocio" class="space-y-4">
        <Field
          :label="
            closeTipo === 'ganado'
              ? 'Motivo de ganancia (obligatorio)'
              : 'Motivo de p�rdida (obligatorio)'
          "
        >
          <Input
            v-model="closeForm.motivo"
            type="text"
            required
            class="w-full"
            :placeholder="
              closeTipo === 'ganado'
                ? 'Ej: Cliente firm� contrato, mejor oferta, etc.'
                : 'Ej: Cliente eligi� competencia, presupuesto, etc.'
            "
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
            step="any"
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
            :class="closeTipo === 'ganado' ? '' : 'flex-1'"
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
import { useRoute } from "vue-router";
import axios from "axios";
import { toast } from "../utils/toast";
import { confirmar } from "../utils/confirm";
import { formatCurrency, loadCurrency } from "../utils/currency";
import Input from "../components/Input.vue";
import Select from "../components/Select.vue";
import Btn from "../components/Btn.vue";
import Icon from "../components/Icon.vue";
import Badge from "../components/Badge.vue";
import Card from "../components/Card.vue";
import Table from "../components/Table.vue";
import Th from "../components/Th.vue";
import Td from "../components/Td.vue";
import TableState from "../components/TableState.vue";
import Modal from "../components/Modal.vue";
import EmptyState from "../components/EmptyState.vue";
import Field from "../components/Field.vue";
import CommercialOwnerField from "../components/CommercialOwnerField.vue";
import { useAuthStore } from "../stores/auth";
import {
  canAssignCommercialOwner,
  commercialOwnerLabel,
} from "../utils/commercialOwnership";

const negocios = ref([]);
const stages = ref([]);
const q = ref("");
const stageId = ref("");
const route = useRoute();
const empresaId = ref(String(route.query.empresaId || ""));
const alcance = ref("");
const empresas = ref([]);
const contactos = ref([]);
const usuarios = ref([]);
const authStore = useAuthStore();
const actor = computed(() => authStore.user || {});
const canAssign = computed(() => canAssignCommercialOwner(actor.value));
const cargando = ref(true);
const showModal = ref(false);
const editing = ref(null);
const pipelines = ref([]);
const form = ref({
  nombre: "",
  pipelineId: "",
  stageId: "",
  empresaId: empresaId.value,
  contactoId: String(route.query.contactoId || ""),
  esPrincipal: false,
  importe: 0,
  probabilidad: 50,
  descripcion: "",
  propietarioId: actor.value.id || "",
});

const contactosFiltrados = computed(() =>
  contactos.value.filter(
    (contacto) => contacto.empresaId === form.value.empresaId,
  ),
);
const empresaLabel = (id) =>
  empresas.value.find((empresa) => empresa.id === id)?.nombre || "Sin empresa";
const ownerLabel = (oportunidad) =>
  commercialOwnerLabel(oportunidad, usuarios.value, actor.value);
const onEmpresaChange = () => {
  if (
    !contactosFiltrados.value.some(
      (contacto) => contacto.id === form.value.contactoId,
    )
  ) {
    form.value.contactoId = "";
  }
};

const showCloseModal = ref(false);
const savingClose = ref(false);
const closeTipo = ref("ganado");
const closing = ref(null);
const closeForm = ref({
  motivo: "",
  probabilidad: 100,
  importe: null,
});

const stageHex = (stageId) =>
  stages.value.find((s) => s.id === stageId)?.color || "";

const normNombre = (s) =>
  (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

const esGanado = (o) => {
  const st = stages.value.find((s) => s.id === o.stageId);
  return st?.outcome
    ? st.outcome === "won"
    : ["ganado", "won", "closed"].includes(normNombre(st?.nombre));
};

const fetchNegocios = async () => {
  cargando.value = true;
  try {
    const params = { limit: 100 };
    if (q.value) params.q = q.value;
    if (stageId.value) params.stageId = stageId.value;
    if (empresaId.value) params.empresaId = empresaId.value;
    if (alcance.value) params.alcance = alcance.value;
    const { data } = await axios.get("/api/oportunidades", { params });
    negocios.value = data.data || [];
  } catch (e) {
    console.error(e);
    toast.error("Error al cargar negocios");
  } finally {
    cargando.value = false;
  }
};

const cambiarEtapa = async (o, stage) => {
  try {
    const body = { stageId: stage };
    const st = stages.value.find((s) => s.id === stage);
    const fueraGanado = st?.outcome
      ? st.outcome !== "won"
      : !["ganado", "won", "closed"].includes(normNombre(st?.nombre));
    if (fueraGanado && o.completadoEn) body.completadoEn = null;
    await axios.put(`/api/oportunidades/${o.id}`, body);
    await fetchNegocios();
  } catch (e) {
    toast.error(e.response?.data?.error || "Error cambiando etapa");
  }
};

const completar = async (o) => {
  if (
    !(await confirmar(`¿Completar "${o.nombre}"?`, {
      detalle: "Se marcará como completado (post-venta).",
      peligro: false,
    }))
  )
    return;
  try {
    await axios.put(`/api/oportunidades/${o.id}`, {
      completadoEn: new Date().toISOString(),
    });
    await fetchNegocios();
    toast.exito("Negocio completado");
  } catch (e) {
    toast.error(e.response?.data?.error || "Error al completar");
  }
};

const reabrir = async (o) => {
  if (
    !(await confirmar(`¿Reabrir "${o.nombre}"?`, {
      detalle: "Se limpiará la marca de completado.",
      peligro: true,
    }))
  )
    return;
  try {
    await axios.put(`/api/oportunidades/${o.id}`, { completadoEn: null });
    await fetchNegocios();
    toast.exito("Negocio reabierto");
  } catch (e) {
    toast.error(e.response?.data?.error || "Error al reabrir");
  }
};

const abrirCierre = (o) => {
  const st = stages.value.find((s) => s.id === o.stageId);
  const esGan = st?.outcome
    ? st.outcome === "won"
    : ["ganado", "won", "closed"].includes(normNombre(st?.nombre));
  closeTipo.value = esGan ? "ganado" : "perdido";
  closing.value = o;
  closeForm.value = {
    motivo: "",
    probabilidad: esGan ? 100 : 0,
    importe: o.importe || null,
  };
  showCloseModal.value = true;
};

const cerrarNegocio = async () => {
  if (!closeForm.value.motivo.trim()) {
    toast.error("El motivo es obligatorio");
    return;
  }
  if (!closing.value) return;
  savingClose.value = true;
  try {
    // Mueve por outcome; el nombre sólo es fallback para datos anteriores a 005.
    const outcome = closeTipo.value === "ganado" ? "won" : "lost";
    const etapaCierre =
      stages.value.find(
        (stage) =>
          stage.id === closing.value.stageId && stage.outcome === outcome,
      ) ||
      stages.value.find(
        (stage) => stage.outcome === outcome && stage.activo !== false,
      ) ||
      stages.value.find((s) =>
        closeTipo.value === "ganado"
          ? ["ganado", "won", "closed"].includes(normNombre(s.nombre))
          : ["perdido", "lost", "perdida"].includes(normNombre(s.nombre)),
      );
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
    if (etapaCierre) body.stageId = etapaCierre.id;
    await axios.put(`/api/oportunidades/${closing.value.id}`, body);
    showCloseModal.value = false;
    closing.value = null;
    closeForm.value.motivo = "";
    await fetchNegocios();
    toast.exito(
      closeTipo.value === "ganado" ? "Negocio ganado" : "Negocio perdido",
    );
  } catch (e) {
    toast.error(e.response?.data?.error || "Error al cerrar");
  } finally {
    savingClose.value = false;
  }
};

const eliminar = async (o) => {
  if (!(await confirmar(`¿Eliminar "${o.nombre}"?`))) return;
  try {
    await axios.delete(`/api/oportunidades/${o.id}`);
    await fetchNegocios();
  } catch (e) {
    console.error(e);
    toast.error(e.response?.data?.error || "Error al eliminar");
  }
};

const abrirEdicion = (o) => {
  editing.value = o;
  form.value = {
    nombre: o.nombre || "",
    pipelineId: o.pipelineId || "",
    stageId: o.stageId || "",
    empresaId: o.empresaId || "",
    contactoId: o.contactoId || "",
    esPrincipal: !!o.esPrincipal,
    importe: o.importe || 0,
    probabilidad: o.probabilidad ?? 50,
    descripcion: o.descripcion || "",
    propietarioId: o.propietarioId || actor.value.id || "",
  };
  showModal.value = true;
};

const abrirCreacion = () => {
  editing.value = null;
  const pipeId = pipelines.value[0]?.id || "";
  const firstStage =
    stages.value.find((s) => !pipeId || s.pipelineId === pipeId) ||
    stages.value[0];
  form.value = {
    nombre: "",
    pipelineId: pipeId,
    stageId: firstStage?.id || "",
    empresaId: empresaId.value,
    contactoId: String(route.query.contactoId || ""),
    esPrincipal: false,
    importe: 0,
    probabilidad: 50,
    descripcion: "",
    propietarioId: actor.value.id || "",
  };
  showModal.value = true;
};

const guardarEdicion = async () => {
  if (!String(form.value.nombre || "").trim()) {
    toast.error("El nombre es obligatorio");
    return;
  }
  if (!String(form.value.empresaId || "").trim()) {
    toast.error("La empresa es obligatoria");
    return;
  }
  if (!String(form.value.propietarioId || "").trim()) {
    toast.error("El propietario es obligatorio");
    return;
  }
  const payload = {
    ...form.value,
    contactoId: form.value.contactoId || null,
    propietarioId: canAssign.value ? form.value.propietarioId : actor.value.id,
  };
  if (editing.value && !canAssign.value) delete payload.propietarioId;
  try {
    if (editing.value) {
      await axios.put(`/api/oportunidades/${editing.value.id}`, payload);
      toast.exito("Negocio actualizado");
    } else {
      await axios.post("/api/oportunidades", payload);
      toast.exito("Negocio creado");
    }
    showModal.value = false;
    editing.value = null;
    await fetchNegocios();
  } catch (e) {
    console.error(e);
    toast.error(e.response?.data?.error || "Error al guardar");
  }
};

const fetchCommercialCatalogs = async () => {
  try {
    const requests = [
      axios.get("/api/companies", {
        params: { limit: 500, sortBy: "nombre", sortDir: "asc" },
      }),
      axios.get("/api/contactos", { params: { limit: 500 } }),
    ];
    if (canAssign.value) requests.push(axios.get("/api/users"));
    const [companyResponse, contactResponse, userResponse] =
      await Promise.all(requests);
    empresas.value = companyResponse.data.data || companyResponse.data || [];
    contactos.value = contactResponse.data.data || contactResponse.data || [];
    usuarios.value = userResponse?.data?.data || userResponse?.data || [];
  } catch (error) {
    console.error("Error cargando catálogos comerciales", error);
    toast.error("Error al cargar empresas y contactos");
  }
};

onMounted(async () => {
  await loadCurrency();
  try {
    const { data } = await axios.get("/api/pipelines");
    pipelines.value = data.data || data;
  } catch {
    /* */
  }
  try {
    const { data } = await axios.get("/api/pipeline-stages");
    stages.value = data.data || data;
  } catch {
    /* */
  }
  await Promise.all([fetchNegocios(), fetchCommercialCatalogs()]);
  if (route.path === "/negocios/crear" || route.query.crear === "1")
    abrirCreacion();
});
</script>
