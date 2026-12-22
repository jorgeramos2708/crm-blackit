<template>
  <div class="p-6">
    <header class="mb-6 flex justify-end flex-wrap">
      <div class="flex gap-2">
        <Btn href="/api/companies/export" variant="icon" title="Exportar CSV">
          <Icon name="download" class="h-4 w-4" />
        </Btn>
        <Btn
          v-if="canEdit"
          variant="primary"
          title="Nueva Empresa"
          @click="openModal(null)"
        >
          + Nueva Empresa
        </Btn>
      </div>
    </header>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
      <!-- Lista -->
      <div class="panel-flat overflow-hidden">
        <div class="p-4 border-b border-zinc-200 dark:border-zinc-700">
          <div class="flex items-center gap-2 rounded-lg px-3 py-1.5">
            <Icon name="chart-column" class="h-4 w-4 text-zinc-400" />
            <Input
              v-model="q"
              @input="fetchEmpresas"
              type="text"
              placeholder="Buscar por nombre o dominio..."
              class="border-0 bg-transparent focus:ring-0 p-0 w-full"
            />
          </div>
        </div>
        <ul class="divide-y divide-zinc-200 dark:divide-zinc-700">
          <li
            v-for="e in empresas"
            :key="e.id"
            @click="seleccionar(e)"
            class="px-6 py-4 hover:bg-zinc-50 dark:hover:bg-[#1a1a1a]/50 cursor-pointer"
            :class="{
              'bg-zinc-100 dark:bg-[#1a1a1a]/70': selected?.id === e.id,
            }"
          >
            <div class="font-medium text-zinc-900 dark:text-zinc-100">
              {{ e.nombre }}
            </div>
            <div class="text-sm text-zinc-500">
              {{ e.dominio || "Sin dominio" }}
            </div>
            <div class="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Propietario: {{ ownerLabel(e) }}
            </div>
          </li>
          <li v-if="cargando && !empresas.length" class="px-6 py-4">
            <Skeleton :filas="4" />
          </li>
          <li v-if="!cargando && empresas.length === 0" class="px-6 py-12">
            <EmptyState icon="empresas">
              No hay empresas.
              <template #action>
                <Btn v-if="canEdit" variant="primary" @click="openModal(null)"
                  >+ Nueva Empresa</Btn
                >
              </template>
            </EmptyState>
          </li>
        </ul>
      </div>

      <!-- Detalle -->
      <div class="panel-flat p-6">
        <div v-if="!selected" class="text-zinc-500 text-sm">
          Selecciona una empresa para ver sus contactos.
        </div>
        <div v-else>
          <div class="flex items-center justify-between mb-4">
            <div>
              <h2 class="text-xl font-bold">{{ selected.nombre }}</h2>
              <p class="text-sm text-zinc-500">
                {{ selected.dominio || "Sin dominio" }}
              </p>
              <p class="mt-1 text-xs text-zinc-500">
                Propietario: {{ ownerLabel(selected) }}
              </p>
            </div>
            <div class="flex gap-1">
              <Btn
                v-if="canEdit"
                variant="ghost"
                title="Editar"
                aria-label="Editar"
                @click="openModal(selected)"
              >
                <Icon name="editar" class="h-4 w-4" />
              </Btn>
              <Btn
                v-if="canDelete"
                variant="ghost"
                class="text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                title="Eliminar"
                aria-label="Eliminar"
                @click="eliminar"
              >
                <Icon name="eliminar" class="h-4 w-4" />
              </Btn>
            </div>
          </div>

          <nav
            class="mb-5 flex flex-wrap gap-1 border-b border-zinc-200 dark:border-zinc-700"
            aria-label="Ficha 360° de empresa"
          >
            <button
              v-for="tab in companyTabs"
              :key="tab.id"
              type="button"
              class="px-3 py-2 text-sm border-b-2"
              :class="
                activeTab === tab.id
                  ? 'border-zinc-900 dark:border-zinc-100 font-medium'
                  : 'border-transparent text-zinc-500'
              "
              :aria-selected="activeTab === tab.id"
              @click="activeTab = tab.id"
            >
              {{ tab.label }}
            </button>
          </nav>

          <section
            v-if="activeTab === 'resumen'"
            class="space-y-4"
            data-testid="company-summary"
          >
            <div class="grid grid-cols-2 gap-3 text-sm">
              <div>
                <span class="text-zinc-500">Razón social</span>
                <div>{{ selected.razonSocial || "—" }}</div>
              </div>
              <div>
                <span class="text-zinc-500">Ciudad / estado</span>
                <div>
                  {{
                    [selected.ciudad, selected.estado]
                      .filter(Boolean)
                      .join(" / ") || "—"
                  }}
                </div>
              </div>
              <div>
                <span class="text-zinc-500">Vertical / giro</span>
                <div>
                  {{
                    [selected.vertical, selected.giro]
                      .filter(Boolean)
                      .join(" / ") || "—"
                  }}
                </div>
              </div>
              <div>
                <span class="text-zinc-500">Condiciones de compra</span>
                <div>{{ selected.condicionesCompra || "—" }}</div>
              </div>
            </div>
            <div
              class="rounded-lg border border-zinc-200 dark:border-zinc-700 p-4"
            >
              <h3 class="font-medium text-sm">Oportunidad principal</h3>
              <template v-if="principalOpportunity">
                <Btn
                  variant="link"
                  class="px-0"
                  :href="`/negocios?empresaId=${selected.id}`"
                  >{{ principalOpportunity.nombre }}</Btn
                >
                <div class="text-sm text-zinc-500">
                  Importe:
                  {{
                    selected.resumen?.importePrincipal ??
                    principalOpportunity.importe ??
                    0
                  }}
                </div>
              </template>
              <p v-else class="text-sm text-zinc-500">
                Sin oportunidad principal abierta.
              </p>
              <p v-if="currentQuote" class="mt-2 text-sm">
                Cotización vigente: {{ currentQuote.folio }} ·
                {{ currentQuote.total }}
              </p>
            </div>
            <div class="flex flex-wrap gap-2">
              <Btn
                v-if="canEdit"
                variant="outline"
                :href="`/contactos?empresaId=${selected.id}&crear=1`"
                >+ Contacto</Btn
              >
              <Btn
                v-if="canEdit"
                variant="outline"
                :href="`/negocios?empresaId=${selected.id}&crear=1`"
                >+ Oportunidad</Btn
              >
              <Btn
                v-if="canEdit"
                variant="outline"
                :href="`/presupuestos?empresaId=${selected.id}&crear=1`"
                >+ Cotización</Btn
              >
              <Btn variant="ghost" :href="`/negocios?empresaId=${selected.id}`"
                >Ver oportunidades</Btn
              >
              <Btn
                variant="ghost"
                :href="`/presupuestos?empresaId=${selected.id}`"
                >Ver cotizaciones</Btn
              >
            </div>
          </section>

          <section v-else-if="activeTab === 'contactos'">
            <div class="mb-3 flex justify-end">
              <Btn
                v-if="canEdit"
                variant="outline"
                :href="`/contactos?empresaId=${selected.id}&crear=1`"
                >+ Nuevo contacto</Btn
              >
            </div>
            <h3 class="font-medium text-sm mb-2">
              Contactos vinculados ({{ selected.contactos?.length || 0 }})
            </h3>
            <ul class="divide-y divide-zinc-200 dark:divide-zinc-700 mb-4">
              <li
                v-for="c in selected.contactos || []"
                :key="c.id"
                class="py-2 flex items-center justify-between text-sm"
              >
                <span
                  >{{ c.nombre }}
                  <span class="text-zinc-500">{{
                    c.email ? `· ${c.email}` : ""
                  }}</span></span
                >
                <Btn
                  v-if="canEdit"
                  variant="link-danger"
                  class="text-xs"
                  @click="desvincular(c)"
                  >Quitar</Btn
                >
              </li>
              <li
                v-if="!selected.contactos?.length"
                class="py-2 text-sm text-zinc-500"
              >
                Sin contactos vinculados.
              </li>
            </ul>

            <div v-if="canEdit" class="flex gap-2">
              <Select v-model="linkId" class="flex-1">
                <option value="">Seleccionar contacto...</option>
                <option v-for="c in contactos" :key="c.id" :value="c.id">
                  {{ c.nombre }}{{ c.email ? ` (${c.email})` : "" }}
                </option>
              </Select>
              <Btn @click="vincular" :disabled="!linkId" variant="outline"
                >Vincular</Btn
              >
            </div>
          </section>

          <section v-else-if="activeTab === 'oportunidades'">
            <div class="mb-3 flex justify-end gap-2">
              <Btn variant="ghost" :href="`/negocios?empresaId=${selected.id}`"
                >Filtro canónico</Btn
              >
              <Btn
                v-if="canEdit"
                variant="outline"
                :href="`/negocios?empresaId=${selected.id}&crear=1`"
                >+ Nueva oportunidad</Btn
              >
            </div>
            <ul class="divide-y divide-zinc-200 dark:divide-zinc-700">
              <li
                v-for="o in selected.oportunidades || []"
                :key="o.id"
                class="py-2 text-sm flex justify-between gap-3"
              >
                <span
                  >{{ o.nombre }}
                  <Badge v-if="o.esPrincipal" color="blue"
                    >Principal</Badge
                  ></span
                >
                <span
                  >{{ o.importe ?? 0 }} ·
                  {{ o.estadoCierre || "abierto" }}</span
                >
              </li>
              <li
                v-if="!selected.oportunidades?.length"
                class="py-2 text-sm text-zinc-500"
              >
                Sin oportunidades.
              </li>
            </ul>
          </section>

          <section v-else-if="activeTab === 'cotizaciones'">
            <div class="mb-3 flex justify-end gap-2">
              <Btn
                variant="ghost"
                :href="`/presupuestos?empresaId=${selected.id}`"
                >Filtro canónico</Btn
              >
              <Btn
                v-if="canEdit"
                variant="outline"
                :href="`/presupuestos?empresaId=${selected.id}&crear=1`"
                >+ Nueva cotización</Btn
              >
            </div>
            <ul class="divide-y divide-zinc-200 dark:divide-zinc-700">
              <li
                v-for="p in selected.cotizaciones || []"
                :key="p.id"
                class="py-2 text-sm flex justify-between gap-3"
              >
                <span
                  >{{ p.folio }}
                  <Badge v-if="p.esVigente" color="green">Vigente</Badge></span
                >
                <span class="flex items-center gap-2">
                  <span>{{ p.total }} · {{ p.estado }}</span>
                  <label
                    v-if="canEdit"
                    class="text-xs cursor-pointer underline"
                  >
                    Adjuntar PDF/imagen
                    <input
                      :data-testid="`quote-file-${p.id}`"
                      type="file"
                      class="hidden"
                      accept="application/pdf,image/png,image/jpeg,image/webp,image/gif"
                      @change="subirArchivoCotizacion(p, $event)"
                    />
                  </label>
                </span>
              </li>
              <li
                v-if="!selected.cotizaciones?.length"
                class="py-2 text-sm text-zinc-500"
              >
                Sin cotizaciones.
              </li>
            </ul>
          </section>

          <section v-else-if="activeTab === 'archivos'">
            <h3 class="font-medium text-sm mt-6 mb-2">Expediente</h3>
            <ul class="divide-y divide-zinc-200 dark:divide-zinc-700 mb-2">
              <li
                v-for="a in adjuntos"
                :key="a.id"
                class="py-2 flex items-center justify-between text-sm"
              >
                <span
                  >{{ a.nombre }}
                  <span
                    v-if="a.presupuestoFolio"
                    class="block text-xs text-zinc-500"
                    >Cotización {{ a.presupuestoFolio }}</span
                  >
                  <span class="text-zinc-500 text-xs"
                    >{{ Math.round((a.tamano || 0) / 1024) }} KB</span
                  ></span
                >
                <span class="flex gap-2 text-xs">
                  <Btn
                    variant="link"
                    :href="`/api/archivos/${a.id}/download`"
                    target="_blank"
                    >Descargar</Btn
                  >
                  <Btn
                    v-if="canEdit"
                    variant="ghost"
                    class="text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                    title="Eliminar"
                    aria-label="Eliminar"
                    @click="borrarArchivo(a)"
                  >
                    <Icon name="eliminar" class="h-4 w-4" />
                  </Btn>
                </span>
              </li>
              <li v-if="!adjuntos.length" class="py-2 text-sm text-zinc-500">
                Sin archivos.
              </li>
            </ul>
            <label
              v-if="canEdit"
              title="Subir archivo"
              class="inline-block px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-600 text-sm hover:bg-zinc-50 dark:hover:bg-[#1a1a1a] cursor-pointer"
            >
              Subir archivo
              <input type="file" class="hidden" @change="subirArchivo" />
            </label>
          </section>

          <section v-else-if="activeTab === 'comentarios'">
            <EntityComments
              entity-type="empresa"
              :entity-id="selected.id"
              :entity-label="selected.nombre"
            />
          </section>

          <section v-else-if="activeTab === 'historial'">
            <h3 class="font-medium text-sm mt-6 mb-2">Historial</h3>
            <ul class="space-y-2 max-h-64 overflow-y-auto">
              <li
                v-for="(it, idx) in timeline"
                :key="idx"
                class="text-sm border-l-2 border-zinc-200 dark:border-zinc-700 pl-3"
              >
                <span
                  class="inline-block text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-[#1a1a1a] text-zinc-500 mr-1"
                  >{{ it.kind }}</span
                >
                <span v-if="it.kind === 'actividad'">{{ it.data.titulo }}</span>
                <span v-else-if="it.kind === 'tarea'"
                  >Tarea: {{ it.data.titulo }} ({{ it.data.estado }})</span
                >
                <span v-else>Archivo: {{ it.data.nombre }}</span>
                <div class="text-xs text-zinc-500">
                  {{
                    new Date(
                      it.data.created_at || it.data.createdAt,
                    ).toLocaleString()
                  }}
                </div>
              </li>
              <li v-if="!timeline.length" class="text-sm text-zinc-500">
                Sin historial.
              </li>
            </ul>
          </section>
        </div>
      </div>
    </div>

    <!-- Modal -->
    <Modal :open="showModal" @close="showModal = false">
      <template #title>
        <h2 class="text-xl font-bold mb-4">
          {{ editing ? "Editar Empresa" : "Nueva Empresa" }}
        </h2>
      </template>
      <form
        data-testid="empresa-form"
        class="space-y-4"
        @submit.prevent="guardar"
      >
        <Field label="Nombre Comercial" required>
          <Input
            v-model="form.nombre"
            name="nombre"
            type="text"
            required
            class="w-full"
          />
        </Field>
        <Field label="Dominio">
          <Input
            v-model="form.dominio"
            name="dominio"
            type="text"
            placeholder="empresa.com"
            class="w-full"
          />
        </Field>
        <Field label="Razón social">
          <Input
            v-model="form.razonSocial"
            name="razonSocial"
            type="text"
            class="w-full"
          />
        </Field>
        <Field label="Dirección">
          <Input
            v-model="form.direccion"
            name="direccion"
            type="text"
            class="w-full"
          />
        </Field>
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Ciudad">
            <Input
              v-model="form.ciudad"
              name="ciudad"
              type="text"
              class="w-full"
            />
          </Field>
          <Field label="Estado">
            <Input
              v-model="form.estado"
              name="estado"
              type="text"
              class="w-full"
            />
          </Field>
        </div>
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Vertical">
            <Select v-model="form.vertical" name="vertical" class="w-full">
              <option value="">Selecciona una opción</option>
              <option
                v-for="option in commercialCatalogOptions('vertical', form.vertical)"
                :key="option"
                :value="option"
              >
                {{ option }}
              </option>
            </Select>
          </Field>
          <Field label="Giro">
            <Select v-model="form.giro" name="giro" class="w-full">
              <option value="">Selecciona una opción</option>
              <option
                v-for="option in giroOptions()"
                :key="option"
                :value="option"
              >
                {{ option }}
              </option>
            </Select>
          </Field>
        </div>
        <Field label="Origen">
          <Select v-model="form.origen" name="origen" class="w-full">
            <option value="">Selecciona una opción</option>
            <option
              v-for="option in commercialCatalogOptions('origen', form.origen)"
              :key="option"
              :value="option"
            >
              {{ option }}
            </option>
          </Select>
        </Field>
        <section
          data-testid="company-documents-section"
          class="space-y-4 rounded-lg border border-zinc-200 p-3 dark:border-zinc-700"
        >
          <h3 class="text-sm font-medium">Cotizaciones y Expediente</h3>

          <!-- Cotizaciones -->
          <div
            data-testid="company-cotizaciones"
            class="space-y-3 rounded-lg bg-zinc-50 p-3 dark:bg-[#111111]/60"
          >
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h4 class="text-sm font-medium">Cotizaciones</h4>
                <p class="text-xs text-zinc-500">
                  PDF, Word o Excel. Máximo 25 MB por archivo.
                </p>
              </div>
              <label
                class="inline-block cursor-pointer rounded-lg border border-zinc-300 px-3 py-1.5 text-xs hover:bg-zinc-50 dark:border-zinc-600 dark:hover:bg-[#1a1a1a]"
              >
                Agregar cotizaciones
                <input
                  type="file"
                  class="hidden"
                  multiple
                  :accept="COMPANY_DOCUMENT_ACCEPT"
                  @change="seleccionarDocumentos($event, 'cotizacion')"
                />
              </label>
            </div>
            <p
              v-if="documentosErrorCotizaciones"
              role="alert"
              class="text-xs text-red-600 dark:text-red-400"
            >
              {{ documentosErrorCotizaciones }}
            </p>
            <p v-if="documentosCargando" class="text-xs text-zinc-500">
              Cargando documentos...
            </p>
            <ul
              v-if="documentosCotizaciones.length || pendientesCotizaciones.length"
              class="max-h-64 space-y-2 overflow-y-auto"
            >
              <li
                v-for="archivo in documentosCotizaciones"
                :key="archivo.id"
                data-testid="company-document-existing"
                class="flex flex-wrap items-center justify-between gap-2 rounded bg-white px-2 py-2 text-xs dark:bg-[#0a0a0a]"
              >
                <div class="min-w-0">
                  <div class="truncate font-medium" :title="archivo.nombre">
                    {{ archivo.nombre }}
                  </div>
                  <div class="text-zinc-500">
                    {{ formatCompanyDocumentSize(archivo.tamano) }} · Subido:
                    {{ formatCompanyDocumentDate(archivo.createdAt || archivo.created_at) }}
                  </div>
                </div>
                <div class="flex items-center gap-1">
                  <Btn
                    variant="link"
                    :href="`/api/archivos/${archivo.id}/download`"
                    target="_blank"
                    >Descargar</Btn
                  >
                  <Btn
                    v-if="canDelete"
                    type="button"
                    variant="ghost"
                    title="Eliminar documento"
                    aria-label="Eliminar documento"
                    @click="borrarDocumentoEmpresa(archivo)"
                  >
                    <Icon name="eliminar" class="h-4 w-4" />
                  </Btn>
                </div>
              </li>
              <li
                v-for="(archivo, index) in pendientesCotizaciones"
                :key="`cot-${archivo.name}-${archivo.lastModified}-${index}`"
                data-testid="company-document-pending"
                class="flex items-center justify-between gap-2 rounded border border-dashed border-zinc-300 px-2 py-2 text-xs dark:border-zinc-600"
              >
                <div class="min-w-0">
                  <div class="truncate font-medium" :title="archivo.name">
                    {{ archivo.name }}
                  </div>
                  <div class="text-zinc-500">
                    {{ formatCompanyDocumentSize(archivo.size) }} · Pendiente
                  </div>
                </div>
                <Btn
                  type="button"
                  variant="link"
                  @click="quitarDocumentoPendiente('cotizacion', index)"
                >
                  Quitar
                </Btn>
              </li>
            </ul>
            <p v-else class="text-xs text-zinc-500">
              No hay cotizaciones cargadas.
            </p>
          </div>

          <!-- Expediente -->
          <div
            data-testid="company-expediente"
            class="space-y-3 rounded-lg bg-zinc-50 p-3 dark:bg-[#111111]/60"
          >
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h4 class="text-sm font-medium">Expediente</h4>
                <p class="text-xs text-zinc-500">
                  PDF, Word o Excel. Máximo 25 MB por archivo.
                </p>
              </div>
              <label
                class="inline-block cursor-pointer rounded-lg border border-zinc-300 px-3 py-1.5 text-xs hover:bg-zinc-50 dark:border-zinc-600 dark:hover:bg-[#1a1a1a]"
              >
                Agregar expediente
                <input
                  type="file"
                  class="hidden"
                  multiple
                  :accept="COMPANY_DOCUMENT_ACCEPT"
                  @change="seleccionarDocumentos($event, 'expediente')"
                />
              </label>
            </div>
            <p
              v-if="documentosErrorExpediente"
              role="alert"
              class="text-xs text-red-600 dark:text-red-400"
            >
              {{ documentosErrorExpediente }}
            </p>
            <p v-if="documentosCargando" class="text-xs text-zinc-500">
              Cargando documentos...
            </p>
            <ul
              v-if="documentosExpediente.length || pendientesExpediente.length"
              class="max-h-64 space-y-2 overflow-y-auto"
            >
              <li
                v-for="archivo in documentosExpediente"
                :key="archivo.id"
                data-testid="company-document-existing"
                class="flex flex-wrap items-center justify-between gap-2 rounded bg-white px-2 py-2 text-xs dark:bg-[#0a0a0a]"
              >
                <div class="min-w-0">
                  <div class="truncate font-medium" :title="archivo.nombre">
                    {{ archivo.nombre }}
                  </div>
                  <div class="text-zinc-500">
                    {{ formatCompanyDocumentSize(archivo.tamano) }} · Subido:
                    {{ formatCompanyDocumentDate(archivo.createdAt || archivo.created_at) }}
                  </div>
                </div>
                <div class="flex items-center gap-1">
                  <Btn
                    variant="link"
                    :href="`/api/archivos/${archivo.id}/download`"
                    target="_blank"
                    >Descargar</Btn
                  >
                  <Btn
                    v-if="canDelete"
                    type="button"
                    variant="ghost"
                    title="Eliminar documento"
                    aria-label="Eliminar documento"
                    @click="borrarDocumentoEmpresa(archivo)"
                  >
                    <Icon name="eliminar" class="h-4 w-4" />
                  </Btn>
                </div>
              </li>
              <li
                v-for="(archivo, index) in pendientesExpediente"
                :key="`exp-${archivo.name}-${archivo.lastModified}-${index}`"
                data-testid="company-document-pending"
                class="flex items-center justify-between gap-2 rounded border border-dashed border-zinc-300 px-2 py-2 text-xs dark:border-zinc-600"
              >
                <div class="min-w-0">
                  <div class="truncate font-medium" :title="archivo.name">
                    {{ archivo.name }}
                  </div>
                  <div class="text-zinc-500">
                    {{ formatCompanyDocumentSize(archivo.size) }} · Pendiente
                  </div>
                </div>
                <Btn
                  type="button"
                  variant="link"
                  @click="quitarDocumentoPendiente('expediente', index)"
                >
                  Quitar
                </Btn>
              </li>
            </ul>
            <p v-else class="text-xs text-zinc-500">
              No hay documentos de expediente.
            </p>
          </div>
        </section>
        <Field label="Condiciones de compra">
          <Input
            v-model="form.condicionesCompra"
            name="condicionesCompra"
            multiline
            :rows="3"
            class="w-full"
          />
        </Field>
        <CommercialOwnerField
          v-model="form.propietarioId"
          :users="usuarios"
          :actor="actor"
          :can-assign="canAssign"
          :current-name="ownerLabel(editing)"
        />
        <CustomFields entidad="empresa" v-model="form.custom" />
        <div class="flex gap-2 pt-2">
          <Btn
            type="button"
            variant="outline"
            class="flex-1"
            @click="showModal = false"
            >Cancelar</Btn
          >
          <Btn
            type="submit"
            class="flex-1"
            :disabled="saving"
            :loading="saving"
            >{{ saving ? "Guardando..." : "Guardar" }}</Btn
          >
        </div>
      </form>
    </Modal>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from "vue";
