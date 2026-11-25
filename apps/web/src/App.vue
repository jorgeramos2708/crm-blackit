<template>
  <TooltipProvider :delay-duration="400" :skip-delay-duration="300">
    <div
      class="min-h-screen bg-zinc-50 dark:bg-zinc-900 flex text-zinc-900 dark:text-zinc-100"
    >
      <!-- Sidebar escritorio -->
      <aside
        v-if="authStore.isAuthenticated"
        class="varko-sidebar hidden lg:flex flex-col min-h-screen"
        :class="[
          collapsed ? 'w-[76px]' : 'w-[272px]',
          'transition-all duration-300 ease-in-out',
        ]"
      >
        <div
          class="sidebar-divider border-b"
          :class="[
            collapsed ? 'px-2 py-3' : 'px-4 h-16',
            'transition-all duration-300 ease-in-out',
          ]"
        >
          <div
            class="flex items-center gap-3"
            :class="collapsed ? 'flex-col gap-2' : 'h-full'"
          >
            <img
              v-if="marca.logo"
              :src="marca.logo"
              alt="logo"
              class="h-9 w-9 flex-shrink-0 rounded-xl object-cover"
            />
            <span
              v-else
              class="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl text-base font-bold"
              style="
                background: linear-gradient(
                  135deg,
                  var(--brand),
                  var(--brand-hover)
                );
                color: #fff;
              "
              >{{ (marca.nombre || "V").charAt(0).toUpperCase() }}</span
            >
            <div v-if="!collapsed" class="min-w-0 flex-1">
              <p
                class="sidebar-brand-name truncate text-[15px] font-semibold leading-5"
              >
                {{ marca.nombre }}
              </p>
              <p class="sidebar-brand-tag truncate text-xs">
                Espacio de trabajo
              </p>
            </div>
            <Tooltip
              :content="collapsed ? 'Expandir menú' : 'Contraer menú'"
              side="right"
            >
              <button
                @click="setCollapsed(!collapsed)"
                class="varko-collapse-btn"
                :aria-label="collapsed ? 'Expandir menú' : 'Contraer menú'"
              >
                <svg
                  class="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  viewBox="0 0 24 24"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    :d="
                      collapsed
                        ? 'M13 5l7 7-7 7M5 5l7 7-7 7'
                        : 'M11 19l-7-7 7-7M19 19l-7-7 7-7'
                    "
                  />
                </svg>
              </button>
            </Tooltip>
          </div>
        </div>

        <nav
          class="flex-1 overflow-y-auto px-3 pb-3 pt-2"
          style="transition: padding 0.3s ease"
        >
          <router-link
            to="/"
            :title="collapsed ? 'Resumen' : ''"
            class="varko-nav-link mb-1"
            :class="[
              isActive('/') ? 'varko-nav-link-active' : '',
              collapsed ? 'justify-center px-0' : '',
            ]"
          >
            <Icon name="resumen" class="h-5 w-5" />
            <span v-if="!collapsed">Resumen</span>
          </router-link>

          <template v-for="group in visGroups" :key="group.label">
            <button
              v-if="!collapsed"
              @click="toggleGroup(group.label)"
              class="varko-nav-link mt-2 w-full"
              :class="groupActive(group) ? 'varko-nav-link-active' : ''"
            >
              <Icon :name="group.icon" class="h-5 w-5" />
              <span class="flex-1 text-left">{{ group.label }}</span>
              <svg
                class="h-4 w-4 transition-transform"
                :class="openGroups.includes(group.label) ? '' : '-rotate-90'"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                viewBox="0 0 24 24"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M19 9l-7 7-7-7"
                />
              </svg>
            </button>
            <div
              v-if="collapsed"
              class="sidebar-divider mx-3 mb-1 mt-3 border-t transition-opacity duration-200"
            ></div>
            <div
              v-show="collapsed || openGroups.includes(group.label)"
              class="nav-acc"
              :class="{
                'nav-acc-open': collapsed || openGroups.includes(group.label),
              }"
            >
              <router-link
                v-for="item in group.items"
                :key="item.to"
                :to="item.to"
                :title="item.desc || item.name"
                class="varko-nav-link mb-0.5"
                :class="[
                  isActive(item.to) ? 'varko-nav-link-active' : '',
                  collapsed ? 'justify-center px-0' : 'ml-4',
                ]"
              >
                <Icon :name="item.icon" class="h-5 w-5" />
                <span v-if="!collapsed">{{ item.name }}</span>
              </router-link>
            </div>
          </template>

          <div class="sidebar-divider mx-3 mb-1 mt-3 border-t"></div>
          <router-link
            to="/settings"
            :title="collapsed ? 'Configuración' : ''"
            class="varko-nav-link"
            :class="[
              isActive('/settings') ? 'varko-nav-link-active' : '',
              collapsed ? 'justify-center px-0' : '',
            ]"
          >
            <Icon name="ajustes" class="h-5 w-5" />
            <span v-if="!collapsed">Configuración</span>
          </router-link>
          <router-link
            v-if="canManageUsers"
            to="/settings/users"
            :title="collapsed ? 'Usuarios' : ''"
            class="varko-nav-link"
            :class="[
              isActive('/settings/users') ? 'varko-nav-link-active' : '',
              collapsed ? 'justify-center px-0' : '',
            ]"
          >
            <Icon name="usuarios" class="h-5 w-5" />
            <span v-if="!collapsed">Usuarios</span>
          </router-link>
        </nav>
      </aside>

      <!-- Botón menú móvil -->
      <button
        v-if="authStore.isAuthenticated"
        @click="mobileMenuOpen = !mobileMenuOpen"
        aria-label="Abrir menú"
        data-testid="mobile-menu-btn"
        class="lg:hidden fixed left-4 top-4 z-50 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 p-2.5 shadow-sm"
      >
        <svg
          class="h-6 w-6"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          viewBox="0 0 24 24"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            :d="
              mobileMenuOpen
                ? 'M6 18L18 6M6 6l12 12'
                : 'M4 6h16M4 12h16M4 18h16'
            "
          />
        </svg>
      </button>

      <!-- Panel móvil (Sheet lateral) -->
      <Sheet
        :open="mobileMenuOpen && authStore.isAuthenticated"
        side="left"
        width="w-[272px] max-w-[85vw]"
        title="Menú"
        @close="mobileMenuOpen = false"
      >
        <template #header>
          <div class="flex min-w-0 items-center gap-3">
            <img
              v-if="marca.logo"
              :src="marca.logo"
              alt="logo"
              class="h-9 w-9 rounded-xl object-cover"
            />
            <span
              v-else
              class="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-900 text-zinc-50 dark:bg-zinc-100 dark:text-zinc-900 text-base font-bold"
              >{{ (marca.nombre || "C").charAt(0).toUpperCase() }}</span
            >
            <p class="flex-1 truncate text-[15px] font-semibold">
              {{ marca.nombre }}
            </p>
          </div>
        </template>
        <nav class="p-3">
          <router-link
            to="/"
            @click="mobileMenuOpen = false"
            class="mb-1 flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-700"
            ><Icon name="resumen" class="h-5 w-5" /> Resumen</router-link
          >
          <template v-for="group in visGroups" :key="group.label">
            <button
              @click="toggleGroup(group.label)"
              class="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-zinc-600 dark:text-zinc-400"
            >
              <Icon :name="group.icon" class="h-5 w-5" />
              <span class="flex-1 text-left font-medium">{{
                group.label
              }}</span>
              <svg
                class="h-4 w-4 transition-transform"
                :class="openGroups.includes(group.label) ? '' : '-rotate-90'"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                viewBox="0 0 24 24"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M19 9l-7 7-7-7"
                />
              </svg>
            </button>
            <div v-show="openGroups.includes(group.label)">
              <router-link
                v-for="item in group.items"
                :key="item.to"
                :to="item.to"
                :title="item.desc || item.name"
                @click="mobileMenuOpen = false"
                class="ml-4 mb-0.5 flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-700"
                ><Icon :name="item.icon" class="h-5 w-5" />
                {{ item.name }}</router-link
              >
            </div>
          </template>
          <div
            class="mx-3 mb-1 mt-2 border-t border-zinc-200 dark:border-zinc-700"
          ></div>
          <router-link
            v-if="fullAdmin"
            to="/settings"
            @click="mobileMenuOpen = false"
            class="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-700"
            ><Icon name="ajustes" class="h-5 w-5" />Configuración</router-link
          >
          <router-link
            v-if="canManageUsers"
            to="/settings/users"
            @click="mobileMenuOpen = false"
            class="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-700"
            ><Icon name="usuarios" class="h-5 w-5" />Usuarios</router-link
          >
        </nav>
        <template #footer>
          <button
            @click="logout"
            class="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
          >
            Cerrar sesión
          </button>
        </template>
      </Sheet>

      <!-- Contenido -->
      <main class="min-w-0 flex-1">
        <header
          v-if="authStore.isAuthenticated"
          class="varko-topbar sticky top-0 z-30 border-b border-zinc-200 dark:border-zinc-700"
          :style="{ backgroundColor: headerBg }"
        >
          <div
            class="mx-auto flex max-w-full items-center justify-between gap-4 px-4 py-3 pl-14 lg:pl-6"
          >
            <div class="min-w-0">
              <p
                class="truncate text-lg font-semibold text-zinc-900 dark:text-zinc-100"
                aria-current="page"
              >
                {{ pageTitle }}
              </p>
              <p
                class="hidden text-xs text-zinc-500 dark:text-zinc-400 sm:block"
              >
                {{ fechaHoy }}
              </p>
            </div>
            <div class="flex items-center gap-2">
              <button
                @click="paletteAbierta = true"
                class="varko-search-pill"
                aria-label="Abrir paleta de comandos"
                title="Buscar (Ctrl+K)"
              >
                <svg
                  class="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  viewBox="0 0 24 24"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z"
                  />
                </svg>
                <span class="hidden md:inline">Buscar...</span>
              </button>
              <Tooltip
                :content="
                  theme === 'dark'
                    ? 'Cambiar a modo claro'
                    : 'Cambiar a modo oscuro'
                "
              >
                <button
                  @click="toggleTheme"
                  class="rounded-xl p-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-700 hover:text-zinc-800 dark:hover:text-zinc-100"
                  :aria-label="
                    theme === 'dark'
                      ? 'Cambiar a modo claro'
                      : 'Cambiar a modo oscuro'
                  "
                >
                  <svg
                    v-if="theme === 'dark'"
                    class="h-5 w-5"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    viewBox="0 0 24 24"
                  >
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z"
                    />
                  </svg>
                  <svg
                    v-else
                    class="h-5 w-5"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    viewBox="0 0 24 24"
                  >
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z"
                    />
                  </svg>
                </button>
              </Tooltip>
              <DropdownMenu side="bottom" align="end">
                <template #trigger>
                  <button
                    class="flex items-center gap-2 rounded-xl p-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-700"
                    aria-label="Menú de usuario"
                  >
                    <span
                      class="flex h-9 w-9 items-center justify-center rounded-full bg-zinc-200 dark:bg-zinc-700 text-sm font-semibold text-zinc-700 dark:text-zinc-200"
                      >{{ initial }}</span
                    >
                    <span class="hidden text-left sm:block">
                      <span
                        class="block text-sm font-medium leading-5 text-zinc-900 dark:text-zinc-100"
                        >{{ authStore.user?.name || "Usuario" }}</span
                      >
                      <span
                        class="block max-w-[180px] truncate text-xs text-zinc-500 dark:text-zinc-400"
                        >{{ authStore.user?.email || "" }}</span
                      >
                    </span>
                  </button>
                </template>
                <DropdownMenuItem @select="toggleTheme">
                  {{ theme === "dark" ? "Modo claro" : "Modo oscuro" }}
                </DropdownMenuItem>
                <DropdownMenuItem
                  v-if="fullAdmin"
                  @select="router.push('/settings')"
                >
                  Configuración
                </DropdownMenuItem>
                <DropdownMenuItem
                  v-if="canManageUsers"
                  @select="router.push('/settings/users')"
                >
                  Usuarios
                </DropdownMenuItem>
                <DropdownMenuItem danger @select="logout"
                  >Cerrar sesión</DropdownMenuItem
                >
              </DropdownMenu>
            </div>
          </div>
        </header>
        <router-view v-slot="{ Component }">
          <!-- Sin PageTransition: el out-in dejaba el slot vacio tras navegar
            (shortcut: reintroducir transicion solo con key por ruta + test e2e). -->
          <component :is="Component" :key="$route.fullPath" />
        </router-view>
        <OfflineIndicator />
        <PWAInstallPrompt />
        <PushPermissionPrompt />
        <ConfirmDialog />
        <ToastContainer />
        <CommandPalette
          :open="paletteAbierta"
          :commands="paletteCommands"
          @close="paletteAbierta = false"
          @select="onPaletteSelect"
        />
      </main>
    </div>
  </TooltipProvider>
