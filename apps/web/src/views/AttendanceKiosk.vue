<template>
  <div class="attendance-page">
    <div class="attendance-orb attendance-orb-one" />
    <div class="attendance-orb attendance-orb-two" />
    <main class="attendance-main">
      <header class="attendance-header">
        <BrandLogo
          :src="marca.logo || '/blackit-logo.png'"
          alt="BLACKit! - Control de asistencia"
          class="attendance-logo"
        />
        <p>Control de entrada y salida</p>
      </header>

      <section class="attendance-card" aria-labelledby="attendance-title">
        <div v-if="loadingStatus" class="attendance-state" role="status">
          Verificando dispositivo…
        </div>
        <div
          v-else-if="statusError"
          class="attendance-error"
          data-testid="status-error"
          role="alert"
        >
          {{ statusError }}
        </div>
        <template v-else-if="status">
          <div class="attendance-tenant">
            <span>{{ status.tenant.nombre }}</span>
            <small v-if="status.authorized">{{ status.device?.nombre }}</small>
          </div>

          <div
            v-if="!status.authorized"
            class="attendance-state attendance-state-warning"
            data-testid="device-unauthorized"
          >
            <h1 id="attendance-title">Este dispositivo no está autorizado</h1>
            <p>
              Un administrador debe vincular este kiosko desde Configuración →
              Asistencia antes de registrar entradas o salidas.
            </p>
          </div>

          <template v-else>
            <h1 id="attendance-title">Registrar asistencia</h1>
            <p class="attendance-help">
              Escribe tu primer nombre y tu primer apellido y selecciona una acción.
            </p>
            <label class="attendance-label" for="employee-name">
              Primer nombre y primer apellido
            </label>
            <input
              id="employee-name"
              v-model="employeeName"
              data-testid="employee-name"
              class="attendance-input"
              type="text"
              autocomplete="off"
              placeholder="Nombre y apellidos"
              maxlength="150"
              :disabled="!!loadingAction"
              @input="clearMessages"
            />

            <div
              v-if="error"
              class="attendance-error"
              data-testid="check-error"
              role="alert"
            >
              {{ error }}
            </div>
            <div
              v-if="result"
              class="attendance-success"
              data-testid="check-result"
              role="status"
              aria-live="polite"
            >
              <strong>{{ result.action === 'entrada' ? 'Entrada registrada' : 'Salida registrada' }}</strong>
              <span>{{ result.displayName }}</span>
              <time :datetime="result.occurredAt">{{ formatDateTime(result.occurredAt) }}</time>
              <small>Día trabajado: {{ result.workDate }}</small>
            </div>
            <p
              v-if="result"
              class="attendance-next"
              data-testid="next-action"
            >
              La siguiente acción disponible es <strong>{{ result.nextAction }}</strong>.
            </p>

            <div class="attendance-actions">
              <button
                type="button"
                class="attendance-button attendance-entry"
                data-testid="check-entry"
                :disabled="!canSubmit"
                @click="check('entrada')"
              >
                {{ loadingAction === 'entrada' ? 'Registrando…' : 'Checar entrada' }}
              </button>
              <button
                type="button"
                class="attendance-button attendance-exit"
                data-testid="check-exit"
                :disabled="!canSubmit"
                @click="check('salida')"
              >
                {{ loadingAction === 'salida' ? 'Registrando…' : 'Checar salida' }}
              </button>
            </div>
          </template>
        </template>
      </section>

      <a class="attendance-login-link" href="/login">Volver al inicio de sesión</a>
    </main>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useRoute } from "vue-router";
import axios from "axios";
import BrandLogo from "../components/BrandLogo.vue";
import { marca, loadMarca } from "../utils/marca";

const route = useRoute();
const status = ref(null);
const loadingStatus = ref(true);
const statusError = ref("");
const employeeName = ref("");
const loadingAction = ref("");
const error = ref("");
const result = ref(null);
let clearResultTimer = null;

const canSubmit = computed(
  () => employeeName.value.trim().includes(" ") && !loadingAction.value,
);

function formatDateTime(value) {
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    dateStyle: "short",
    timeStyle: "medium",
  }).format(new Date(value));
}

function clearMessages() {
  error.value = "";
  result.value = null;
  if (clearResultTimer) clearTimeout(clearResultTimer);
}

