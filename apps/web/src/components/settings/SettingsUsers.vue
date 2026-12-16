<template>
  <section data-testid="settings-users" class="space-y-4">
    <div class="flex items-center justify-between gap-3">
      <div>
        <h2 class="font-semibold">Usuarios y jerarquía</h2>
        <p class="text-xs text-zinc-500">
          Perfiles, jefe directo y subordinados dentro de tu alcance
        </p>
      </div>
      <Btn
        variant="primary"
        size="sm"
        data-testid="add-user"
        aria-label="Nuevo usuario"
        @click="openUserModal(null)"
        >Nuevo usuario</Btn
      >
    </div>

    <ul
      v-if="userTree.length"
      data-testid="user-tree"
      class="divide-y divide-zinc-200 dark:divide-zinc-700"
    >
      <UserTreeNode
        v-for="node in userTree"
        :key="node.id"
        :node="node"
        :actor="authStore.user"
        @edit="openUserModal"
        @toggle="toggleUser"
        @delete="deleteUser"
        @permissions="editarPermisos"
      />
    </ul>
    <p v-else class="py-2 text-sm text-zinc-500">Sin usuarios.</p>

    <div
      v-if="permUser"
      class="rounded-xl bg-zinc-50 p-3 dark:bg-[#0a0a0a]/50"
      data-testid="permissions-editor"
    >
      <p class="mb-2 text-sm font-medium">Permisos de {{ permUser.name }}</p>
      <div
        class="grid grid-cols-[minmax(0,1fr)_repeat(3,minmax(4.75rem,auto))] items-center gap-x-2 gap-y-1.5 text-sm"
      >
        <span class="text-xs uppercase tracking-wide text-zinc-500"
          >Módulo</span
        >
        <div
          v-for="column in permissionColumns"
          :key="column.key"
          class="relative flex items-center justify-center gap-1 text-xs font-medium"
        >
          <span :data-testid="`permission-label-${column.key}`">
            {{ column.label }}
          </span>
          <span class="group relative inline-flex">
            <button
              type="button"
              class="inline-flex h-5 w-5 items-center justify-center rounded-full text-zinc-400 hover:text-zinc-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4d7c0f] dark:ring-[#c4ff02] dark:hover:text-zinc-200"
              :aria-label="`Información sobre ${column.label}`"
              :title="column.help"
              :data-testid="`permission-info-${column.key}`"
            >
              <span aria-hidden="true" class="text-[13px] leading-none">ⓘ</span>
            </button>
            <span
              role="tooltip"
              class="pointer-events-none absolute bottom-full right-0 z-30 mb-1 hidden w-60 rounded-md bg-zinc-900 px-2.5 py-2 text-left text-xs font-normal leading-relaxed text-white shadow-lg group-hover:block group-focus-within:block dark:bg-zinc-100 dark:text-zinc-900"
            >
              {{ column.help }}
            </span>
          </span>
        </div>
        <template v-for="m in modulos" :key="m">
          <span>{{ m }}</span>
          <input
            v-for="column in permissionColumns"
            :key="`${m}-${column.key}`"
            v-model="permMap[m][column.key]"
            type="checkbox"
            class="h-4 w-4 justify-self-center"
            :aria-label="`${m}: ${column.label}`"
          />
        </template>
      </div>
      <div class="mt-3 flex gap-2">
        <Btn variant="primary" size="sm" @click="guardarPermisos"
          >Guardar permisos</Btn
        >
        <Btn variant="outline" size="sm" @click="permUser = null">Cerrar</Btn>
      </div>
    </div>

    <Modal :open="showUserModal" @close="showUserModal = false">
      <template #title>
        <h2 class="text-xl font-bold">
          {{ editingUser ? "Editar Usuario" : "Nuevo Usuario" }}
        </h2>
      </template>
      <form
        data-testid="user-form"
        class="space-y-4"
        @submit.prevent="guardarUsuario"
      >
        <Field label="Nombre" required>
          <Input
            v-model="userForm.name"
            type="text"
            required
            class="w-full"
            name="name"
            data-testid="user-name"
          />
        </Field>
        <Field label="Email" required>
          <Input
            v-model="userForm.email"
            type="email"
            required
            :disabled="!!editingUser"
            class="w-full"
            name="email"
            data-testid="user-email"
          />
        </Field>
        <div>
          <label class="mb-1 block text-sm">{{
            editingUser ? "Nueva contraseña (vacío = mantener)" : "Contraseña *"
          }}</label>
          <Input
            v-model="userForm.password"
            type="password"
            :required="!editingUser"
            autocomplete="new-password"
            class="w-full"
            name="password"
            data-testid="user-password"
          />
        </div>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Rol">
            <Select
              v-if="canEditRole"
              v-model="userForm.role"
              class="w-full"
              aria-label="Rol"
            >
              <option v-for="role in availableRoles" :key="role" :value="role">
                {{ role }}
              </option>
            </Select>
            <span
              v-else
              data-testid="role-readonly"
              title="Rol no editable"
              class="block rounded-lg border border-zinc-200 px-3 py-2 text-sm text-zinc-500 dark:border-zinc-700"
            >
              {{ userForm.role }}
            </span>
          </Field>
          <label class="flex cursor-pointer items-center gap-2 pt-6 text-sm">
            <input
              v-model="userForm.activo"
              type="checkbox"
              class="h-4 w-4"
              data-testid="user-active"
            />
            Activo
          </label>
        </div>
        <Field label="Jefe directo">
          <Select
            v-model="userForm.managerId"
            class="w-full"
            aria-label="Jefe directo"
            :disabled="isGerencial"
            :required="isGerencial"
          >
            <option v-if="!isGerencial" value="">Sin jefe</option>
            <option
              v-for="manager in managerOptions"
              :key="manager.id"
              :value="manager.id"
            >
              {{ manager.name }} · {{ manager.email }}
            </option>
          </Select>
        </Field>
        <Field
          v-if="requiresReassignment"
          label="Reasignar subordinados"
          required
        >
          <Select
            v-model="userForm.reassignSubordinatesTo"
            class="w-full"
            aria-label="Reasignar subordinados a"
            required
          >
            <option value="" disabled>Selecciona un jefe activo</option>
            <option
              v-for="manager in managerOptions"
              :key="manager.id"
              :value="manager.id"
            >
              {{ manager.name }} · {{ manager.email }}
            </option>
          </Select>
          <p class="mt-1 text-xs text-zinc-500">
            Se reasignan primero los subordinados directos; después se guarda el
            cambio.
          </p>
        </Field>
        <div class="flex gap-2 pt-2">
          <Btn
            type="button"
            variant="outline"
            class="flex-1"
            @click="showUserModal = false"
          >
            Cancelar
          </Btn>
          <Btn type="submit" variant="primary" class="flex-1">Guardar</Btn>
        </div>
      </form>
    </Modal>
  </section>
