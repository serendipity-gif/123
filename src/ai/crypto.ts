const KEY_STORAGE = 'offline-quiz-ai-device-key'

function bytesToBase64(bytes: Uint8Array): string {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text)
}

function base64ToBytes(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function deviceKey(): Promise<CryptoKey> {
  const existing = localStorage.getItem(KEY_STORAGE)
  if (existing) {
    return crypto.subtle.importKey('raw', base64ToBytes(existing), 'AES-GCM', false, ['encrypt', 'decrypt'])
  }
  const raw = crypto.getRandomValues(new Uint8Array(32))
  localStorage.setItem(KEY_STORAGE, bytesToBase64(raw))
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function encryptSecret(plain: string): Promise<string> {
  if (!plain) return ''
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deviceKey()
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain))
  return `${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(cipher))}`
}

export async function decryptSecret(payload: string): Promise<string> {
  if (!payload) return ''
  const [ivText, cipherText] = payload.split('.')
  if (!ivText || !cipherText) return ''
  try {
    const key = await deviceKey()
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(ivText) },
      key,
      base64ToBytes(cipherText),
    )
    return new TextDecoder().decode(plain)
  } catch {
    return ''
  }
}

export function clearDeviceKey() {
  localStorage.removeItem(KEY_STORAGE)
}