</template>

<script setup>
import { computed, ref, onMounted, onUnmounted, inject } from "vue";
import { useRouter, useRoute } from "vue-router";
import { useAuthStore } from "./stores/auth";
import { marca, loadMarca } from "./utils/marca";
import {
  canManageUsers as roleCanManageUsers,
  isFullAdmin,
} from "./utils/userManagement";
import ConfirmDialog from "./components/ConfirmDialog.vue";
import ToastContainer from "./components/ToastContainer.vue";
import OfflineIndicator from "./components/OfflineIndicator.vue";
import PWAInstallPrompt from "./components/PWAInstallPrompt.vue";
import PushPermissionPrompt from "./components/PushPermissionPrompt.vue";
import Icon from "./components/Icon.vue";
import CommandPalette from "./components/CommandPalette.vue";
import Sheet from "./components/Sheet.vue";
import DropdownMenu from "./components/DropdownMenu.vue";
import DropdownMenuItem from "./components/DropdownMenuItem.vue";
import Tooltip from "./components/Tooltip.vue";
import { TooltipProvider } from "reka-ui";

const router = useRouter();
const route = useRoute();
const authStore = useAuthStore();
const canManageUsers = computed(() => roleCanManageUsers(authStore.user));
const fullAdmin = computed(() => isFullAdmin(authStore.user));
const mobileMenuOpen = ref(false);
const collapsed = ref(false);
const paletteAbierta = ref(false);
try {
  collapsed.value = localStorage.getItem("crm-sidebar") === "collapsed";
} catch {
  /* noop */
}