</template>

<script setup>
import { computed, ref } from "vue";
import axios from "axios";
import { useAuthStore } from "../../stores/auth";
import { toast } from "../../utils/toast";
import { confirmar } from "../../utils/confirm";
import {
  assignableRoles,
  buildUserTree,
  canManageUser,
  eligibleManagers,
  isFullAdmin,
} from "../../utils/userManagement";
import Btn from "../Btn.vue";
import Field from "../Field.vue";
import Input from "../Input.vue";
import Select from "../Select.vue";
import Modal from "../Modal.vue";
import UserTreeNode from "./UserTreeNode.vue";

const props = defineProps({
  usuarios: { type: Array, default: () => [] },
});
const emit = defineEmits(["reload"]);
const authStore = useAuthStore();

const showUserModal = ref(false);
const editingUser = ref(null);
const userForm = ref({});
const permUser = ref(null);
const permMap = ref({});

const userTree = computed(() => buildUserTree(props.usuarios));
const isGerencial = computed(() => authStore.user?.role === "gerencial");
const availableRoles = computed(() => assignableRoles(authStore.user?.role));
const canEditRole = computed(
  () =>
    !editingUser.value || availableRoles.value.includes(editingUser.value.role),
);
const managerOptions = computed(() =>
  eligibleManagers(props.usuarios, editingUser.value, authStore.user),
);
const directSubordinates = computed(() =>
  editingUser.value
    ? props.usuarios.filter((user) => user.managerId === editingUser.value.id)
    : [],
);
const requiresReassignment = computed(() => {
  if (!editingUser.value || !directSubordinates.value.length) return false;
  const nextManagerId = userForm.value.managerId || null;
  return (
    nextManagerId !== editingUser.value.managerId ||
    (editingUser.value.activo && !userForm.value.activo)
  );
});

