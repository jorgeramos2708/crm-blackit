<template>
  <Modal :open="open" @close="$emit('close')">
    <template #title>
      <h2 class="text-xl font-bold mb-4">
        {{ editing ? "Editar Oportunidad" : "Nueva Oportunidad" }}
      </h2>
    </template>
    <form
      data-testid="opportunity-form"
      class="space-y-4"
      @submit.prevent="guardar"
    >
      <Field label="Nombre de la oportunidad" required>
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
          <option
            v-for="empresa in empresas"
            :key="empresa.id"
            :value="empresa.id"
          >
            {{ empresa.nombre }}
          </option>
        </Select>
      </Field>
      <Field label="Contacto">
        <Select v-model="form.contactoId" name="contactoId" class="w-full">
          <option value="">Sin contacto</option>
          <option
            v-for="contacto in contactosFiltrados"
            :key="contacto.id"
            :value="contacto.id"
          >
            {{ contacto.nombre }}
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
      <Field v-if="!editing" label="Pipeline" required>
        <Select
          v-model="form.pipelineId"
          name="pipelineId"
          required
          class="w-full"
          @change="onPipelineChange"
        >
          <option value="" disabled>Selecciona un pipeline...</option>
          <option
            v-for="pipeline in pipelines"
            :key="pipeline.id"
            :value="pipeline.id"
          >
            {{ pipeline.nombre }}
          </option>
        </Select>
      </Field>
      <Field label="Etapa" required>
        <Select
          v-model="form.stageId"
          name="stageId"
          required
          class="w-full"
          :hex="stageHex(form.stageId)"
        >
          <option value="" disabled>Selecciona una etapa...</option>
          <option v-for="stage in formStages" :key="stage.id" :value="stage.id">
            {{ stage.nombre }}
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
          class="w-full px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-[#1a1a1a]"
        />
      </Field>
      <Field label="Probabilidad (%)">
        <input
          v-model.number="form.probabilidad"
          name="probabilidad"
          type="number"
          min="0"
          max="100"
          class="w-full px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-[#1a1a1a]"
        />
      </Field>
      <Field label="Descripción">
        <Input
          v-model="form.descripcion"
          name="descripcion"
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
        :current-name="currentOwnerName"
      />
      <CustomFields entidad="oportunidad" v-model="form.custom" />
      <div class="flex gap-2 pt-2">
        <Btn
          type="button"
          variant="ghost"
          class="flex-1"
          @click="$emit('close')"
        >
          Cancelar
        </Btn>
        <Btn
          type="submit"
          variant="primary"
          class="flex-1"
          :disabled="guardando"
          :loading="guardando"
        >
          {{ guardando ? "Guardando..." : "Guardar" }}
        </Btn>
      </div>
    </form>
  </Modal>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import axios from "axios";
import { toast } from "../utils/toast";
import { commercialOwnerLabel } from "../utils/commercialOwnership";
import Modal from "./Modal.vue";
import Field from "./Field.vue";
import Input from "./Input.vue";
import Select from "./Select.vue";
import Btn from "./Btn.vue";
import CommercialOwnerField from "./CommercialOwnerField.vue";
import CustomFields from "./CustomFields.vue";

const props = defineProps({
  open: { type: Boolean, default: false },
  editing: { type: Object, default: null },
  pipelines: { type: Array, default: () => [] },
  stages: { type: Array, default: () => [] },
  empresas: { type: Array, default: () => [] },
  contactos: { type: Array, default: () => [] },
  usuarios: { type: Array, default: () => [] },
  actor: { type: Object, default: () => ({}) },
  canAssign: { type: Boolean, default: false },
  initialCompanyId: { type: String, default: "" },
  initialContactId: { type: String, default: "" },
  preferredPipelineId: { type: String, default: "" },
});
const emit = defineEmits(["close", "saved"]);
const guardando = ref(false);
const form = ref({ custom: {} });

