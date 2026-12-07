// Identidade deste navegador no FastBus: um par de chaves (ECDSA P-256) criado na instalação.
// A chave privada é "não exportável": fica guardada aqui e nunca sai da extensão, nem para a
// página do site. O servidor conhece só a chave pública e confere assinaturas.
const DEVICE_DB = "fastbus-device";

function openDeviceDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DEVICE_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("keys");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function idb(mode, run) {
  return openDeviceDb().then(
    (database) =>
      new Promise((resolve, reject) => {
        const transaction = database.transaction("keys", mode);
        const result = run(transaction.objectStore("keys"));
        transaction.oncomplete = () => resolve(result.result);
        transaction.onerror = () => reject(transaction.error);
      }),
  );
}

let devicePromise;
function loadDevice() {
  devicePromise ??= (async () => {
    const saved = await idb("readonly", (store) => store.get("device"));
    if (saved) return saved;
    const pair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    const device = {
      privateKey: pair.privateKey,
      publicKey: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y },
    };
    await idb("readwrite", (store) => store.put(device, "device"));
    return device;
  })();
  return devicePromise;
}

const base64url = (buffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

async function signMessage(message) {
  const { privateKey } = await loadDevice();
  const bytes = new TextEncoder().encode(message);
  // O WebCrypto já devolve a assinatura no formato r||s que o servidor espera.
  return base64url(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      bytes,
    ),
  );
}
async function deviceKeyId() {
  const { publicKey } = await loadDevice();
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${publicKey.x}.${publicKey.y}`),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

// Prova de login para a página do FastBus: assina o desafio que o servidor acabou de emitir.
async function loginProof(nonce) {
  if (typeof nonce !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(nonce))
    throw new Error("INVALID_INPUT");
  const { publicKey } = await loadDevice();
  return {
    nonce,
    publicKey,
    signature: await signMessage(`fastbus-device-login-v1:${nonce}`),
  };
}
// Cabeçalhos para pedidos feitos pela própria extensão (sem cookie), válidos por um minuto.
async function signedHeaders(method, pathAndQuery) {
  const stamp = String(Date.now());
  return {
    "x-fastbus-key": await deviceKeyId(),
    "x-fastbus-ts": stamp,
    "x-fastbus-sig": await signMessage(
      `fastbus-device-request-v1:${method}:${pathAndQuery}:${stamp}`,
    ),
  };
}