async function check(action) {
  if (!canSubmit.value) return;
  loadingAction.value = action;
  error.value = "";
  result.value = null;
  try {
    const { data } = await axios.post(
      `/api/public/attendance/${status.value.tenant.subdominio}/check`,
      {
        employeeName: employeeName.value.trim().replace(/\s+/g, " "),
        action,
        requestId: crypto.randomUUID(),
      },
    );
    result.value = data;
    clearResultTimer = setTimeout(() => {
      employeeName.value = "";
      result.value = null;
    }, 7000);
  } catch (err) {
    error.value =
      err.response?.data?.error || "No se pudo registrar. Inténtalo de nuevo";
  } finally {
    loadingAction.value = "";
  }
}

onMounted(async () => {
  loadMarca();
  try {
    const empresa = route.params.empresa ? `/${route.params.empresa}` : "";
    const { data } = await axios.get(`/api/public/attendance${empresa}/status`);
    status.value = data;
  } catch (err) {
    statusError.value =
      err.response?.data?.error || "No se pudo cargar el checador";
  } finally {
    loadingStatus.value = false;
  }
});

onUnmounted(() => {
  if (clearResultTimer) clearTimeout(clearResultTimer);
});
</script>

<style scoped>
.attendance-page {
  @apply relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-slate-950 px-4 py-10;
  background: linear-gradient(135deg, #172554 0%, #111827 55%, #020617 100%);
}
.attendance-orb {
  @apply pointer-events-none absolute rounded-full opacity-25 blur-3xl;
  background: var(--brand, #4d7c0f);
}
.attendance-orb-one { @apply -left-28 -top-28 h-80 w-80; }
.attendance-orb-two { @apply -bottom-32 -right-32 h-96 w-96; }
.attendance-main { @apply relative z-10 w-full max-w-lg; }
.attendance-header { @apply mb-8 text-center text-white/75; }
.attendance-logo { @apply mx-auto mb-4 block w-64 max-w-full; }
.attendance-header p { @apply text-sm; }
.attendance-card {
  @apply rounded-2xl border border-white/15 bg-white p-7 shadow-2xl dark:bg-[#0a0a0a];
}
.attendance-card h1 { @apply mb-2 text-center text-2xl font-bold text-zinc-900 dark:text-zinc-100; }
.attendance-help { @apply mb-6 text-center text-sm text-zinc-500; }
.attendance-tenant { @apply mb-6 flex items-center justify-between border-b border-zinc-200 pb-4 text-sm font-semibold dark:border-zinc-700; }
.attendance-tenant small { @apply font-normal text-zinc-500; }
.attendance-label { @apply mb-2 block text-sm font-medium text-zinc-700 dark:text-zinc-300; }
.attendance-input {
  @apply mb-5 w-full rounded-xl border border-zinc-300 bg-white px-4 py-3 text-lg text-zinc-900 outline-none focus:border-[#4d7c0f] dark:border-[#c4ff02] focus:ring-4 focus:ring-[#ecfccb] dark:focus:ring-[#1a1a1a] dark:border-zinc-600 dark:bg-[#111111] dark:text-zinc-100;
}
.attendance-actions { @apply mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2; }
.attendance-button {
  @apply min-h-12 rounded-xl px-4 py-3 font-semibold text-white transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-45;
}
.attendance-entry { background: #15803d; }
.attendance-exit { background: #b45309; }
.attendance-state { @apply py-8 text-center text-zinc-500; }
.attendance-state-warning h1 { @apply text-xl; }
.attendance-state-warning p { @apply mt-3 text-sm leading-6; }
.attendance-error { @apply mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300; }
.attendance-success { @apply flex flex-col gap-1 rounded-xl bg-green-50 px-4 py-4 text-center text-green-800 dark:bg-green-950/30 dark:text-green-300; }
.attendance-success strong { @apply text-lg; }
.attendance-success small { @apply mt-1 text-xs; }
.attendance-next { @apply mt-3 text-center text-sm text-zinc-500; }
.attendance-login-link { @apply mt-6 block text-center text-sm text-white/65 underline-offset-4 hover:text-white hover:underline; }
@media (prefers-reduced-motion: no-preference) {
  .attendance-orb-one { animation: attendance-float 18s ease-in-out infinite; }
  .attendance-orb-two { animation: attendance-float 22s ease-in-out infinite reverse; }
}
@keyframes attendance-float {
  0%, 100% { transform: translateY(0) scale(1); }
  50% { transform: translateY(20px) scale(1.06); }
}
</style>