const themeProvider = inject("theme", {
  theme: ref("light"),
  toggleTheme: () => {},
  setTheme: () => {},
  isDark: () => false,
});

const theme = themeProvider.theme;
const toggleTheme = themeProvider.toggleTheme;
const setTheme = themeProvider.setTheme;
const isDark = themeProvider.isDark;

const navGroups = [
  {
    label: "Ventas",
    icon: "ventas",
    items: [
      {
        mod: "contactos",
        to: "/contactos",
        name: "Contactos",
        desc: "Personas y sus datos",
        icon: "contactos",
      },
      {
        mod: "empresas",
        to: "/empresas",
        name: "Empresas",
        desc: "Cuentas y contactos vinculados",
        icon: "empresas",
      },
      {
        mod: "oportunidades",
        to: "/pipeline",
        name: "Pipeline",
        desc: "El flujo visual de tus ventas",
        icon: "pipeline",
      },
      {
        mod: "oportunidades",
        to: "/negocios",
        name: "Negocios",
        desc: "El listado de transacciones",
        icon: "negocios",
      },
      {
        mod: "presupuestos",
        to: "/presupuestos",
        name: "Presupuestos",
        desc: "Cotizaciones con folio y totales",
        icon: "presupuestos",
      },
      {
        mod: "productos",
        to: "/productos",
        name: "Productos",
        desc: "Catálogo con precios",
        icon: "productos",
      },
    ],
  },
  {
    label: "Marketing y Mensajería",
    icon: "marketing",
    items: [
      {
        mod: "correos",
        to: "/correos",
        name: "Correos",
        desc: "Bandeja de Outlook y Gmail",
        icon: "correos",
      },
      {
        mod: "campañas",
        to: "/campañas",
        name: "Campañas",
        desc: "Email masivo segmentado",
        icon: "campanas",
      },
      {
        mod: "plantillas",
        to: "/plantillas",
        name: "Plantillas",
        desc: "Plantillas reutilizables",
        icon: "plantillas",
      },
      {
        mod: "listas",
        to: "/listas",
        name: "Listas",
        desc: "Segmentos de contactos",
        icon: "listas",
      },
    ],
  },
  {
    label: "Agenda y Tareas",
    icon: "agenda",
    items: [
      {
        mod: "calendario",
        to: "/calendario",
        name: "Calendario",
        desc: "Eventos de Outlook y Google",
        icon: "calendario",
      },
      {
        mod: "tareas",
        to: "/tareas",
        name: "Tareas",
        desc: "Pendientes vinculados",
        icon: "tareas",
      },
      {
        mod: "actividades",
        to: "/actividades",
        name: "Actividades",
        desc: "Historial de acciones",
        icon: "actividades",
      },
      {
        mod: "reuniones",
        to: "/reuniones",
        name: "Reuniones",
        desc: "Programador de citas",
        icon: "calendario",
      },
    ],
  },
  {
    label: "Operaciones y Reportes",
    icon: "operaciones",
    items: [
      {
        mod: "automatizaciones",
        to: "/automatizaciones",
        name: "Automatizaciones",
        desc: "Reglas automáticas",
        icon: "automatizaciones",
      },
      {
        mod: "reportes",
        to: "/reportes",
        name: "Reportes",
        desc: "Embudo y métricas",
        icon: "reportes",
      },
    ],
  },
];

