<template>
  <div class="attendance-reports">
    <header class="attendance-reports-header">
      <div>
        <h1>Asistencia</h1>
        <p>Entradas, salidas y días trabajados, sin cálculo de horas.</p>
      </div>
      <button
        type="button"
        class="attendance-export"
        data-testid="export-csv"
        :disabled="exporting || loading"
        @click="exportCsv"
      >
        {{ exporting ? "Exportando…" : "Exportar CSV" }}
      </button>
    </header>

    <section class="attendance-filters" aria-label="Filtros de asistencia">
      <label>
        Desde
        <input v-model="filters.desde" type="date" data-testid="filter-from" />
      </label>
      <label>
        Hasta
        <input v-model="filters.hasta" type="date" data-testid="filter-to" />
      </label>
      <label v-if="!isSales">
        Empleado
        <select v-model="filters.userId" data-testid="filter-user">
          <option value="">Todos los empleados</option>
          <option
            v-for="employee in filterOptions.employees"
            :key="employee.userId"
            :value="employee.userId"
          >
            {{ employee.displayName }}
          </option>
        </select>
      </label>
      <label>
        Kiosko
        <select v-model="filters.deviceId" data-testid="filter-device">
          <option value="">Todos los kioskos</option>
          <option
            v-for="device in filterOptions.devices"
            :key="device.id"
            :value="device.id"
          >
            {{ device.nombre }}
          </option>
        </select>
      </label>
      <label>
        Estado
        <select v-model="filters.estado" data-testid="filter-status">
          <option value="">Todos</option>
          <option value="completa">Completa</option>
          <option value="sin_salida">Sin salida</option>
        </select>
      </label>
      <button
        type="button"
        class="attendance-apply"
        data-testid="apply-filters"
        :disabled="loading"
        @click="applyFilters"
      >
        Aplicar
      </button>
    </section>

    <p v-if="error" class="attendance-error" role="alert">{{ error }}</p>

    <section class="attendance-kpis" aria-label="Resumen">
      <article><span>Días trabajados</span><strong>{{ report.summary.daysWorked }}</strong></article>
      <article><span>Jornadas completas</span><strong>{{ report.summary.complete }}</strong></article>
      <article><span>Sin salida</span><strong>{{ report.summary.incomplete }}</strong></article>
      <article><span>Empleados</span><strong>{{ report.summary.employees }}</strong></article>
    </section>

    <div class="attendance-tabs" role="tablist" aria-label="Vista del reporte">
      <button
        type="button"
        role="tab"
        data-testid="tab-detail"
        :aria-selected="activeTab === 'detail'"
        :class="{ active: activeTab === 'detail' }"
        @click="activeTab = 'detail'"
      >
        Días trabajados
      </button>
      <button
        type="button"
        role="tab"
        data-testid="tab-summary"
        :aria-selected="activeTab === 'summary'"
        :class="{ active: activeTab === 'summary' }"
        @click="activeTab = 'summary'"
      >
        Resumen por empleado
      </button>
    </div>

    <section v-if="activeTab === 'detail'" class="attendance-panel">
      <div v-if="loading" class="attendance-state">Cargando asistencia…</div>
      <div v-else-if="!report.rows.length" class="attendance-state">
        No hay registros para los filtros seleccionados.
      </div>
      <div v-else class="attendance-table-wrap">
        <table data-testid="attendance-rows">
          <thead>
            <tr>
              <th>Fecha trabajada</th>
              <th>Empleado</th>
              <th>Entrada</th>
              <th>Salida</th>
              <th>Estado</th>
              <th>Kioskos</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in report.rows" :key="row.id">
              <td>{{ formatWorkDate(row.workDate) }}</td>
              <td>{{ row.displayName }}</td>
              <td>{{ formatDateTime(row.entryAt) }}</td>
              <td>{{ row.exitAt ? formatDateTime(row.exitAt) : "—" }}</td>
              <td>
                <span :class="['attendance-status', row.estado]">
                  {{ row.estado === "completa" ? "Completa" : "Sin salida" }}
                </span>
              </td>
              <td>
                <span>Entrada: {{ row.entryDevice?.nombre || "—" }}</span>
                <span class="attendance-device">Salida: {{ row.exitDevice?.nombre || "—" }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <footer v-if="report.pagination.total" class="attendance-pagination">
        <span>
          Página {{ report.pagination.page }} de {{ Math.max(1, report.pagination.pages) }}
          · {{ report.pagination.total }} registros
        </span>
        <div>
          <button type="button" :disabled="report.pagination.page <= 1 || loading" @click="changePage(-1)">Anterior</button>
          <button type="button" :disabled="report.pagination.page >= report.pagination.pages || loading" @click="changePage(1)">Siguiente</button>
        </div>
      </footer>
    </section>

    <section v-else class="attendance-panel" data-testid="employee-summary">
      <div class="attendance-table-wrap">
        <table>
          <thead>
            <tr>
              <th>Empleado</th>
              <th>Días trabajados</th>
              <th>Jornadas completas</th>
              <th>Sin salida</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="employee in report.byEmployee" :key="employee.userId || employee.displayName">
              <td>{{ employee.displayName }}</td>
              <td>{{ employee.daysWorked }}</td>
              <td>{{ employee.complete }}</td>
              <td>{{ employee.incomplete }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="!report.byEmployee.length" class="attendance-state">Sin datos para resumir.</div>
    </section>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from "vue";
import axios from "axios";
import { useAuthStore } from "../stores/auth";

const authStore = useAuthStore();
const isSales = computed(() => authStore.user?.role === "ventas");
const activeTab = ref("detail");
const loading = ref(false);
const exporting = ref(false);
const error = ref("");
const filterOptions = reactive({ employees: [], devices: [] });
const emptySummary = () => ({ daysWorked: 0, complete: 0, incomplete: 0, employees: 0 });
const report = reactive({
  rows: [],
  summary: emptySummary(),
  byEmployee: [],
  pagination: { page: 1, pageSize: 50, total: 0, pages: 0 },
});

function mexicoToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
const today = mexicoToday();
const filters = reactive({
  desde: `${today.slice(0, 8)}01`,
  hasta: today,
  userId: isSales.value ? authStore.user?.id || "" : "",
  deviceId: "",
  estado: "",
});

function params(includePagination = true) {
  const result = {
    desde: filters.desde,
    hasta: filters.hasta,
    userId: isSales.value ? authStore.user?.id : filters.userId,
    deviceId: filters.deviceId,
    estado: filters.estado,
  };
  for (const key of Object.keys(result)) {
    if (!result[key]) delete result[key];
  }
  if (includePagination) {
    result.page = report.pagination.page;
    result.pageSize = report.pagination.pageSize;
  }
  return result;
}

async function loadReport() {
  loading.value = true;
  error.value = "";
  try {
    const { data } = await axios.get("/api/asistencia/reportes", { params: params() });
    report.rows = data.rows;
    report.summary = data.summary;
    report.byEmployee = data.byEmployee;
    report.pagination = data.pagination;
  } catch (err) {
    error.value = err.response?.data?.error || "No se pudo cargar la asistencia";
  } finally {
    loading.value = false;
  }
}

function applyFilters() {
  report.pagination.page = 1;
  return loadReport();
}

function changePage(delta) {
  report.pagination.page += delta;
  return loadReport();
}

async function exportCsv() {
  exporting.value = true;
  error.value = "";
  try {
    const { data, headers } = await axios.get("/api/asistencia/reportes/export", {
      params: params(false),
      responseType: "blob",
    });
    const url = URL.createObjectURL(data);
    const link = document.createElement("a");
    link.href = url;
    link.download = `asistencia_${filters.desde}_${filters.hasta}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    void headers;
  } catch (err) {
    error.value = err.response?.data?.error || "No se pudo exportar la asistencia";
  } finally {
    exporting.value = false;
  }
}

function formatWorkDate(value) {
  const [year, month, day] = String(value).split("-");
  return `${day}/${month}/${year}`;
}

function formatDateTime(value) {
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    dateStyle: "short",
    timeStyle: "medium",
  }).format(new Date(value));
}

onMounted(async () => {
  try {
    const { data } = await axios.get("/api/asistencia/reportes/filtros");
    filterOptions.employees = data.employees;
    filterOptions.devices = data.devices;
  } catch (err) {
    error.value = err.response?.data?.error || "No se pudieron cargar los filtros";
  }
  await loadReport();
});
</script>

<style scoped>
.attendance-reports { @apply mx-auto max-w-[1500px] p-4 md:p-6; }
.attendance-reports-header { @apply mb-5 flex flex-wrap items-center justify-between gap-3; }
.attendance-reports-header h1 { @apply text-2xl font-bold text-zinc-900 dark:text-zinc-100; }
.attendance-reports-header p { @apply mt-1 text-sm text-zinc-500; }
.attendance-export, .attendance-apply {
  @apply rounded-lg bg-[#4d7c0f] dark:bg-[#c4ff02] dark:text-black px-4 py-2 text-sm font-medium text-white hover:bg-[#3f6212] dark:hover:bg-[#d8ff4d] disabled:opacity-50;
}
.attendance-filters {
  @apply mb-5 grid grid-cols-1 items-end gap-3 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-700 dark:bg-[#0a0a0a] sm:grid-cols-2 lg:grid-cols-6;
}
.attendance-filters label { @apply flex min-w-0 flex-col gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-300; }
.attendance-filters input, .attendance-filters select {
  @apply min-h-10 min-w-0 rounded-lg border border-zinc-300 bg-white px-2.5 text-sm text-zinc-900 dark:border-zinc-600 dark:bg-[#111111] dark:text-zinc-100;
}
.attendance-kpis { @apply mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4; }
.attendance-kpis article { @apply rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-700 dark:bg-[#0a0a0a]; }
.attendance-kpis span { @apply block text-xs text-zinc-500; }
.attendance-kpis strong { @apply mt-1 block text-2xl font-bold text-zinc-900 dark:text-zinc-100; }
.attendance-tabs { @apply mb-3 flex gap-1 border-b border-zinc-200 dark:border-zinc-700; }
.attendance-tabs button { @apply border-b-2 border-transparent px-4 py-2 text-sm text-zinc-500; }
.attendance-tabs button.active { @apply border-[#4d7c0f] dark:border-[#c4ff02] font-medium text-[#3f6212] dark:text-[#c4ff02] dark:text-[#4d7c0f] dark:text-[#c4ff02]; }
.attendance-panel { @apply overflow-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-700 dark:bg-[#0a0a0a]; }
.attendance-table-wrap { @apply overflow-x-auto; }
table { @apply w-full min-w-[800px] border-collapse text-sm; }
th { @apply bg-zinc-50 px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-[#111111]/60; }
td { @apply border-t border-zinc-100 px-4 py-3 align-top text-zinc-700 dark:border-zinc-800 dark:text-zinc-300; }
.attendance-status { @apply inline-flex rounded-full px-2 py-0.5 text-xs font-medium; }
.attendance-status.completa { @apply bg-green-50 text-green-700 dark:bg-green-950/30 dark:text-green-300; }
.attendance-status.sin_salida { @apply bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300; }
.attendance-device { @apply mt-1 block text-xs text-zinc-500; }
.attendance-state { @apply p-10 text-center text-sm text-zinc-500; }
.attendance-error { @apply mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300; }
.attendance-pagination { @apply flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 px-4 py-3 text-xs text-zinc-500 dark:border-zinc-700; }
.attendance-pagination button { @apply ml-2 rounded border border-zinc-300 px-3 py-1.5 disabled:opacity-40 dark:border-zinc-600; }
</style>