import axios from "axios";
import { toast } from "../utils/toast";
import { confirmar } from "../utils/confirm";
import CustomFields from "../components/CustomFields.vue";
import EntityComments from "../components/EntityComments.vue";
import EmptyState from "../components/EmptyState.vue";
import Modal from "../components/Modal.vue";
import Skeleton from "../components/Skeleton.vue";
import Input from "../components/Input.vue";
import Select from "../components/Select.vue";
import Btn from "../components/Btn.vue";
import Icon from "../components/Icon.vue";
import Field from "../components/Field.vue";
import CommercialOwnerField from "../components/CommercialOwnerField.vue";
import Badge from "../components/Badge.vue";
import { useAuthStore } from "../stores/auth";
import {
  canAssignCommercialOwner,
  canDeleteCommercialRecords,
  canEditCommercialRecords,
  commercialOwnerLabel,
} from "../utils/commercialOwnership";
import { commercialCatalogOptions } from "../utils/commercialCatalogs";
const catalogGiro = ref(null);
async function loadCatalogGiro() {
  try {
    const response = await axios.get("/api/catalogs/giro");
    const values = response?.data?.values;
    catalogGiro.value = Array.isArray(values) ? values : null;
  } catch {
    catalogGiro.value = null; // respaldo: catálogo local del bundle
  }
}
function giroOptions() {
  if (!catalogGiro.value) {
    return commercialCatalogOptions("giro", form.value.giro);
  }
  const options = [...catalogGiro.value];
  const current = String(form.value.giro || "").trim();
  if (current && !options.includes(current)) options.push(current);
  return options;
}
import {
  COMPANY_DOCUMENT_ACCEPT,
  formatCompanyDocumentDate,
  formatCompanyDocumentSize,
  isCompanyDocumentFile,
  isCompanyDocumentRecord,
  sortCompanyDocuments,
} from "../utils/companyDocuments";

