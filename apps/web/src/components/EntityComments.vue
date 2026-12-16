<template>
  <section
    class="space-y-4"
    data-testid="entity-comments"
    aria-label="Comentarios de la entidad"
  >
    <div>
      <h3 class="font-medium text-sm text-zinc-900 dark:text-zinc-100">
        Comentarios
      </h3>
      <p class="text-xs text-zinc-500 dark:text-zinc-400">
        {{ entityTypeLabel }} · {{ entityLabel }}
      </p>
    </div>

    <p
      v-if="error"
      role="alert"
      class="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300"
    >
      {{ error }}
    </p>

    <div v-if="loading" class="text-sm text-zinc-500">
      Cargando comentarios...
    </div>
    <ul v-else class="space-y-3" aria-live="polite">
      <li
        v-for="comment in comments"
        :key="comment.id"
        class="rounded-lg border border-zinc-200 p-3 dark:border-zinc-700"
      >
        <p class="whitespace-pre-wrap text-sm text-zinc-800 dark:text-zinc-200">
          {{ comment.descripcion || comment.titulo }}
        </p>
        <div
          class="mt-2 flex flex-wrap items-center gap-x-2 text-xs text-zinc-500"
        >
          <span class="font-medium text-zinc-700 dark:text-zinc-300">
            {{ authorLabel(comment) }}
          </span>
          <span aria-hidden="true">·</span>
          <time :datetime="comment.createdAt">
            {{ formatDate(comment.createdAt) }}
          </time>
        </div>
      </li>
      <li v-if="!comments.length" class="text-sm text-zinc-500">
        Sin comentarios.
      </li>
    </ul>

    <form class="space-y-2" @submit.prevent="saveComment">
      <label class="block text-sm font-medium" for="entity-comment">
        Añadir comentario
      </label>
      <textarea
        id="entity-comment"
        v-model="draft"
        name="comentario"
        rows="3"
        maxlength="2000"
        class="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-900 dark:border-zinc-600 dark:bg-[#111111] dark:focus:border-zinc-300"
        placeholder="Escribe un comentario..."
        :disabled="saving"
      />
      <div class="flex justify-end">
        <Btn
          type="submit"
          variant="primary"
          :loading="saving"
          :disabled="saving"
        >
          Comentar
        </Btn>
      </div>
    </form>
  </section>
</template>

<script setup>
import { computed, onMounted, ref, watch } from "vue";
import axios from "axios";
import Btn from "./Btn.vue";

const props = defineProps({
  entityType: { type: String, required: true },
  entityId: { type: String, required: true },
  entityLabel: { type: String, default: "" },
});
const emit = defineEmits(["created"]);

const labels = {
  contacto: "Contacto",
  empresa: "Empresa",
  oportunidad: "Oportunidad",
};
const entityTypeLabel = computed(
  () => labels[props.entityType] || props.entityType,
);
const comments = ref([]);
const draft = ref("");
const loading = ref(false);
const saving = ref(false);
const error = ref("");

const errorMessage = (err, fallback) =>
  err?.response?.data?.error || err?.message || fallback;

const loadComments = async () => {
  if (!props.entityId) return;
  loading.value = true;
  error.value = "";
  try {
    const { data } = await axios.get("/api/activities", {
      params: {
        entityType: props.entityType,
        entityId: props.entityId,
        limit: 100,
      },
    });
    comments.value = Array.isArray(data) ? data : data.data || [];
  } catch (err) {
    comments.value = [];
    error.value = errorMessage(err, "No se pudieron cargar los comentarios");
  } finally {
    loading.value = false;
  }
};

const saveComment = async () => {
  const descripcion = draft.value.trim();
  if (!descripcion) {
    error.value = "Escribe un comentario antes de enviarlo";
    return;
  }
  saving.value = true;
  error.value = "";
  try {
    const { data } = await axios.post("/api/activities", {
      titulo: "Comentario",
      descripcion,
      entityType: props.entityType,
      entityId: props.entityId,
    });
    draft.value = "";
    emit("created", data);
    await loadComments();
  } catch (err) {
    error.value = errorMessage(err, "No se pudo guardar el comentario");
  } finally {
    saving.value = false;
  }
};

const authorLabel = (comment) =>
  comment.autorNombre ||
  comment.autor?.name ||
  comment.autorEmail ||
  comment.autor?.email ||
  comment.userId ||
  "Sistema";
const formatDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Fecha no disponible"
    : date.toLocaleString("es-MX");
};

watch(
  () => [props.entityType, props.entityId],
  () => {
    draft.value = "";
    loadComments();
  },
);
onMounted(loadComments);
</script>
