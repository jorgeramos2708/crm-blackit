<template>
  <div class="settings-attendance" data-testid="settings-attendance">
    <div class="attendance-config-heading">
      <div>
        <h3>Checador de entrada y salida</h3>
        <p>Configura nombres únicos y vincula los kioskos autorizados.</p>
      </div>
      <a
        v-if="tenant"
        class="attendance-open"
        data-testid="open-kiosk"
        :href="`/asistencia/${tenant.subdominio}`"
        target="_blank"
        rel="noopener noreferrer"
      >
        Abrir checador
      </a>
    </div>

    <p v-if="error" class="attendance-config-error" role="alert">{{ error }}</p>

    <section>
      <h4>Nombres para checar</h4>
      <p class="attendance-config-help">
        El empleado escribirá este nombre completo. Debe ser único dentro de la empresa.
      </p>
      <div class="attendance-profile-list">
        <div
          v-for="user in activeUsers"
          :key="user.id"
          class="attendance-profile-row"
        >
          <span class="attendance-account-name">{{ user.name }}</span>
          <input
            v-model="forms[user.id].displayName"
            :data-testid="`profile-name-${user.id}`"
            type="text"
            maxlength="150"
            aria-label="Nombre para asistencia"
            placeholder="Nombre y apellidos"
          />
          <label class="attendance-enabled">
            <input
              v-model="forms[user.id].activo"
              :data-testid="`profile-active-${user.id}`"
              type="checkbox"
            />
            Habilitado
          </label>
          <button
            type="button"
            :data-testid="`save-profile-${user.id}`"
            :disabled="saving[user.id]"
            @click="saveProfile(user.id)"
          >
            {{ saving[user.id] ? "Guardando…" : "Guardar" }}
          </button>
        </div>
        <p v-if="!activeUsers.length" class="attendance-config-empty">No hay usuarios activos.</p>
      </div>
    </section>

    <section class="attendance-devices">
      <h4>Kioskos autorizados</h4>
      <p class="attendance-config-help">
        Abre esta configuración en el dispositivo compartido y selecciona “Vincular este kiosko”.
        La credencial queda en el navegador, no en el empleado.
      </p>
      <form class="attendance-device-form" @submit.prevent="linkDevice">
        <input
          v-model="newDeviceName"
          data-testid="new-device-name"
          type="text"
          maxlength="100"
          placeholder="Ej. Recepción"
          aria-label="Nombre del nuevo kiosko"
          required
        />
        <button type="submit" data-testid="link-device" :disabled="linking">
          {{ linking ? "Vinculando…" : "Vincular este kiosko" }}
        </button>
      </form>

      <div class="attendance-device-list">
        <div v-for="device in devices" :key="device.id" class="attendance-device-row">
          <div>
            <strong>{{ device.nombre }}</strong>
            <span :class="device.activo ? 'device-active' : 'device-inactive'">
              {{ device.activo ? "Autorizado" : "Revocado" }}
            </span>
          </div>
          <button
            v-if="device.activo"
            type="button"
            class="attendance-revoke"
            :data-testid="`revoke-device-${device.id}`"
            @click="revokeDevice(device)"
          >
            Revocar
          </button>
        </div>
        <p v-if="!devices.length" class="attendance-config-empty">No hay kioskos vinculados.</p>
      </div>
    </section>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from "vue";
import axios from "axios";
import { toast } from "../../utils/toast";
import { confirmar } from "../../utils/confirm";

const props = defineProps({
  usuarios: { type: Array, default: () => [] },
});
const tenant = ref(null);
const devices = ref([]);
const forms = reactive({});
const saving = reactive({});
const newDeviceName = ref("");
const linking = ref(false);
const error = ref("");
const activeUsers = computed(() => props.usuarios.filter((user) => user.activo));

watch(
  activeUsers,
  (users) => {
    for (const user of users) {
      if (!forms[user.id]) {
        forms[user.id] = { displayName: user.name, activo: true };
      }
    }
  },
  { immediate: true },
);