const authStore = useAuthStore();
const actor = computed(() => authStore.user || {});
const canEdit = computed(() => canEditCommercialRecords(actor.value));
const canAssign = computed(() => canAssignCommercialOwner(actor.value));
const canDelete = computed(() => canDeleteCommercialRecords(actor.value));
const empresas = ref([]);
const usuarios = ref([]);
const cargando = ref(true);
const contactos = ref([]);
const selected = ref(null);
const companyTabs = [
  { id: "resumen", label: "Resumen" },
  { id: "contactos", label: "Contactos" },
  { id: "oportunidades", label: "Oportunidades" },
  { id: "cotizaciones", label: "Cotizaciones" },
  { id: "archivos", label: "Expediente" },
  { id: "comentarios", label: "Comentarios" },
  { id: "historial", label: "Historial" },
];
const activeTab = ref("resumen");
const principalOpportunity = computed(
  () =>
    (selected.value?.oportunidades || []).find(
      (opportunity) =>
        opportunity.id === selected.value?.resumen?.oportunidadPrincipalId ||
        (opportunity.esPrincipal &&
          (opportunity.estadoCierre || "abierto") === "abierto"),
    ) || null,
);
const currentQuote = computed(
  () =>
    (selected.value?.cotizaciones || []).find((quote) => quote.esVigente) ||
    null,
);
const q = ref("");
const showModal = ref(false);
const editing = ref(null);
const saving = ref(false);

