const OWNER_MANAGER_ROLES = ["superadmin", "admin", "gerencial"];
const EDITOR_ROLES = [...OWNER_MANAGER_ROLES, "ventas"];
const DELETE_ROLES = ["superadmin", "admin"];

export function canAssignCommercialOwner(actor) {
  return OWNER_MANAGER_ROLES.includes(actor?.role);
}

export function canEditCommercialRecords(actor) {
  return EDITOR_ROLES.includes(actor?.role);
}

export function canDeleteCommercialRecords(actor) {
  return DELETE_ROLES.includes(actor?.role);
}

export function activeCommercialUsers(users, actor) {
  const options = (Array.isArray(users) ? users : []).filter(
    (user) => user?.id && user.activo !== false,
  );
  if (actor?.id && !options.some((user) => user.id === actor.id)) {
    options.unshift(actor);
  }
  return options;
}

export function commercialOwnerLabel(record, users, actor) {
  const ownerId = record?.propietarioId;
  if (!ownerId) return "Sin propietario";
  const embedded =
    record?.propietario?.name ||
    record?.propietario?.email ||
    record?.propietarioNombre;
  if (embedded) return embedded;
  const owner = (Array.isArray(users) ? users : []).find(
    (user) => user?.id === ownerId,
  );
  const currentActor = actor?.id === ownerId ? actor : null;
  return (
    owner?.name ||
    owner?.email ||
    currentActor?.name ||
    currentActor?.email ||
    ownerId
  );
}
