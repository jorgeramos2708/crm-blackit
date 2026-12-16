// Cifrado AES-GCM para el "Recuérdame": la contraseña nunca queda en texto
// plano en localStorage. La clave (KEK) se genera una vez por navegador y se
// guarda en localStorage; protege contra lectura casual del almacenamiento,
// no contra un atacante con control total del navegador.
const KEK_KEY = "blackit_remember_kek";
const KEK_BYTES = 32;

function toBase64(bytes) {
  let binary = "";
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary);
}

function fromBase64(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getKey() {
  let raw = localStorage.getItem(KEK_KEY);
  if (!raw) {
    const bytes = new Uint8Array(KEK_BYTES);
    crypto.getRandomValues(bytes);
    raw = toBase64(bytes);
    localStorage.setItem(KEK_KEY, raw);
  }
  return crypto.subtle.importKey("raw", fromBase64(raw), "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function encryptRememberPassword(plain) {
  if (!plain) return "";
  const key = await getKey();
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(plain);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce },
    key,
    data,
  );
  return JSON.stringify({
    v: 1,
    nonce: toBase64(nonce),
    data: toBase64(new Uint8Array(cipher)),
  });
}

export async function decryptRememberPassword(payload) {
  if (!payload) return "";
  try {
    const parsed = JSON.parse(payload);
    if (parsed.v !== 1 || !parsed.nonce || !parsed.data) return "";
    const key = await getKey();
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(parsed.nonce) },
      key,
      fromBase64(parsed.data),
    );
    return new TextDecoder().decode(plain);
  } catch {
    // Dato ilegible (clave perdida o formato plano antiguo): limpiar.
    localStorage.removeItem(KEK_KEY);
    localStorage.removeItem("blackit_remember_password");
    return "";
  }
}