function makeForm(empresa = null) {
  return {
    nombre: empresa?.nombre ?? "",
    dominio: empresa?.dominio ?? "",
    razonSocial: empresa?.razonSocial ?? "",
    direccion: empresa?.direccion ?? "",
    ciudad: empresa?.ciudad ?? "",
    estado: empresa?.estado ?? "",
    vertical: empresa?.vertical ?? "",
    giro: empresa?.giro ?? "",
    origen: empresa?.origen ?? "",
    condicionesCompra: empresa?.condicionesCompra ?? "",
    propietarioId: empresa?.propietarioId || actor.value.id || "",
    custom: { ...(empresa?.custom || {}) },
  };
}

const form = ref(makeForm());
const linkId = ref("");
const ownerLabel = (empresa) =>
  commercialOwnerLabel(empresa, usuarios.value, actor.value);

const fetchEmpresas = async () => {
  cargando.value = true;
  try {
    const { data } = await axios.get("/api/companies", {
      params: { limit: 50, q: q.value || undefined },
    });
    empresas.value = data.data || [];
  } catch (e) {
    console.error(e);
    toast.error("Error al cargar empresas");
  } finally {
    cargando.value = false;
  }
};

const fetchContactos = async () => {
  try {
    const { data } = await axios.get("/api/contactos", {
      params: { limit: 100 },
    });
    contactos.value = data.data || data;
  } catch (e) {
    console.error(e);
    toast.error("Error al cargar contactos");
  }
};
const fetchUsuarios = async () => {
  if (!canAssign.value) {
    usuarios.value = [];
    return;
  }
  try {
    const { data } = await axios.get("/api/users");
    usuarios.value = Array.isArray(data) ? data : data.data || [];
  } catch (error) {
    console.error("Error fetching users:", error);
    usuarios.value = [];
    toast.error("Error al cargar propietarios");
  }
};