async function load() {
  error.value = "";
  try {
    const [profileResponse, deviceResponse] = await Promise.all([
      axios.get("/api/asistencia/profiles"),
      axios.get("/api/asistencia/devices"),
    ]);
    tenant.value = profileResponse.data.tenant;
    devices.value = deviceResponse.data;
    for (const profile of profileResponse.data.items) {
      forms[profile.userId] = {
        displayName: profile.displayName,
        activo: profile.activo,
      };
    }
  } catch (err) {
    error.value = err.response?.data?.error || "No se pudo cargar la configuración de asistencia";
  }
}

async function saveProfile(userId) {
  saving[userId] = true;
  error.value = "";
  try {
    await axios.put(`/api/asistencia/profiles/${userId}`, {
      displayName: forms[userId].displayName.trim(),
      activo: forms[userId].activo,
    });
    toast.exito("Nombre de asistencia guardado");
    await load();
  } catch (err) {
    error.value = err.response?.data?.error || "No se pudo guardar el nombre";
  } finally {
    saving[userId] = false;
  }
}

async function linkDevice() {
  if (!newDeviceName.value.trim()) return;
  linking.value = true;
  error.value = "";
  try {
    await axios.post("/api/asistencia/devices", {
      nombre: newDeviceName.value.trim(),
    });
    newDeviceName.value = "";
    toast.exito("Este dispositivo quedó autorizado para checar");
    await load();
  } catch (err) {
    error.value = err.response?.data?.error || "No se pudo vincular el kiosko";
  } finally {
    linking.value = false;
  }
}

async function revokeDevice(device) {
  const accepted = await confirmar(`¿Revocar el kiosko ${device.nombre}?`, {
    detalle: "Este dispositivo dejará de registrar entradas y salidas. El historial se conserva.",
  });
  if (!accepted) return;
  error.value = "";
  try {
    await axios.delete(`/api/asistencia/devices/${device.id}`);
    toast.exito("Kiosko revocado");
    await load();
  } catch (err) {
    error.value = err.response?.data?.error || "No se pudo revocar el kiosko";
  }
}

onMounted(load);
</script>

<style scoped>
.settings-attendance { @apply space-y-6; }
.attendance-config-heading { @apply flex flex-wrap items-center justify-between gap-3; }
.attendance-config-heading h3 { @apply text-sm font-semibold text-zinc-900 dark:text-zinc-100; }
.attendance-config-heading p, .attendance-config-help { @apply mt-1 text-xs text-zinc-500; }
.attendance-open { @apply rounded-lg bg-green-700 px-3 py-2 text-xs font-medium text-white hover:bg-green-800; }
.settings-attendance h4 { @apply mb-1 text-sm font-semibold text-zinc-800 dark:text-zinc-200; }
.attendance-profile-list { @apply mt-3 space-y-2; }
.attendance-profile-row { @apply grid grid-cols-1 items-center gap-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-700 md:grid-cols-[minmax(7rem,0.7fr)_minmax(12rem,1.5fr)_auto_auto]; }
.attendance-account-name { @apply truncate text-xs text-zinc-500; }
.attendance-profile-row input[type="text"], .attendance-device-form input {
  @apply min-h-9 rounded-lg border border-zinc-300 bg-white px-3 text-sm dark:border-zinc-600 dark:bg-zinc-800;
}
.attendance-enabled { @apply flex items-center gap-2 whitespace-nowrap text-xs text-zinc-600 dark:text-zinc-300; }
.attendance-profile-row button, .attendance-device-form button { @apply rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white disabled:opacity-50; }
.attendance-device-form { @apply mt-3 flex flex-wrap gap-2; }
.attendance-device-form input { @apply min-w-0 flex-1; }
.attendance-device-list { @apply mt-3 space-y-2; }
.attendance-device-row { @apply flex items-center justify-between gap-3 rounded-lg border border-zinc-200 p-3 text-sm dark:border-zinc-700; }
.attendance-device-row strong { @apply block font-medium; }
.attendance-device-row span { @apply mt-0.5 block text-xs; }
.device-active { @apply text-green-700; }
.device-inactive { @apply text-zinc-500; }
.attendance-revoke { @apply rounded-lg px-3 py-1.5 text-xs text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30; }
.attendance-config-error { @apply rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300; }
.attendance-config-empty { @apply py-4 text-center text-sm text-zinc-500; }
</style>