const openGroups = ref(["Ventas"]);
try {
  const saved = JSON.parse(localStorage.getItem("crm-nav-open") || "null");
  if (Array.isArray(saved) && saved.length) openGroups.value = saved;
} catch {
  /* noop */
}

const toggleGroup = (label) => {
  openGroups.value = openGroups.value.includes(label)
    ? openGroups.value.filter((l) => l !== label)
    : [...openGroups.value, label];
  try {
    localStorage.setItem("crm-nav-open", JSON.stringify(openGroups.value));
  } catch {
    /* noop */
  }
};

const isActive = (path) => route.path === path;

const groupActive = (group) => group.items.some((i) => isActive(i.to));

const puedeVer = (mod) => {
  if (!mod) return true;
  if (fullAdmin.value) return true;
  return !!authStore.user?.permisos?.[mod]?.r;
};

const visGroups = computed(() =>
  navGroups
    .map((g) => ({ ...g, items: g.items.filter((i) => puedeVer(i.mod)) }))
    .filter((g) => g.items.length),
);

const paletteCommands = computed(() => {
  const cmds = [
    {
      id: "ir-resumen",
      label: "Ir a Resumen",
      group: "Navegar",
      icon: "resumen",
      to: "/",
    },
    ...visGroups.value.flatMap((g) =>
      g.items.map((i) => ({
        id: `ir-${i.to}`,
        label: `Ir a ${i.name}`,
        group: g.label,
        icon: i.icon,
        to: i.to,
      })),
    ),
    ...(fullAdmin.value
      ? [
          {
            id: "ir-settings",
            label: "Ir a Configuración",
            group: "Navegar",
            icon: "ajustes",
            to: "/settings",
          },
        ]
      : []),
    ...(canManageUsers.value
      ? [
          {
            id: "ir-settings-users",
            label: "Ir a Usuarios",
            group: "Navegar",
            icon: "usuarios",
            to: "/settings/users",
          },
        ]
      : []),
    {
      id: "accion-tema",
      label:
        theme.value === "dark"
          ? "Cambiar a modo claro"
          : "Cambiar a modo oscuro",
      group: "Acción",
      icon: "ajustes",
      run: toggleTheme,
    },
    {
      id: "accion-logout",
      label: "Cerrar sesión",
      group: "Acción",
      run: logout,
    },
  ];
  return cmds;
});

