<template>
  <div class="settings-attendance" data-testid="settings-attendance">
    <div class="attendance-config-heading">
      <div>
        <h3>Checador de entrada y salida</h3>
        <p>Configura los nombres que los empleados usarán al checar entrada y salida.</p>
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
        El empleado escribirá su primer nombre y su primer apellido. Debe ser único dentro de la empresa.
      </p>
      <div class="attendance-profile-list">
        <div
          v-for="user in activeUsers"
          :key="user.id"
          class="attendance-profile-row"
        >
          <span class="attendance-account-name">{{ user.name }}</span>
          <div class="attendance-name-field">
            <input
              v-model="forms[user.id].displayName"
              :data-testid="`profile-name-${user.id}`"
              type="text"
              maxlength="150"
              aria-label="Nombre para asistencia"
              placeholder="Nombre y apellidos"
            />
            <span
              v-if="!profileIds.has(user.id)"
              class="attendance-uses-account"
              data-testid="uses-account-name"
            >
              Usa el nombre de la cuenta
            </span>
          </div>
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
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from "vue";
import axios from "axios";
import { toast } from "../../utils/toast";

const props = defineProps({
  usuarios: { type: Array, default: () => [] },
});
const tenant = ref(null);
const forms = reactive({});
const saving = reactive({});
const error = ref("");
const profileIds = ref(new Set());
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
    const profileResponse = await axios.get("/api/asistencia/profiles");
    tenant.value = profileResponse.data.tenant;
    profileIds.value = new Set();
    for (const profile of profileResponse.data.items) {
      profileIds.value.add(profile.userId);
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

onMounted(load);
</script>

<style scoped>
.settings-attendance { @apply space-y-6; }
.attendance-config-heading { @apply flex flex-wrap items-center justify-between gap-3; }
.attendance-config-heading h3 { @apply text-sm font-semibold text-zinc-900 dark:text-zinc-100; }
.attendance-config-heading p, .attendance-config-help { @apply mt-1 text-xs text-zinc-500; }
.attendance-open { @apply rounded-lg px-3 py-2 text-xs font-medium hover:opacity-90 transition-opacity; background: #ffffff; color: #000000; border: 1px solid var(--card-border); }
.settings-attendance h4 { @apply mb-1 text-sm font-semibold text-zinc-800 dark:text-zinc-200; }
.attendance-profile-list { @apply mt-3 space-y-2; }
.attendance-profile-row { @apply grid grid-cols-1 items-center gap-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-700 md:grid-cols-[minmax(7rem,0.7fr)_minmax(12rem,1.5fr)_auto_auto]; }
.attendance-account-name { @apply truncate text-xs text-zinc-500; }
.attendance-name-field { @apply flex flex-col gap-0.5; }
.attendance-uses-account { @apply text-[10px] leading-tight text-zinc-400; }
.attendance-profile-row input[type="text"] {
  @apply min-h-9 rounded-lg border border-zinc-300 bg-white px-3 text-sm dark:border-zinc-600 dark:bg-[#111111];
}
.attendance-enabled { @apply flex items-center gap-2 whitespace-nowrap text-xs text-zinc-600 dark:text-zinc-300; }
.attendance-profile-row button { @apply rounded-lg px-3 py-2 text-xs font-medium disabled:opacity-50 transition-opacity hover:opacity-90; background: #ffffff; color: #000000; border: 1px solid var(--card-border); }
.attendance-config-error { @apply rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300; }
.attendance-config-empty { @apply py-4 text-center text-sm text-zinc-500; }
</style>