const adjuntos = ref([]);
const timeline = ref([]);

const seleccionar = async (e, force = false) => {
  activeTab.value = "resumen";
  if (!force && selected.value?.id === e.id) {
    selected.value = null;
    adjuntos.value = [];
    timeline.value = [];
    return;
  }
  try {
    const { data } = await axios.get(`/api/companies/${e.id}`);
    selected.value = data;
    try {
      const quoteRequests = (data.cotizaciones || []).map((quote) =>
        axios
          .get("/api/archivos", {
            params: { entityType: "presupuesto", entityId: quote.id },
          })
          .then((response) =>
            (response.data || []).map((file) => ({
              ...file,
              presupuestoFolio: quote.folio,
            })),
          )
          .catch(() => []),
      );
      const [companyFiles, ...quoteFiles] = await Promise.all([
        axios
          .get("/api/archivos", {
            params: { entityType: "empresa", entityId: e.id },
          })
          .then((response) => response.data || [])
          .catch(() => []),
        ...quoteRequests,
      ]);
      adjuntos.value = [...companyFiles, ...quoteFiles.flat()];
    } catch {
      adjuntos.value = [];
    }
    try {
      const entities = [
        { type: "empresa", id: e.id },
        ...(data.oportunidades || []).map((opportunity) => ({
          type: "oportunidad",
          id: opportunity.id,
        })),
        ...(data.cotizaciones || []).map((quote) => ({
          type: "presupuesto",
          id: quote.id,
        })),
      ];
      const history = await Promise.all(
        entities.map((entity) =>
          axios
            .get("/api/timeline", {
              params: { entityType: entity.type, entityId: entity.id },
            })
            .then((response) => response.data || [])
            .catch(() => []),
        ),
      );
      timeline.value = history
        .flat()
        .sort((a, b) =>
          String(b.data?.created_at || b.data?.createdAt || "").localeCompare(
            String(a.data?.created_at || a.data?.createdAt || ""),
          ),
        );
    } catch {
      timeline.value = [];
    }
  } catch (e2) {
    console.error(e2);
    toast.error("Error al cargar el detalle");
  }
};

