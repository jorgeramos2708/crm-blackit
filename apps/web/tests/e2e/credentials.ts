export function adminCredentials() {
  const email = process.env.CRM_TEST_ADMIN_EMAIL;
  const password = process.env.CRM_TEST_ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error(
      "E2E requiere CRM_TEST_ADMIN_EMAIL y CRM_TEST_ADMIN_PASSWORD de una cuenta temporal dedicada",
    );
  }
  return { email, password };
}
