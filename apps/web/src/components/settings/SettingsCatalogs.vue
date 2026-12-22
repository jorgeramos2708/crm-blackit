<template>
  <div data-testid="settings-catalogs">
    <p class="mb-3 text-xs text-zinc-500">
      Los giros personalizados se agregan a la lista del campo Giro en
      Empresas. Al eliminarlos, las empresas que ya los usan conservan su
      valor.
    </p>
    <div v-if="error" data-testid="catalog-error" class="mb-3 rounded-lg bg-red-50 p-2 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
      {{ error }}
    </div>
    <div v-if="success" data-testid="catalog-success" class="mb-3 rounded-lg bg-emerald-50 p-2 text-xs text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
      {{ success }}
    </div>

    <div class="mb-3 flex gap-2">
      <input
        v-model="nuevo"
        data-testid="new-catalog-value"
        type="text"
        maxlength="100"
        placeholder="Nuevo giro (ej. Automotriz, Aeroespacial…)"
        class="min-h-9 flex-1 rounded-lg border border-zinc-300 bg-white px-3 text-sm dark:border-zinc-600 dark:bg-[#111111]"
        @keyup.enter="agregar"
      />
      <button
        data-testid="add-catalog-value"
        type="button"
        class="rounded-lg bg-black px-3 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-white dark:text-black"
        :disabled="saving || !nuevo.trim()"
        @click="agregar"
      >
        Agregar
      </button>
    </div>

    <div v-if="loading" class="py-2 text-xs text-zinc-400">Cargando…</div>
    <ul v-else-if="custom.length" class="divide-y divide-zinc-100 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-700">
      <li
        v-for="item in custom"
        :key="item.id"
        class="flex items-center justify-between px-3 py-2"
      >
        <span class="text-sm">{{ item.value }}</span>
        <button
          type="button"
          data-testid="remove-catalog-value"
          class="text-xs text-zinc-400 hover:text-red-600"
          @click="eliminar(item)"
        >
          Eliminar
        </button>
      </li>
    </ul>
    <p v-else data-testid="catalog-empty" class="py-2 text-xs text-zinc-400">
      Sin giros personalizados. Se usa la lista base del sistema.
    </p>
  </div>
</template>

<script setup>
import { onMounted, ref } from "vue";
import axios from "axios";

const custom = ref([]);
const nuevo = ref("");
const loading = ref(true);
const saving = ref(false);
const error = ref("");
const success = ref("");

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const response = await axios.get("/api/catalogs/giro");
    custom.value = response.data.custom || [];
  } catch (err) {
    error.value =
      err.response?.data?.error || "No se pudo cargar el catálogo de giros";
  } finally {
    loading.value = false;
  }
}

async function agregar() {
  const value = nuevo.value.trim();
  if (!value || saving.value) return;
  saving.value = true;
  error.value = "";
  success.value = "";
  try {
    const response = await axios.post("/api/catalogs/giro", { value });
    custom.value = response.data.custom || [];
    nuevo.value = "";
    success.value = `Giro “${value}” agregado`;
  } catch (err) {
    error.value = err.response?.data?.error || "No se pudo agregar el giro";
  } finally {
    saving.value = false;
  }
}

async function eliminar(item) {
  if (saving.value) return;
  saving.value = true;
  error.value = "";
  success.value = "";
  try {
    const response = await axios.delete(`/api/catalogs/giro/${item.id}`);
    custom.value = response.data.custom || [];
    success.value = `Giro “${item.value}” eliminado`;
  } catch (err) {
    error.value = err.response?.data?.error || "No se pudo eliminar el giro";
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>