const subirArchivo = async (ev) => {
  const file = ev.target.files?.[0];
  if (!file || !selected.value) return;
  const form = new FormData();
  form.append("file", file);
  form.append("entityType", "empresa");
  form.append("entityId", selected.value.id);
  try {
    await axios.post("/api/archivos", form);
    await seleccionar(selected.value, true);
  } catch (e) {
    toast.error(e.response?.data?.error || "Error subiendo archivo");
  } finally {
    ev.target.value = "";
  }
};

const subirArchivoCotizacion = async (presupuesto, ev) => {
  const file = ev.target.files?.[0];
  if (!file || !selected.value) return;
  const form = new FormData();
  form.append("file", file);
  form.append("entityType", "presupuesto");
  form.append("entityId", presupuesto.id);
  try {
    await axios.post("/api/archivos", form);
    await seleccionar(selected.value, true);
    activeTab.value = "cotizaciones";
  } catch (e) {
    toast.error(
      e.response?.data?.error || "Error subiendo archivo de cotización",
    );
  } finally {
    ev.target.value = "";
  }
};

const borrarArchivo = async (a) => {
  if (!(await confirmar(`¿Eliminar ${a.nombre}?`))) return;
  try {
    await axios.delete(`/api/archivos/${a.id}`);
    await seleccionar(selected.value, true);
  } catch (e) {
    console.error(e);
    toast.error(e.response?.data?.error || "Error al eliminar archivo");
  }
};