const onPaletteSelect = (cmd) => {
  paletteAbierta.value = false;
  if (cmd.to) router.push(cmd.to);
  else if (cmd.run) cmd.run();
};

const onGlobalKeydown = (e) => {
  if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
    if (!authStore.isAuthenticated) return;
    e.preventDefault();
    paletteAbierta.value = !paletteAbierta.value;
  }
};

const initial = computed(() =>
  (authStore.user?.name || "U").trim().charAt(0).toUpperCase(),
);

const headerBg = computed(() => {
  const c = marca.value?.color;
  if (c && theme.value !== "dark") {
    return `color-mix(in srgb, ${c} 10%, #ffffffcc)`;
  }
  return theme.value === "dark"
    ? "rgba(24, 24, 27, 0.8)"
    : "rgba(255, 255, 255, 0.8)";
});

const fechaHoy = computed(() => {
  const s = new Date().toLocaleDateString("es-MX", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return s.charAt(0).toUpperCase() + s.slice(1);
});

const pageTitle = computed(() => {
  const titles = {
    "/": "Resumen",
    "/pipeline": "Pipeline",
    "/contactos": "Contactos",
    "/empresas": "Empresas",
    "/correos": "Correos",
    "/calendario": "Calendario",
    "/campañas": "Campañas",
    "/plantillas": "Plantillas",
    "/listas": "Listas",
    "/tareas": "Tareas",
    "/negocios": "Negocios",
    "/presupuestos": "Presupuestos",
    "/productos": "Productos",
    "/automatizaciones": "Automatizaciones",
    "/actividades": "Actividades",
    "/reportes": "Reportes",
    "/settings": "Configuración",
    "/settings/users": "Usuarios",
    "/login": "Iniciar sesión",
  };
  return titles[route.path] || "CRM";
});

const setCollapsed = (v) => {
  collapsed.value = v;
  try {
    localStorage.setItem("crm-sidebar", v ? "collapsed" : "open");
  } catch {
    /* noop */
  }
};

const logout = async () => {
  await authStore.logout();
  mobileMenuOpen.value = false;
  router.push("/login");
};

onMounted(() => {
  loadMarca();
  window.addEventListener("keydown", onGlobalKeydown);
});

onUnmounted(() => {
  window.removeEventListener("keydown", onGlobalKeydown);
});
</script>

<style scoped>
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.accordion-enter-active,
.accordion-leave-active {
  transition: all 0.25s ease;
}
.accordion-enter-from,
.accordion-leave-to {
  opacity: 0;
  transform: translateY(-8px);
  max-height: 0;
}
.accordion-enter-to,
.accordion-leave-from {
  max-height: 500px;
}

/* Acordeón del nav por grid-rows (sin max-height ni appear):
   imposible que los items se solapen durante la animación. */
.nav-acc {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows 0.25s ease-out,
    opacity 0.2s ease-out;
}
.nav-acc > * {
  overflow: hidden;
  min-height: 0;
}
.nav-acc-open {
  grid-template-rows: 1fr;
  opacity: 1;
}

/* Sidebar collapse transition */
.sidebar-nav-link {
  transition: all 0.2s ease;
}

/* Button press animation */
.btn-press:active {
  transform: scale(0.96);
}

/* Reduced motion support */
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}

/* Table row animations */
.table-row-enter-active,
.table-row-leave-active {
  transition: all 0.3s ease;
}
.table-row-enter-from,
.table-row-leave-to {
  opacity: 0;
  transform: translateY(-10px);
}
.table-row-leave-active {
  position: absolute;
  width: 100%;
}
.table-row-move {
  transition: transform 0.3s ease;
}

/* Skeleton shimmer animation */
@keyframes shimmer {
  0% {
    background-position: -200% 0;
  }
  100% {
    background-position: 200% 0;
  }
}
.skeleton-shimmer {
  background: linear-gradient(90deg, #f0f0f0 25%, #e0e0e0 50%, #f0f0f0 75%);
  background-size: 200% 100%;
  animation: shimmer 1.5s infinite;
}
.dark .skeleton-shimmer {
  background: linear-gradient(90deg, #3f3f3f 25%, #4f4f4f 50%, #3f3f3f 75%);
  background-size: 200% 100%;
}
@media (prefers-reduced-motion: reduce) {
  .skeleton-shimmer {
    animation: none !important;
  }
}
</style>
