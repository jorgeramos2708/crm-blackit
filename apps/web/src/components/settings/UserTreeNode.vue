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
      <div
        class="grid shrink-0 grid-cols-[4rem_2rem_4.75rem_2rem] items-center gap-1 text-xs"
        :data-testid="`actions-${node.id}`"
      >
        <span class="flex justify-center" data-action-slot="permissions">
          <Btn
            v-if="canEditPermissions"
            variant="link"
            class="!px-0"
            :data-testid="`permissions-${node.id}`"
            @click="emit('permissions', node)"
            >Permisos</Btn
          >
        </span>
        <span class="flex justify-center" data-action-slot="edit">
          <Btn
            v-if="manageable"
            variant="ghost"
            class="!h-8 !w-8 !p-0"
            title="Editar"
            aria-label="Editar"
            :data-testid="`edit-${node.id}`"
            @click="emit('edit', node)"
          >
            <Icon name="editar" class="h-4 w-4" />
          </Btn>
        </span>
        <span class="flex justify-center" data-action-slot="toggle">
          <Btn
            v-if="manageable"
            variant="link"
            class="!px-0"
            :class="node.activo ? 'text-amber-700' : 'text-green-700'"
            :data-testid="`toggle-${node.id}`"
            @click="emit('toggle', node)"
          >
            {{ node.activo ? "Desactivar" : "Reactivar" }}
          </Btn>
        </span>
        <span class="flex justify-center" data-action-slot="delete">
          <Btn
            v-if="canDelete"
            variant="ghost"
            class="!h-8 !w-8 !p-0 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
            title="Eliminar permanentemente"
            aria-label="Eliminar permanentemente"
            :data-testid="`delete-${node.id}`"
            @click="emit('delete', node)"
          >
            <Icon name="eliminar" class="h-4 w-4" />
          </Btn>
        </span>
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
        @delete="emit('delete', $event)"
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
const emit = defineEmits(["edit", "toggle", "delete", "permissions"]);

const manageable = computed(() => canManageUser(props.actor, props.node));
const canDelete = computed(
  () =>
    isFullAdmin(props.actor) &&
    manageable.value &&
    props.actor?.id !== props.node.id,
);
const canEditPermissions = computed(
  () => isFullAdmin(props.actor) && manageable.value,
);
</script>