const documentosCotizaciones = ref([]);
const documentosExpediente = ref([]);
const pendientesCotizaciones = ref([]);
const pendientesExpediente = ref([]);
const documentosErrorCotizaciones = ref("");
const documentosErrorExpediente = ref("");
const documentosCargando = ref(false);

const documentosPorKind = (kind) =>
  kind === "cotizacion"
    ? { lista: documentosCotizaciones, pendientes: pendientesCotizaciones, error: documentosErrorCotizaciones }
    : { lista: documentosExpediente, pendientes: pendientesExpediente, error: documentosErrorExpediente };

const cargarDocumentosEmpresa = async (empresaId) => {
  documentosCargando.value = true;
  try {
    const { data } = await axios.get("/api/archivos", {
      params: { entityType: "empresa", entityId: empresaId },
    });
    const records = (data || []).filter(isCompanyDocumentRecord);
    documentosCotizaciones.value = sortCompanyDocuments(
      records.filter((file) => file.documentKind === "cotizacion"),
    );
    documentosExpediente.value = sortCompanyDocuments(
      records.filter((file) => file.documentKind !== "cotizacion"),
    );
  } catch (e) {
    documentosCotizaciones.value = [];
    documentosExpediente.value = [];
    documentosErrorCotizaciones.value =
      e.response?.data?.error || "No se pudieron cargar los documentos";
  } finally {
    documentosCargando.value = false;
  }
};

const seleccionarDocumentos = (event, kind) => {
  const files = Array.from(event.target.files || []);
  const invalid = [];
  const duplicate = [];
  const grupo = documentosPorKind(kind);
  const known = new Set([
    ...grupo.lista.value.map((file) => file.nombre.toLowerCase()),
    ...grupo.pendientes.value.map((file) => file.name.toLowerCase()),
  ]);
  for (const file of files) {
    if (!isCompanyDocumentFile(file)) {
      invalid.push(file.name);
      continue;
    }
    if (known.has(file.name.toLowerCase())) {
      duplicate.push(file.name);
      continue;
    }
    known.add(file.name.toLowerCase());
    grupo.pendientes.value.push(file);
  }
  const errors = [];
  if (invalid.length) {
    errors.push(`Formato o tamaño inválido: ${invalid.join(", ")}`);
  }
  if (duplicate.length) {
    errors.push(`Ya agregados: ${duplicate.join(", ")}`);
  }
  grupo.error.value = errors.join(" · ");
  event.target.value = "";
};

const quitarDocumentoPendiente = (kind, index) => {
  documentosPorKind(kind).pendientes.value.splice(index, 1);
};

const subirDocumentosPendientes = async (empresaId, kind) => {
  const grupo = documentosPorKind(kind);
  const pending = [...grupo.pendientes.value];
  const failed = [];
  for (const file of pending) {
    const data = new FormData();
    data.append("file", file);
    data.append("entityType", "empresa");
    data.append("entityId", empresaId);
    data.append("documentKind", kind);
    try {
      const response = await axios.post("/api/archivos", data);
      grupo.lista.value = sortCompanyDocuments([
        response.data,
        ...grupo.lista.value,
      ]);
    } catch {
      failed.push(file);
    }
  }
  grupo.pendientes.value = failed;
  grupo.error.value = failed.length
    ? `${failed.length} documento(s) no se pudieron subir. Puedes reintentar sin volver a crear la empresa.`
    : "";
  return failed;
};

