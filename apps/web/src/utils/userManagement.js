export const USER_ROLES = [
  "superadmin",
  "admin",
  "gerencial",
  "ventas",
  "admon",
];

export const USER_MANAGER_ROLES = ["superadmin", "admin", "gerencial"];

export function isFullAdmin(user) {
  return ["superadmin", "admin"].includes(user?.role);
}

export function canManageUsers(user) {
  return USER_MANAGER_ROLES.includes(user?.role);
}

export function assignableRoles(role) {
  if (role === "superadmin") return [...USER_ROLES];
  if (role === "admin") return ["gerencial", "ventas", "admon"];
  if (role === "gerencial") return ["ventas"];
  return [];
}

export function canManageUser(actor, target) {
  if (!actor || !target) return false;
  if (actor.role === "superadmin") return true;
  if (actor.role === "admin") return target.role !== "superadmin";
  return (
    actor.role === "gerencial" &&
    target.role === "ventas" &&
    target.managerId === actor.id
  );
}

function descendantIds(users, userId) {
  const descendants = new Set();
  const pending = [userId];
  while (pending.length) {
    const parentId = pending.shift();
    for (const user of users) {
      if (user.managerId !== parentId || descendants.has(user.id)) continue;
      descendants.add(user.id);
      pending.push(user.id);
    }
  }
  return descendants;
}

export function eligibleManagers(users, editingUser, actor) {
  if (actor?.role === "gerencial") {
    return users.filter((user) => user.id === actor.id && user.activo);
  }
  const excluded = editingUser
    ? descendantIds(users, editingUser.id).add(editingUser.id)
    : new Set();
  return users.filter((user) => user.activo && !excluded.has(user.id));
}

export function buildUserTree(users) {
  const visibleIds = new Set(users.map((user) => user.id));
  const byManager = new Map();
  for (const user of users) {
    const parentId =
      user.managerId && visibleIds.has(user.managerId) ? user.managerId : null;
    if (!byManager.has(parentId)) byManager.set(parentId, []);
    byManager.get(parentId).push(user);
  }

  const attach = (user, ancestry) => {
    if (ancestry.has(user.id)) return { ...user, children: [] };
    const nextAncestry = new Set(ancestry).add(user.id);
    return {
      ...user,
      children: (byManager.get(user.id) || []).map((child) =>
        attach(child, nextAncestry),
      ),
    };
  };

  return (byManager.get(null) || []).map((user) => attach(user, new Set()));
}
