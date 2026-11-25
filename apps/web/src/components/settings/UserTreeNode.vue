<template>
  <li :data-user-id="node.id" class="py-2">
    <div class="flex items-center justify-between gap-3 rounded-lg px-2 py-1">
      <div class="min-w-0 text-sm">
        <span class="font-medium">{{ node.name }}</span>
        <span class="block truncate text-xs text-zinc-500">
          {{ node.email }} · {{ node.role
          }}<template v-if="!node.activo"> · inactivo</template>
        </span>
      </div>
      <div class="flex shrink-0 items-center gap-1 text-xs">
        <Btn
          v-if="canEditPermissions"
          variant="link"
          :data-testid="`permissions-${node.id}`"
          @click="emit('permissions', node)"
          >Permisos</Btn
        >
        <Btn
          v-if="manageable"
          variant="ghost"
          title="Editar"
          aria-label="Editar"
          :data-testid="`edit-${node.id}`"
          @click="emit('edit', node)"
        >
          <Icon name="editar" class="h-4 w-4" />
        </Btn>
        <Btn
          v-if="manageable"
          variant="ghost"
          :class="node.activo ? 'text-red-600' : 'text-green-700'"
          :title="node.activo ? 'Desactivar' : 'Reactivar'"
          :aria-label="node.activo ? 'Desactivar' : 'Reactivar'"
          :data-testid="`toggle-${node.id}`"
          @click="emit('toggle', node)"
        >
          <Icon :name="node.activo ? 'eliminar' : 'check'" class="h-4 w-4" />
        </Btn>
      </div>
    </div>
    <ul
      v-if="node.children?.length"
      class="ml-5 border-l border-zinc-200 pl-3 dark:border-zinc-700"
    >
      <UserTreeNode
        v-for="child in node.children"
        :key="child.id"
        :node="child"
        :actor="actor"
        @edit="emit('edit', $event)"
        @toggle="emit('toggle', $event)"
        @permissions="emit('permissions', $event)"
      />
    </ul>
  </li>
</template>

<script setup>
import { computed } from "vue";
import Btn from "../Btn.vue";
import Icon from "../Icon.vue";
import { canManageUser, isFullAdmin } from "../../utils/userManagement";

const props = defineProps({
  node: { type: Object, required: true },
  actor: { type: Object, default: null },
});
const emit = defineEmits(["edit", "toggle", "permissions"]);

const manageable = computed(() => canManageUser(props.actor, props.node));
const canEditPermissions = computed(
  () => isFullAdmin(props.actor) && manageable.value,
);
</script>