const contactosFiltrados = computed(() =>
  props.contactos.filter(
    (contacto) => contacto.empresaId === form.value.empresaId,
  ),
);
const formStages = computed(() =>
  props.stages
    .filter(
      (stage) =>
        stage.activo !== false && stage.pipelineId === form.value.pipelineId,
    )
    .sort((a, b) => Number(a.orden || 0) - Number(b.orden || 0)),
);
const currentOwnerName = computed(() =>
  commercialOwnerLabel(props.editing, props.usuarios, props.actor),
);

function stageHex(stageId) {
  return props.stages.find((stage) => stage.id === stageId)?.color || "";
}
function firstStage(pipelineId) {
  const candidates = props.stages
    .filter(
      (stage) => stage.activo !== false && stage.pipelineId === pipelineId,
    )
    .sort((a, b) => Number(a.orden || 0) - Number(b.orden || 0));
  return (
    candidates.find((stage) => stage.esInicial) ||
    candidates.find((stage) => stage.outcome === "open") ||
    candidates[0]
  );
}
function onPipelineChange() {
  form.value.stageId = firstStage(form.value.pipelineId)?.id || "";
}
function onEmpresaChange() {
  if (
    !contactosFiltrados.value.some(
      (contacto) => contacto.id === form.value.contactoId,
    )
  ) {
    form.value.contactoId = "";
  }
}
function resetForm() {
  if (props.editing) {
    const opportunity = props.editing;
    form.value = {
      nombre: opportunity.nombre || "",
      pipelineId: opportunity.pipelineId || "",
      stageId: opportunity.stageId || "",
      empresaId: opportunity.empresaId || "",
      contactoId: opportunity.contactoId || "",
      esPrincipal: Boolean(opportunity.esPrincipal),
      importe: opportunity.importe ?? 0,
      probabilidad: opportunity.probabilidad ?? 50,
      descripcion: opportunity.descripcion || "",
      propietarioId: opportunity.propietarioId || props.actor.id || "",
      custom: { ...(opportunity.custom || {}) },
    };
    return;
  }
  const pipelineId = props.pipelines.some(
    (pipeline) => pipeline.id === props.preferredPipelineId,
  )
    ? props.preferredPipelineId
    : props.pipelines[0]?.id || "";
  form.value = {
    nombre: "",
    pipelineId,
    stageId: firstStage(pipelineId)?.id || "",
    empresaId: props.initialCompanyId,
    contactoId: props.initialContactId,
    esPrincipal: true,
    importe: 0,
    probabilidad: firstStage(pipelineId)?.probabilidad ?? 50,
    descripcion: "",
    propietarioId: props.actor.id || "",
    custom: {},
  };
}
watch(
  () => [props.open, props.editing],
  () => {
    if (props.open) resetForm();
  },
  { immediate: true },
);

async function guardar() {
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
    propietarioId: props.canAssign ? form.value.propietarioId : props.actor.id,
  };
  if (props.editing && !props.canAssign) delete payload.propietarioId;
  guardando.value = true;
  try {
    if (props.editing) {
      await axios.put(`/api/oportunidades/${props.editing.id}`, payload);
      toast.exito("Oportunidad actualizada");
    } else {
      try {
        await axios.post("/api/oportunidades", payload);
        toast.exito("Oportunidad creada");
      } catch (createError) {
        // La empresa ya tiene una principal abierta: guardar como secundaria
        // y avisar, en lugar de fallar.
        if (
          createError.response?.data?.code === "PRINCIPAL_CONFLICT" &&
          payload.esPrincipal !== false
        ) {
          await axios.post("/api/oportunidades", {
            ...payload,
            esPrincipal: false,
          });
          toast.info(
            "Ya existe una oportunidad principal para esta empresa; " +
              "esta se guardó como secundaria.",
          );
        } else {
          throw createError;
        }
      }
    }
    emit("saved");
  } catch (error) {
    toast.error(error.response?.data?.error || "Error al guardar");
  } finally {
    guardando.value = false;
  }
}
</script>