const modulos = [
  "contactos",
  "empresas",
  "oportunidades",
  "productos",
  "presupuestos",
  "tareas",
  "correos",
  "calendario",
  "campañas",
  "plantillas",
  "listas",
  "automatizaciones",
  "actividades",
  "reportes",
  "asistencia",
];
const permissionColumns = [
  {
    key: "r",
    label: "Ver",
    help: "Permite consultar y visualizar los registros del módulo, sin modificarlos.",
  },
  {
    key: "w",
    label: "Editar",
    help: "Permite crear y modificar registros o configuraciones del módulo.",
  },
  {
    key: "x",
    label: "Ejecutar",
    help: "Permite eliminar registros y ejecutar acciones especiales del módulo, como exportar datos o activar automatizaciones, cuando aplique.",
  },
];
const emptyPermMap = () =>
  Object.fromEntries(modulos.map((m) => [m, { r: false, w: false, x: false }]));

function openUserModal(user) {
  if (user && !canManageUser(authStore.user, user)) return;
  editingUser.value = user;
  userForm.value = user
    ? {
        name: user.name,
        email: user.email,
        password: "",
        role: user.role,
        activo: user.activo,
        managerId:
          user.managerId || (isGerencial.value ? authStore.user.id : ""),
        reassignSubordinatesTo: "",
      }
    : {
        name: "",
        email: "",
        password: "",
        role: "ventas",
        activo: true,
        managerId: isGerencial.value ? authStore.user.id : "",
        reassignSubordinatesTo: "",
      };
  showUserModal.value = true;
}

async function guardarUsuario() {
  try {
    const payload = {
      name: userForm.value.name,
      role: userForm.value.role,
      activo: userForm.value.activo,
      managerId: userForm.value.managerId || null,
    };
    if (requiresReassignment.value) {
      payload.reassignSubordinatesTo =
        userForm.value.reassignSubordinatesTo || null;
    }
    if (editingUser.value) {
      if (userForm.value.password) payload.password = userForm.value.password;
      await axios.put(`/api/users/${editingUser.value.id}`, payload);
    } else {
      await axios.post("/api/users", {
        ...payload,
        email: userForm.value.email,
        password: userForm.value.password,
      });
    }
    showUserModal.value = false;
    permUser.value = null;
    emit("reload");
  } catch (error) {
    toast.error(error.response?.data?.error || "Error guardando usuario");
  }
}

async function toggleUser(user) {
  if (!canManageUser(authStore.user, user)) return;
  if (
    user.activo &&
    props.usuarios.some((candidate) => candidate.managerId === user.id)
  ) {
    openUserModal(user);
    userForm.value.activo = false;
    return;
  }
  const action = user.activo ? "desactivar" : "reactivar";
  if (
    !(await confirmar(
      `¿${action[0].toUpperCase()}${action.slice(1)} a ${user.name}?`,
    ))
  ) {
    return;
  }
  try {
    await axios.put(`/api/users/${user.id}`, { activo: !user.activo });
    emit("reload");
  } catch (error) {
    toast.error(error.response?.data?.error || `Error al ${action}`);
  }
}

async function deleteUser(user) {
  if (
    !isFullAdmin(authStore.user) ||
    !canManageUser(authStore.user, user) ||
    authStore.user?.id === user.id
  ) {
    return;
  }
  if (props.usuarios.some((candidate) => candidate.managerId === user.id)) {
    toast.error(
      "Primero reasigna los subordinados de este usuario; después podrás eliminarlo",
    );
    return;
  }
  if (
    !(await confirmar(`¿Eliminar permanentemente a ${user.name}?`, {
      detalle:
        "La cuenta no podrá recuperarse. Se conservan las actividades y los registros comerciales, que quedarán sin usuario o propietario asignado.",
    }))
  ) {
    return;
  }
  try {
    await axios.delete(`/api/users/${user.id}`);
    permUser.value = null;
    toast.exito("Usuario eliminado permanentemente");
    emit("reload");
  } catch (error) {
    toast.error(error.response?.data?.error || "Error eliminando usuario");
  }
}

async function editarPermisos(user) {
  if (!isFullAdmin(authStore.user) || !canManageUser(authStore.user, user))
    return;
  permUser.value = user;
  permMap.value = emptyPermMap();
  try {
    const { data } = await axios.get(`/api/users/${user.id}/permisos`);
    for (const modulo of modulos) {
      if (data[modulo]) permMap.value[modulo] = { ...data[modulo] };
    }
  } catch (error) {
    permUser.value = null;
    toast.error(error.response?.data?.error || "Error cargando permisos");
  }
}

async function guardarPermisos() {
  try {
    await axios.put(`/api/users/${permUser.value.id}/permisos`, {
      permisos: modulos.map((modulo) => ({
        modulo,
        ...permMap.value[modulo],
      })),
    });
    permUser.value = null;
  } catch (error) {
    toast.error(error.response?.data?.error || "Error guardando permisos");
  }
}
</script>
