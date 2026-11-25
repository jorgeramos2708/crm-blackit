<template>
  <div class="max-w-4xl p-6" data-testid="settings-users-page">
    <header class="mb-6 flex items-center justify-between gap-4">
      <div>
        <h1
          class="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100"
        >
          Usuarios
        </h1>
        <p class="text-sm text-zinc-500">
          Administración de cuentas y jerarquía
        </p>
      </div>
      <Btn to="/settings" variant="outline" size="sm">Configuración</Btn>
    </header>
    <div class="panel-flat p-5">
      <SettingsUsers :usuarios="usuarios" @reload="fetchUsuarios" />
    </div>
  </div>
</template>

<script setup>
import { onMounted, ref } from "vue";
import axios from "axios";
import Btn from "../components/Btn.vue";
import SettingsUsers from "../components/settings/SettingsUsers.vue";
import { useAuthStore } from "../stores/auth";
import { canManageUsers } from "../utils/userManagement";
import { toast } from "../utils/toast";

const authStore = useAuthStore();
const usuarios = ref([]);

async function fetchUsuarios() {
  if (!canManageUsers(authStore.user)) return;
  try {
    const { data } = await axios.get("/api/users");
    usuarios.value = data || [];
  } catch (error) {
    usuarios.value = [];
    toast.error(error.response?.data?.error || "Error cargando usuarios");
  }
}

onMounted(fetchUsuarios);
</script>
