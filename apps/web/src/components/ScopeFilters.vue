<template>
  <div class="flex flex-wrap items-center gap-2" data-testid="scope-filters">
    <select
      :value="alcance"
      name="alcance"
      aria-label="Alcance"
      class="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-600 dark:bg-[#111111]"
      @change="onScopeChange"
    >
      <option
        v-for="option in scopeOptions"
        :key="option.value"
        :value="option.value"
      >
        {{ option.label }}
      </option>
    </select>
    <select
      :value="selectedOwner"
      name="filtroPropietario"
      aria-label="Propietario"
      :disabled="isSales"
      class="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm disabled:opacity-60 dark:border-zinc-600 dark:bg-[#111111]"
      @change="onOwnerChange"
    >
      <option v-if="!isSales" value="">
        {{ alcance === "mio" ? "Yo" : "Todos los propietarios" }}
      </option>
      <option v-for="user in ownerOptions" :key="user.id" :value="user.id">
        {{ user.name || user.email || user.id }}
      </option>
    </select>
  </div>
</template>

<script setup>
import { computed } from "vue";

const props = defineProps({
  actor: { type: Object, required: true },
  users: { type: Array, default: () => [] },
  alcance: { type: String, default: "grupo" },
  propietarioId: { type: String, default: "" },
});
const emit = defineEmits(["update:alcance", "update:propietarioId", "change"]);

const isSales = computed(() => props.actor?.role === "ventas");
const scopeOptions = computed(() => {
  const individual = { value: "mio", label: "Individual" };
  const subtree = { value: "equipo", label: "Subárbol" };
  const group = { value: "grupo", label: "Grupo" };
  switch (props.actor?.role) {
    case "ventas":
      return [individual];
    case "gerencial":
      return [individual, subtree];
    case "admon":
      return [individual, group];
    case "admin":
    case "superadmin":
      return [individual, subtree, group];
    default:
      return [individual];
  }
});
const ownerOptions = computed(() => {
  if (isSales.value) return [props.actor];
  const options = [...props.users];
  if (props.actor?.id && !options.some((user) => user?.id === props.actor.id)) {
    options.unshift(props.actor);
  }
  return options;
});
const selectedOwner = computed(() =>
  isSales.value ? props.actor?.id || "" : props.propietarioId,
);

const onScopeChange = (event) => {
  emit("update:alcance", event.target.value);
  emit("change");
};
const onOwnerChange = (event) => {
  emit("update:propietarioId", event.target.value);
  emit("change");
};
</script>
