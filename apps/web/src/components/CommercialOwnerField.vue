<template>
  <Field
    label="Propietario"
    required
    :hint="canAssign ? '' : 'Asignado automáticamente; no puedes reasignarlo.'"
  >
    <Select
      :model-value="modelValue"
      name="propietarioId"
      required
      :disabled="!canAssign"
      class="w-full"
      @update:model-value="$emit('update:modelValue', $event)"
    >
      <option value="" disabled>Selecciona un propietario...</option>
      <option v-for="user in options" :key="user.id" :value="user.id">
        {{ userLabel(user) }}
      </option>
    </Select>
  </Field>
</template>

<script setup>
import { computed } from "vue";
import Field from "./Field.vue";
import Select from "./Select.vue";
import { activeCommercialUsers } from "../utils/commercialOwnership";

const props = defineProps({
  modelValue: { type: String, default: "" },
  users: { type: Array, default: () => [] },
  actor: { type: Object, default: () => ({}) },
  canAssign: { type: Boolean, default: false },
  currentName: { type: String, default: "" },
});

defineEmits(["update:modelValue"]);

const options = computed(() => {
  if (!props.canAssign) {
    if (props.actor?.id === props.modelValue) return [props.actor];
    if (!props.modelValue) return props.actor?.id ? [props.actor] : [];
    const current = props.users.find((user) => user.id === props.modelValue);
    return [current || { id: props.modelValue, name: props.currentName }];
  }

  const active = activeCommercialUsers(props.users, props.actor);
  if (
    props.modelValue &&
    !active.some((user) => user.id === props.modelValue)
  ) {
    const current = props.users.find((user) => user.id === props.modelValue);
    active.unshift(
      current || { id: props.modelValue, name: props.currentName },
    );
  }
  return active;
});

function userLabel(user) {
  const label = user.name || user.email || user.id;
  return user.activo === false ? `${label} (inactivo)` : label;
}
</script>
