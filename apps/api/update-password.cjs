const { Pool } = require("pg");
const bcrypt = require("bcryptjs");

// Restablece la contraseña solo cuando el operador la proporciona explícitamente.
// Uso: ADMIN_EMAIL=... ADMIN_PASSWORD=... node update-password.cjs
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function updatePassword() {
  const email = process.env.ADMIN_EMAIL || "admin@blackit.com.mx";
  const password = process.env.ADMIN_PASSWORD;
  if (!password || password.length < 12) {
    throw new Error(
      "ADMIN_PASSWORD es obligatorio y debe tener al menos 12 caracteres",
    );
  }
  const hash = await bcrypt.hash(password, 12);
  const { rowCount } = await pool.query(
    "UPDATE users SET password_hash = $1, token_version = COALESCE(token_version, 0) + 1 WHERE email = $2",
    [hash, email],
  );
  if (!rowCount) {
    console.error(`No existe el usuario ${email}`);
    process.exitCode = 1;
  } else {
    console.log(`Password updated for ${email}`);
  }
  await pool.end();
}

updatePassword().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