const borrarDocumentoEmpresa = async (archivo) => {
  if (!canDelete.value) {
    toast.error("No tienes permiso para eliminar documentos");
    return;
  }
  if (!(await confirmar(`¿Eliminar ${archivo.nombre}?`))) return;
  try {
    await axios.delete(`/api/archivos/${archivo.id}`);
    const esCotizacion = archivo.documentKind === "cotizacion";
    const grupo = documentosPorKind(
      esCotizacion ? "cotizacion" : "expediente",
    );
    grupo.lista.value = grupo.lista.value.filter(
      (file) => file.id !== archivo.id,
    );
    if (selected.value?.id === editing.value?.id) {
      await seleccionar(selected.value, true);
    }
  } catch (e) {
    toast.error(e.response?.data?.error || "Error al eliminar documento");
  }
};

const openModal = async (empresa) => {
  if (!canEdit.value) return;
  editing.value = empresa;
  form.value = makeForm(empresa);
  documentosCotizaciones.value = [];
  documentosExpediente.value = [];
  pendientesCotizaciones.value = [];
  pendientesExpediente.value = [];
  documentosErrorCotizaciones.value = "";
  documentosErrorExpediente.value = "";
  showModal.value = true;
  if (empresa?.id) await cargarDocumentosEmpresa(empresa.id);
};

const guardar = async () => {
  if (!canEdit.value) {
    toast.error("No tienes permiso para editar empresas");
    return;
  }
  if (!String(form.value.nombre ?? "").trim()) {
    toast.error("El nombre es obligatorio");
    return;
  }
  if (!String(form.value.propietarioId ?? "").trim()) {
    toast.error("El propietario es obligatorio");
    return;
  }

  const editingRecord = editing.value;
  const payload = {
    nombre: form.value.nombre,
    dominio: form.value.dominio || null,
    razonSocial: form.value.razonSocial || null,
    direccion: form.value.direccion || null,
    ciudad: form.value.ciudad || null,
    estado: form.value.estado || null,
    vertical: form.value.vertical || null,
    giro: form.value.giro || null,
    origen: form.value.origen || null,
    condicionesCompra: form.value.condicionesCompra || null,
    propietarioId: form.value.propietarioId,
    custom: form.value.custom,
  };
  if (editingRecord && payload.propietarioId === editingRecord.propietarioId) {
    delete payload.propietarioId;
  }
  if (!canAssign.value) {
    if (editingRecord) delete payload.propietarioId;
    else payload.propietarioId = actor.value.id;
  }

  saving.value = true;
  try {
    const response = editingRecord
      ? await axios.put(`/api/companies/${editingRecord.id}`, payload)
      : await axios.post("/api/companies", payload);
    const responseCompany = response.data?.data || response.data;
    const companyId = responseCompany?.id || editingRecord?.id;
    if (!companyId) {
      throw new Error("El API no devolvió el ID de la empresa guardada");
    }
    const savedCompany = { ...editingRecord, ...responseCompany, id: companyId };
    editing.value = savedCompany;
    const [failedCotizaciones, failedExpediente] = await Promise.all([
      subirDocumentosPendientes(companyId, "cotizacion"),
      subirDocumentosPendientes(companyId, "expediente"),
    ]);
    const failedDocuments = [...failedCotizaciones, ...failedExpediente];
    await fetchEmpresas();
    if (failedDocuments.length) {
      toast.error(
        "Empresa guardada; algunos documentos no pudieron subirse. Reintenta desde este formulario.",
      );
      return;
    }
    showModal.value = false;
    if (selected.value && editingRecord) {
      selected.value = null;
      await seleccionar(savedCompany);
    }
  } catch (e) {
    console.error(e);
    toast.error(e.response?.data?.error || "Error al guardar");
  } finally {
    saving.value = false;
  }
};

const eliminar = async () => {
  if (!(await confirmar(`¿Eliminar ${selected.value.nombre}?`))) return;
  try {
    await axios.delete(`/api/companies/${selected.value.id}`);
    selected.value = null;
    await fetchEmpresas();
  } catch (e) {
    console.error(e);
    toast.error(e.response?.data?.error || "Error al eliminar");
  }
};

const vincular = async () => {
  if (!linkId.value || !selected.value) return;
  try {
    await axios.post(`/api/companies/${selected.value.id}/contacts`, {
      contactoId: linkId.value,
    });
    linkId.value = "";
    await seleccionar(selected.value, true);
  } catch (e) {
    console.error(e);
    toast.error(e.response?.data?.error || "Error al vincular");
  }
};

const desvincular = async (c) => {
  try {
    await axios.delete(`/api/companies/${selected.value.id}/contacts/${c.id}`);
    await seleccionar(selected.value, true);
  } catch (e) {
    console.error(e);
    toast.error(e.response?.data?.error || "Error al desvincular");
  }
};

onMounted(async () => {
  await Promise.all([
    fetchEmpresas(),
    fetchContactos(),
    fetchUsuarios(),
    loadCatalogGiro(),
  ]);
});
</script>
